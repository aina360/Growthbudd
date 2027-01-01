/**
 * A policy's papers that came over from Zoho. They are kept with the client
 * (compliance_documents, described "From Zoho · Insurance · <product> ·
 * <policy no.>", at times with a date after it); the policy page lists the ones that name this very policy.
 */

import { and, eq, inArray, isNull, like, sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { complianceDocuments, investors, type InsurancePolicy } from "@/db/schema";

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

/** The client's Zoho files under this policy's number, or those of their family: Zoho often kept them with the head. The caller has checked who may see the policy. */
async function rowsFor(tx: Tx, p: Pick<InsurancePolicy, "tenantId" | "investorId" | "policyNumber">, id?: string) {
  const key = policyNoKey(p.policyNumber);
  if (!key) return [];
  const household = tx.select({ id: investors.id }).from(investors).where(and(
    eq(investors.tenantId, p.tenantId),
    sql`(${investors.id} = ${p.investorId}::uuid OR ${investors.familyId} = (SELECT f.family_id FROM investors f WHERE f.id = ${p.investorId}::uuid AND f.tenant_id = ${p.tenantId}::uuid))`,
  ));
  const rows = await tx.select({
    id: complianceDocuments.id, name: complianceDocuments.name, description: complianceDocuments.description, size: complianceDocuments.sizeBytes,
    storageKey: complianceDocuments.storageKey, investorId: complianceDocuments.relatedEntityId,
  }).from(complianceDocuments).where(and(
    eq(complianceDocuments.tenantId, p.tenantId), eq(complianceDocuments.relatedEntityType, "investor"), inArray(complianceDocuments.relatedEntityId, household),
    isNull(complianceDocuments.supersededById), like(complianceDocuments.description, `${PREFIX}%`), id ? eq(complianceDocuments.id, id) : undefined,
  )).orderBy(complianceDocuments.createdAt);
  return rows.filter((r) => filedUnder(r.description, key));
}

export const zohoFilesOf = async (tx: Tx, p: Pick<InsurancePolicy, "tenantId" | "investorId" | "policyNumber">): Promise<ZohoPolicyFile[]> =>
  (await rowsFor(tx, p)).map((r) => ({ id: r.id, name: r.name, size: Number(r.size) || null }));

/** One of them, looked up again on this policy before it is served. */
export const zohoFileOf = async (tx: Tx, p: Pick<InsurancePolicy, "tenantId" | "investorId" | "policyNumber">, id: string) =>
  /^[0-9a-f-]{36}$/i.test(id) ? (await rowsFor(tx, p, id))[0] ?? null : null;
