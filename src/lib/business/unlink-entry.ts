/** A deleted Business entry is let go of by the task that booked it, so the task no longer links to nothing. SERVER-ONLY. */
import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";

export async function unlinkDeletedEntries(tx: Tx, tenantId: string, entryIds: string[]): Promise<void> {
  if (!entryIds.length) return;
  const gone = JSON.stringify(entryIds);
  await tx.execute(sql`
    WITH held AS (
      SELECT t.id, t.meta,
             (SELECT COALESCE(jsonb_agg(x), '[]'::jsonb)
                FROM jsonb_array_elements(CASE WHEN jsonb_typeof(t.meta->'businessEntryIds') = 'array' THEN t.meta->'businessEntryIds' ELSE jsonb_build_array(t.meta->'businessEntryId') END) x
               WHERE NOT (${gone}::jsonb @> x)) AS left_ids
        FROM tasks t
       WHERE t.tenant_id = ${tenantId}::uuid
         AND (${gone}::jsonb @> (t.meta->'businessEntryId')
              OR (jsonb_typeof(t.meta->'businessEntryIds') = 'array'
                  AND EXISTS (SELECT 1 FROM jsonb_array_elements(t.meta->'businessEntryIds') y WHERE ${gone}::jsonb @> y)))
    )
    UPDATE tasks t
       SET meta = (h.meta - 'businessEntryId' - 'businessEntryIds')
                  || CASE WHEN jsonb_array_length(h.left_ids) > 0
                          THEN jsonb_build_object('businessEntryId', h.left_ids->0, 'businessEntryIds', h.left_ids)
                          ELSE '{}'::jsonb END
      FROM held h
     WHERE t.id = h.id AND t.tenant_id = ${tenantId}::uuid`);
}
