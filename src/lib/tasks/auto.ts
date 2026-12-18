/**
 * Automatic tasks — one switch per firm (the owner's decision of 2026-12-18:
 * OFF for every firm; a firm may switch them back on in Settings → Task
 * templates).
 *
 * "Automatic" means a task the CRM makes by itself as a side effect: a lead's
 * first follow-up, a callback or meeting-eve reminder, the next onboarding
 * stage, a SIP-rejection follow-up, an opportunity's or proposal's follow-up,
 * a money-expected reminder, monthly compliance and DSC tasks, QA samples,
 * privacy-request deadlines and the like. Every one of those asks
 * `autoTasksOn` first and simply does not create the task when it is off —
 * the rest of the action (the stage move, the record, the notification) still
 * happens.
 *
 * NOT automatic, so never gated: a task a person creates — the task form,
 * meeting action items, repeat tasks, imports, macros, and the buttons whose
 * only job is to make a task (Follow up on a claim, Create task on a
 * reconciliation row, Defend a SIP, a journey step's "who does it / by when").
 * Workflow `create_task` steps were already switched off for everyone.
 *
 * Stored as tenants.feature_flags.autoTasks; absent = off.
 */

import { sql } from "drizzle-orm";

type Tx = { execute: (q: any) => Promise<{ rows: any[] }> };

export const AUTO_TASKS_FLAG = "autoTasks";

export async function autoTasksOn(tx: Tx, tenantId: string): Promise<boolean> {
  const r = await tx.execute(sql`
    SELECT coalesce(feature_flags ->> 'autoTasks', 'false') = 'true' AS on
      FROM tenants WHERE id = ${tenantId}::uuid`);
  return (r.rows[0] as { on?: boolean } | undefined)?.on === true;
}

/** Switch automatic tasks on or off for the firm, leaving its other flags alone. */
export async function setAutoTasks(tx: Tx, tenantId: string, on: boolean): Promise<void> {
  await tx.execute(sql`
    UPDATE tenants
       SET feature_flags = coalesce(feature_flags, '{}'::jsonb) || jsonb_build_object('autoTasks', ${on}::boolean),
           updated_at = now()
     WHERE id = ${tenantId}::uuid`);
}
