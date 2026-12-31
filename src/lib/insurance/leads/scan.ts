/**
 * The follow-up bell for insurance leads: from 9 in the morning (India) the
 * owner is told once about each follow-up that is due today or up to two weeks
 * late. A new follow-up date rings again. In-app and phone only: no task is
 * made and nobody is mailed. Server only.
 */

import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { loadTenantLicense } from "@/lib/auth/license";
import { textList } from "@/lib/metrics/scope";
import { createNotification } from "@/lib/notifications/create";
import { BELL_DAYS, BELL_FROM_HOUR, CLOSED_STAGES, followUpBell, INSURANCE_LEADS_FLAG } from "./core";

/** India's date and hour now. */
export function indiaNow(at = new Date()): { today: string; hour: number } {
  const ist = new Date(at.getTime() + 5.5 * 3_600_000).toISOString();
  return { today: ist.slice(0, 10), hour: Number(ist.slice(11, 13)) };
}

export async function runLeadFollowUpScan(tx: Tx, tenantId: string, at = new Date()): Promise<{ told: number }> {
  const { today, hour } = indiaNow(at);
  if (hour < BELL_FROM_HOUR) return { told: 0 };
  if ((await loadTenantLicense(tenantId)).featureFlags?.[INSURANCE_LEADS_FLAG] !== true) return { told: 0 };
  const day = sql`(l.next_follow_up_at AT TIME ZONE 'Asia/Kolkata')::date`;
  const due = (await tx.execute(sql`
    SELECT l.id, l.name, l.insurance_product AS product, ${day}::text AS due, u.id AS owner_id
      FROM leads l LEFT JOIN users u ON u.id = l.owner_id AND u.tenant_id = l.tenant_id AND u.status = 'active' AND u.deleted_at IS NULL
     WHERE l.tenant_id = ${tenantId}::uuid AND (l.insurance_product IS NOT NULL OR l.pipeline = 'insurance')
       AND l.converted_investor_id IS NULL AND l.lost_reason IS DISTINCT FROM '__deleted__'
       AND lower(COALESCE(l.stage::text, 'new')) NOT IN (${textList([...CLOSED_STAGES])})
       AND ${day} BETWEEN ${today}::date - ${BELL_DAYS}::int AND ${today}::date
       AND l.follow_up_rung_for IS DISTINCT FROM ${day}
     ORDER BY l.next_follow_up_at LIMIT 500`)).rows as Array<{ id: string; name: string; product: string | null; due: string; owner_id: string | null }>;
  if (!due.length) return { told: 0 };
  // Nobody working here owns it: the firm's owners hear about it.
  const owners = due.some((d) => !d.owner_id)
    ? ((await tx.execute(sql`SELECT id FROM users WHERE tenant_id = ${tenantId}::uuid AND status = 'active' AND deleted_at IS NULL AND 'owner' = ANY(roles::text[])`)).rows as Array<{ id: string }>).map((r) => r.id)
    : [];
  let told = 0;
  for (const d of due) {
    const bell = followUpBell({ name: d.name, product: d.product, due: d.due }, today);
    if (!bell) continue;
    for (const userId of d.owner_id ? [d.owner_id] : owners) {
      await createNotification(tx, { tenantId, userId, kind: "lead.follow_up", ...bell, linkUrl: `/dashboard/leads/${d.id}` });
      told++;
    }
    await tx.execute(sql`UPDATE leads SET follow_up_rung_for = ${d.due}::date WHERE id = ${d.id}::uuid AND tenant_id = ${tenantId}::uuid`);
  }
  return { told };
}
