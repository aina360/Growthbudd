/**
 * Which lead journey a firm runs — We Care's (flag `wcfwLeadFlow`, migration
 * 0354) or the standard SOP. Server only: reads the firm's subscription inside
 * the caller's transaction.
 */

import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { WCFW_LEAD_FLOW_FLAG, type LeadFlow } from "@/lib/blueprints/wcfw-flow";

export async function leadFlowOf(tx: Tx, tenantId: string): Promise<LeadFlow> {
  const r = await tx.execute(sql`
    SELECT 1 FROM subscriptions
     WHERE tenant_id = ${tenantId}::uuid AND feature_flags_override ->> ${WCFW_LEAD_FLOW_FLAG} = 'true'
     LIMIT 1`);
  return r.rows.length ? "wcfw" : "standard";
}
