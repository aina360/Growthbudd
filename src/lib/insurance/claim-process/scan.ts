/**
 * The claim process's part of the reminder scan: works out each running clock
 * again (dates change on the claim itself) and tells the claim's owner once
 * before a time runs out and once after. In-app only; nothing here mails
 * anyone or makes a task.
 */

import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { loadTenantLicense } from "@/lib/auth/license";
import { createNotification } from "@/lib/notifications/create";
import { addHours, CLAIM_PROCESS_FLAG, CLOCK_LABEL, type Clock, dmy, dueTone, gap, istNow } from "./core";
import { refreshClocks } from "./service";

/** Older than this, a missed time is on the Overdue list, not news. */
const FORGET_AFTER_HOURS = 7 * 24;

/** The reminder a clock needs now. The stamp is the time it was about, so a new clock asks again. */
export function claimAlert(clock: Clock, alerts: Record<string, string>, now: string): { key: "soon" | "late"; stamp: string } | null {
  if (!clock.due || now > addHours(clock.due, FORGET_AFTER_HOURS)) return null;
  const tone = dueTone(clock.due, clock.kind, now), stamp = `${clock.kind} ${clock.due}`;
  return tone === "ok" || alerts[tone] === stamp ? null : { key: tone, stamp };
}

export async function runClaimScan(tx: Tx, tenantId: string): Promise<{ told: number }> {
  if ((await loadTenantLicense(tenantId)).featureFlags?.[CLAIM_PROCESS_FLAG] !== true) return { told: 0 };
  const now = istNow(), due = (await refreshClocks(tx, tenantId)).flatMap((r) => { const a = claimAlert(r.clock, r.alerts, now); return a ? [{ ...r, a }] : []; });
  if (!due.length) return { told: 0 };
  const people = (await tx.execute(sql`SELECT id, 'owner' = ANY(roles::text[]) AS owner FROM users WHERE tenant_id = ${tenantId}::uuid AND status = 'active' AND deleted_at IS NULL`)).rows as Array<{ id: string; owner: boolean }>;
  const active = new Set(people.map((p) => p.id)), owners = people.filter((p) => p.owner).map((p) => p.id);
  let told = 0;
  for (const r of due) {
    const label = CLOCK_LABEL[r.clock.kind] ?? "Reply", late = r.a.key === "late";
    for (const userId of r.rmId && active.has(r.rmId) ? [r.rmId] : owners) {
      await createNotification(tx, {
        tenantId, userId, kind: `insurance_claim.${r.a.key}`, severity: late ? "warning" : "info",
        title: `${r.client}: ${label.toLowerCase()} ${late ? "is late" : `due ${gap(r.clock.due, now)}`}`, body: [r.insurer, `due ${dmy(r.clock.due)}`].filter(Boolean).join(", "),
        linkUrl: `/dashboard/insurance-claims/${r.claimId}`,
      });
      told++;
    }
    await tx.execute(sql`UPDATE insurance_claim_process SET alerts = alerts || ${JSON.stringify({ [r.a.key]: r.a.stamp })}::jsonb WHERE claim_id = ${r.claimId}::uuid AND tenant_id = ${tenantId}::uuid`);
  }
  return { told };
}
