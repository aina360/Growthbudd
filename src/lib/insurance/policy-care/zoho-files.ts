/**
 * A policy's papers that came over from Zoho. They are kept with the client
 * (compliance_documents, described "From Zoho · Insurance · <product> ·
 * <policy no.>", at times with a date after it); the policy page lists the ones that name this very policy.
 *
 * An imported policy or claim also says which Zoho record it was ("… #<Zoho id>"
 * in its remarks or comments), so the files of that record are its files whatever
 * number they carry. That is how a claim finds its own (2027-01-01).
 */

import { and, eq, inArray, isNull, like, or, sql, type SQL } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { complianceDocuments, investors, type InsuranceClaim, type InsurancePolicy } from "@/db/schema";

const PREFIX = "From Zoho · Insurance · ";
export type ZohoPolicyFile = { id: string; name: string; size: number | null };

/** Letters and digits only, so "P/12-34 5" and "p12345" are one number. Too short to trust: null. */
export function policyNoKey(v: unknown): string | null {
  const key = String(v ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  return key.length >= 5 && /[0-9]/.test(key) ? key : null;
}
/** Was this Zoho file filed under the policy whose number reads `key`? */
export const filedUnder = (description: string | null, key: string): boolean =>
  !!description?.startsWith(PREFIX) && description.slice(PREFIX.length).split(" · ").some((part) => policyNoKey(part) === key);

/** The Zoho records an imported policy or claim was made from. */
export const zohoRecordsIn = (note: string | null | undefined): string[] => [...new Set([...String(note ?? "").matchAll(/#(\d{15,20})(?!\d)/g)].map((m) => m[1]))];

/** Files the copy took from these Zoho records. One it skipped as the same file twice stands as the copy it kept. */
const copiedFrom = (tenantId: string, ids: string[]): SQL => sql`${complianceDocuments.storageKey} IN (
  SELECT kept.storage_key FROM zoho_attachments a
    JOIN zoho_attachments kept ON kept.tenant_id = a.tenant_id AND kept.status = 'done' AND kept.target_type = a.target_type AND kept.target_id = a.target_id
     AND (kept.id = a.id OR (lower(kept.file_name) = lower(a.file_name) AND kept.size_bytes IS NOT DISTINCT FROM a.size_bytes))
   WHERE a.tenant_id = ${tenantId}::uuid AND a.parent_zoho_id IN (${sql.join(ids.map((i) => sql`${i}`), sql`, `)}))`;

type PolicyRef = Pick<InsurancePolicy, "tenantId" | "investorId" | "policyNumber"> & { remarks?: string | null };
type ClaimRef = Pick<InsuranceClaim, "tenantId" | "investorId" | "comments">;

/** The client's Zoho files under this policy's number, or those of their family: Zoho often kept them with the head. The caller has checked who may see the policy. */
async function rowsFor(tx: Tx, p: { tenantId: string; investorId: string | null }, key: string | null, note: string | null | undefined, id?: string) {
  const ids = zohoRecordsIn(note);
  if (!p.investorId || (!key && !ids.length)) return [];
  const household = tx.select({ id: investors.id }).from(investors).where(and(
    eq(investors.tenantId, p.tenantId),
    sql`(${investors.id} = ${p.investorId}::uuid OR ${investors.familyId} = (SELECT f.family_id FROM investors f WHERE f.id = ${p.investorId}::uuid AND f.tenant_id = ${p.tenantId}::uuid))`,
  ));
  const rows = await tx.select({
    id: complianceDocuments.id, name: complianceDocuments.name, description: complianceDocuments.description, size: complianceDocuments.sizeBytes,
    storageKey: complianceDocuments.storageKey, investorId: complianceDocuments.relatedEntityId,
    byRecord: ids.length ? sql<boolean>`(${copiedFrom(p.tenantId, ids)})` : sql<boolean>`false`,
  }).from(complianceDocuments).where(and(
    eq(complianceDocuments.tenantId, p.tenantId), eq(complianceDocuments.relatedEntityType, "investor"), inArray(complianceDocuments.relatedEntityId, household),
    isNull(complianceDocuments.supersededById), or(key ? like(complianceDocuments.description, `${PREFIX}%`) : undefined, ids.length ? copiedFrom(p.tenantId, ids) : undefined), id ? eq(complianceDocuments.id, id) : undefined,
  )).orderBy(complianceDocuments.createdAt);
  return rows.filter((r) => r.byRecord || (!!key && filedUnder(r.description, key)));
}

const listed = (rows: Awaited<ReturnType<typeof rowsFor>>): ZohoPolicyFile[] => rows.map((r) => ({ id: r.id, name: r.name, size: Number(r.size) || null }));
const isId = (id: string) => /^[0-9a-f-]{36}$/i.test(id);

export const zohoFilesOf = async (tx: Tx, p: PolicyRef) => listed(await rowsFor(tx, p, policyNoKey(p.policyNumber), p.remarks));
export const zohoFilesOfClaim = async (tx: Tx, c: ClaimRef) => listed(await rowsFor(tx, c, null, c.comments));

/** One of them, looked up again on this policy or claim before it is served. */
export const zohoFileOf = async (tx: Tx, p: PolicyRef, id: string) =>
  isId(id) ? (await rowsFor(tx, p, policyNoKey(p.policyNumber), p.remarks, id))[0] ?? null : null;
export const zohoFileOfClaim = async (tx: Tx, c: ClaimRef, id: string) => (isId(id) ? (await rowsFor(tx, c, null, c.comments, id))[0] ?? null : null);
