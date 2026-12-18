/**
 * The merges a client record took part in, for the notice on the client page: the record this one was
 * merged INTO (when it is the retired one) and the records merged into THIS one that are not undone yet.
 * SERVER-ONLY. An undo itself goes through POST /api/investors/unmerge.
 */
import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";

export type MergeLink = {
  /** investor_merges row; null for a merge made before the merge log existed (cannot be undone). */
  mergeId: string | null;
  reversible: boolean;
  otherId: string;
  otherName: string;
  mergedAt: string | null;
};

export async function loadMergeLinks(
  tx: Tx,
  tenantId: string,
  investorId: string
): Promise<{ into: MergeLink | null; from: MergeLink[] }> {
  type Row = { merge_id: string | null; reversible: boolean | null; other_id: string; other_name: string; merged_at: Date | string | null };
  const toLink = (r: Row): MergeLink => ({
    mergeId: r.merge_id,
    reversible: r.merge_id ? r.reversible !== false : false,
    otherId: r.other_id,
    otherName: r.other_name,
    mergedAt: r.merged_at ? new Date(r.merged_at).toISOString() : null,
  });

  const into = (await tx.execute(sql`
    SELECT m.id::text AS merge_id, m.reversible, s.id::text AS other_id, s.name AS other_name,
           COALESCE(m.created_at, i.merged_at) AS merged_at
    FROM investors i
    JOIN investors s ON s.id = i.merged_into_id AND s.tenant_id = i.tenant_id
    LEFT JOIN LATERAL (
      SELECT id, reversible, created_at FROM investor_merges
      WHERE tenant_id = i.tenant_id AND loser_id = i.id AND reversed_at IS NULL
      ORDER BY created_at DESC LIMIT 1
    ) m ON true
    WHERE i.id = ${investorId}::uuid AND i.tenant_id = ${tenantId}::uuid`)).rows[0] as Row | undefined;

  const from = (await tx.execute(sql`
    SELECT m.id::text AS merge_id, m.reversible, l.id::text AS other_id, l.name AS other_name, m.created_at AS merged_at
    FROM investor_merges m
    JOIN investors l ON l.id = m.loser_id AND l.tenant_id = m.tenant_id
    WHERE m.tenant_id = ${tenantId}::uuid AND m.survivor_id = ${investorId}::uuid AND m.reversed_at IS NULL
    ORDER BY m.created_at DESC LIMIT 20`)).rows as Row[];

  return { into: into ? toLink(into) : null, from: from.map(toLink) };
}
