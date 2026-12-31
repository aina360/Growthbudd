/**
 * The firm flag `taskEntryStaysDraft` (Akshar Invest, 2026-12-29): the Business
 * entry a financial task books stays a DRAFT when the task is completed, until
 * someone confirms it in Business Entries. SERVER-ONLY.
 */

import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";

export const TASK_ENTRY_STAYS_DRAFT_FLAG = "taskEntryStaysDraft";

export async function taskEntryStaysDraft(tx: Tx, tenantId: string): Promise<boolean> {
  return (await tx.execute(sql`
    SELECT 1 FROM subscriptions WHERE tenant_id = ${tenantId}::uuid AND feature_flags_override ->> ${TASK_ENTRY_STAYS_DRAFT_FLAG} = 'true' LIMIT 1`)).rows.length > 0;
}
