/**
 * Deleted policies, claims, RFQs and leads (feature flag insuranceBin). A
 * deleted record is copied here, with what was on it, before it goes; Trash
 * puts it back as it was. Kept for 180 days.
 */

import { and, eq, sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { deletedRecords, insuranceClaims, insurancePolicies } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { loadTenantLicense } from "@/lib/auth/license";
import { can } from "@/lib/auth/rbac";
import { canDeleteRecords } from "@/lib/auth/record-delete";
import type { SessionUser } from "@/lib/auth/session";
import { claimFileKey, uploadsOf } from "./claim-process/files";
import { policySaved } from "./commission/service";
import { policyFileKey } from "./policy-care/files";
import { loadViewablePolicy, registerSeesAll } from "./register-access";
import { deleteObject } from "@/lib/storage/s3";

export const BIN_FLAG = "insuranceBin";
export const BIN_DAYS = 180;
export type BinKind = "policy" | "claim" | "rfq";

/** The record's own table, the rows that go with it, and the records that point at it. */
const SHAPE: Record<BinKind, { table: string; children: Array<[string, string]>; links: Array<[string, string]> }> = {
  policy: {
    table: "insurance_policies",
    children: [["insurance_policy_endorsements", "policy_id"]],
    links: [["insurance_policies", "renewed_from_id"], ["insurance_rfqs", "renewal_of"], ["insurance_rfqs", "renewed_policy_id"], ["insurance_commissions", "policy_id"]],
  },
  claim: { table: "insurance_claims", children: [["insurance_claim_process", "claim_id"]], links: [] },
  rfq: { table: "insurance_rfqs", children: [["insurance_rfq_quotes", "rfq_id"]], links: [] },
};

const fail = (message: string, status = 400) => Object.assign(new Error(message), { status });
type Row = Record<string, unknown>;

export async function binOn(s: Pick<SessionUser, "tenantId"> & { roles?: string[] }): Promise<boolean> {
  return (await loadTenantLicense(s.tenantId, s.roles)).featureFlags?.[BIN_FLAG] === true;
}
/** Trash shows these to whoever may delete records and sees the firm's whole register. */
export const seesBin = (s: SessionUser): boolean => canDeleteRecords(s) && can(s.roles, "insurance.view", s.permissions) && registerSeesAll(s);

/** The stored files of a deleted policy or claim, to remove when it leaves Trash for good. */
export const binFiles = (tenantId: string, b: { kind: string; recordId: string; data: { rows: Array<[string, Row[]]> } }): string[] =>
  b.kind !== "claim" && b.kind !== "policy" ? [] : b.data.rows.filter(([t]) => t === SHAPE[b.kind as BinKind].table)
    .flatMap(([, rows]) => rows.flatMap((r) => uploadsOf(r.documents).map((f) => (b.kind === "claim" ? claimFileKey : policyFileKey)(tenantId, b.recordId, f.fileId))));

/** Copies the record; the caller then deletes it, in the same transaction. */
export async function putInBin(tx: Tx, s: Pick<SessionUser, "tenantId" | "userId">, kind: BinKind, id: string, label: string, detail = ""): Promise<void> {
  const shape = SHAPE[kind], tenant = sql`${s.tenantId}::uuid`;
  const rowsOf = async (table: string, column: string): Promise<Row[]> =>
    ((await tx.execute(sql`SELECT to_jsonb(t) AS r FROM ${sql.identifier(table)} t WHERE t.tenant_id = ${tenant} AND t.${sql.identifier(column)} = ${id}::uuid`)).rows as Array<{ r: Row }>).map((x) => x.r);
  const rows: Array<[string, Row[]]> = [[shape.table, await rowsOf(shape.table, "id")]];
  for (const [table, column] of shape.children) rows.push([table, await rowsOf(table, column)]);
  const links: Array<[string, string, string[]]> = [];
  for (const [table, column] of shape.links) {
    const ids = ((await tx.execute(sql`SELECT id FROM ${sql.identifier(table)} WHERE tenant_id = ${tenant} AND ${sql.identifier(column)} = ${id}::uuid`)).rows as Array<{ id: string }>).map((x) => x.id);
    if (ids.length) links.push([table, column, ids]);
  }
  await tx.insert(deletedRecords).values({ tenantId: s.tenantId, kind, recordId: id, label: label.slice(0, 200), detail: detail.slice(0, 200), data: { rows, links }, deletedBy: s.userId });
  const old = await tx.delete(deletedRecords).where(and(eq(deletedRecords.tenantId, s.tenantId), sql`${deletedRecords.createdAt} < now() - make_interval(days => ${BIN_DAYS}::int)`))
    .returning({ kind: deletedRecords.kind, recordId: deletedRecords.recordId, data: deletedRecords.data });
  for (const b of old) for (const key of binFiles(s.tenantId, b)) await deleteObject(key).catch(() => {});
}

/** Puts it back with its own id. A unique or missing parent is said by `restoreError`. */
export async function restoreFromBin(tx: Tx, s: SessionUser, binId: string): Promise<{ kind: BinKind; id: string }> {
  const mine = and(eq(deletedRecords.id, binId), eq(deletedRecords.tenantId, s.tenantId));
  const [b] = await tx.select().from(deletedRecords).where(mine).limit(1).for("update");
  if (!b) throw fail("Not found", 404);
  const shape = SHAPE[b.kind], known = new Set([shape.table, ...shape.children.map(([t]) => t)]), tenant = sql`${s.tenantId}::uuid`;
  for (const [table, rows] of b.data.rows) {
    if (!rows.length || !known.has(table)) continue;
    const cols = ((await tx.execute(sql`SELECT column_name AS c FROM information_schema.columns WHERE table_schema = 'public' AND table_name = ${table} AND is_generated = 'NEVER' ORDER BY ordinal_position`)).rows as Array<{ c: string }>)
      // A column added since it was deleted takes its default.
      .map((x) => x.c).filter((c) => c in rows[0]);
    const list = sql.join(cols.map((c) => sql.identifier(c)), sql`, `);
    await tx.execute(sql`INSERT INTO ${sql.identifier(table)} (${list}) SELECT ${list} FROM jsonb_populate_recordset(NULL::${sql.identifier(table)}, ${JSON.stringify(rows)}::jsonb)`);
  }
  // Only where nothing else has taken its place since.
  for (const [table, column, ids] of b.data.links) {
    if (!shape.links.some(([t, c]) => t === table && c === column)) continue;
    await tx.execute(sql`UPDATE ${sql.identifier(table)} SET ${sql.identifier(column)} = ${b.recordId}::uuid WHERE tenant_id = ${tenant} AND ${sql.identifier(column)} IS NULL AND id IN (SELECT jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb)::uuid)`);
  }
  if (b.kind === "policy") {
    const [p] = await tx.select().from(insurancePolicies).where(and(eq(insurancePolicies.id, b.recordId), eq(insurancePolicies.tenantId, s.tenantId))).limit(1);
    if (p && p.status !== "cancelled") await policySaved(tx, { tenantId: s.tenantId, userId: s.userId }, p.id, { ...p, status: "cancelled" });
  }
  await tx.delete(deletedRecords).where(mine);
  await recordAudit(tx, { tenantId: s.tenantId, actorUserId: s.userId, action: `insurance_${b.kind}.restore`, entityType: `insurance_${b.kind}`, entityId: b.recordId, after: { label: b.label } });
  return { kind: b.kind, id: b.recordId };
}

/** What the database refused, in the user's words; null when it is something else. */
export function restoreError(e: unknown): string | null {
  const code = (e as { code?: string; cause?: { code?: string } })?.code ?? (e as { cause?: { code?: string } })?.cause?.code;
  if (code === "23505") return "There is already another record in its place, so it cannot be restored.";
  if (code === "23503") return "The client or record it belonged to is no longer here, so it cannot be restored.";
  return null;
}

/** Deletes policies the viewer can see. One with a claim stays: the claim would go with it. */
export async function deletePolicies(tx: Tx, s: SessionUser, ids: string[]): Promise<{ deleted: number; claimed: number; skipped: number }> {
  let deleted = 0, claimed = 0, skipped = 0;
  for (const id of new Set(ids)) {
    const p = await loadViewablePolicy(tx, s, id);
    if (!p) { skipped++; continue; }
    const [claim] = await tx.select({ id: insuranceClaims.id }).from(insuranceClaims).where(and(eq(insuranceClaims.tenantId, s.tenantId), eq(insuranceClaims.policyId, id))).limit(1);
    if (claim) { claimed++; continue; }
    const own = and(eq(insurancePolicies.id, id), eq(insurancePolicies.tenantId, s.tenantId));
    await putInBin(tx, s, "policy", id, p.policyNumber || p.planName || "Policy", [p.insurer, p.planName].filter(Boolean).join(" · "));
    // As when a policy is cancelled: commission not yet received stops with it.
    if (p.status !== "cancelled") {
      await tx.update(insurancePolicies).set({ status: "cancelled", updatedAt: new Date() }).where(own);
      await policySaved(tx, { tenantId: s.tenantId, userId: s.userId }, id, p);
    }
    await tx.delete(insurancePolicies).where(own);
    await recordAudit(tx, { tenantId: s.tenantId, actorUserId: s.userId, action: "insurance_policy.delete", entityType: "insurance_policy", entityId: id, before: { policyNumber: p.policyNumber, insurer: p.insurer, status: p.status, investorId: p.investorId } });
    deleted++;
  }
  return { deleted, claimed, skipped };
}
