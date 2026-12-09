/**
 * The money a parked opportunity waits for (an expected inflow, CLAUDE.md
 * "Later") ends when the opportunity stops waiting for it: deleted, lost, or
 * parked to a plain date instead. Left behind, it stayed "expected" in the
 * future-AUM pipeline and its reminder stayed open.
 */
import { sql } from "drizzle-orm";

type Tx = any;

export async function cancelOpportunityInflow(tx: Tx, tenantId: string, inflowId: string | null | undefined): Promise<void> {
  if (!inflowId) return;
  // The inflow's own reminder first (it is found through the inflow).
  await tx.execute(sql`
    UPDATE tasks SET status = 'cancelled', updated_at = now()
     WHERE tenant_id = ${tenantId}::uuid AND status IN ('open', 'in_progress', 'blocked')
       AND id = (SELECT reminder_task_id FROM expected_inflows WHERE id = ${inflowId}::uuid AND tenant_id = ${tenantId}::uuid)
  `);
  await tx.execute(sql`
    UPDATE expected_inflows SET status = 'cancelled', updated_at = now()
     WHERE id = ${inflowId}::uuid AND tenant_id = ${tenantId}::uuid AND status IN ('expected', 'confirmed')
  `);
}
