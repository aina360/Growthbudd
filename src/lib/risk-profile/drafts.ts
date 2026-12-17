/**
 * Reading saved risk-profile drafts. SERVER-ONLY. The caller has already
 * decided which clients the viewer may see.
 */

import { sql, type SQL } from "drizzle-orm";
import type { Tx } from "@/db/client";
import type { RiskDraftView } from "@/lib/risk-profile/draft-core";

type Saved = { updated_at: string | Date; saved_by: string | null };
type DraftRecord = Saved & { answers: Record<string, string> | null; age: number | null; rm_remarks: string | null };
type ListRecord = Saved & { investor_id: string; name: string };

export async function loadRiskDraft(tx: Tx, tenantId: string, investorId: string): Promise<RiskDraftView | null> {
  const r = await tx.execute(sql`
    SELECT d.answers, d.age, d.rm_remarks, d.updated_at, u.name AS saved_by
      FROM risk_profile_drafts d
      LEFT JOIN users u ON u.id = d.saved_by_id
     WHERE d.tenant_id = ${tenantId}::uuid AND d.investor_id = ${investorId}::uuid
     LIMIT 1
  `);
  const row = r.rows[0] as DraftRecord | undefined;
  if (!row) return null;
  return {
    answers: row.answers ?? {},
    age: row.age == null ? null : Number(row.age),
    remarks: row.rm_remarks ?? "",
    savedAt: new Date(row.updated_at).toISOString(),
    savedBy: row.saved_by ?? null,
  };
}

export type RiskDraftRow = { investorId: string; name: string; savedAt: string; savedBy: string | null };

/** The drafts waiting for a client's sign-off, newest first. `scope` is a condition over `i` (investors). */
export async function listRiskDrafts(tx: Tx, tenantId: string, scope: SQL): Promise<RiskDraftRow[]> {
  const r = await tx.execute(sql`
    SELECT d.investor_id, i.name, d.updated_at, u.name AS saved_by
      FROM risk_profile_drafts d
      JOIN investors i ON i.id = d.investor_id
      LEFT JOIN users u ON u.id = d.saved_by_id
     WHERE d.tenant_id = ${tenantId}::uuid AND i.deleted_at IS NULL AND ${scope}
     ORDER BY d.updated_at DESC
     LIMIT 100
  `);
  return (r.rows as ListRecord[]).map((x) => ({
    investorId: String(x.investor_id),
    name: String(x.name),
    savedAt: new Date(x.updated_at).toISOString(),
    savedBy: x.saved_by ?? null,
  }));
}
