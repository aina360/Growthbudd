/**
 * What the reminder scanner does for insurer quotes, for a firm with the
 * switch "insuranceRfq" on: raise renewal RFQs that are due, tell an owner
 * once about each thing that needs them, and lapse lost renewals. In-app
 * notifications only: nothing here mails anyone or makes a task.
 *
 *   due       the comparison is due to the client and has not gone
 *   late      an insurer has not answered by the reply date
 *   decide    the client has had the comparison for two days
 *   expired   the quotes ran out before the client chose
 */

import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { loadTenantLicense } from "@/lib/auth/license";
import { formatDate } from "@/lib/format";
import { createNotification, type NotifySeverity } from "@/lib/notifications/create";
import { workingDayStarted } from "@/lib/tasks/due";
import { RFQ_FLAG } from "./core";
import { AFTER_CHOICE } from "./list-core";
import { autoRaiseRenewals } from "./renewal";
import { istToday } from "./renewal-core";
import { lapseLostRenewals } from "./settle";

export const DECIDE_AFTER_DAYS = 2;

export type AlertRow = {
  opportunityId: string; rfqNo: string; client: string; stage: string; quoteDueOn: string | null; replyBy: string | null; validTill: string | null;
  sharedOn: string | null; waiting: string[]; quotes: number; alerts: Record<string, string>;
};
export type Alert = { key: "due" | "late" | "decide" | "expired"; stamp: string; severity: NotifySeverity; title: string; body: string };

/** The reminders this request needs now. `stamp` is what it was about, so moving a date asks again. */
export function alertsFor(r: AlertRow, today: string): Alert[] {
  if (AFTER_CHOICE.has(r.stage)) return [];
  const out: Alert[] = [], add = (a: Alert) => { if (r.alerts[a.key] !== a.stamp) out.push(a); };
  const quotes = `${r.quotes} quote${r.quotes === 1 ? "" : "s"} received`;
  if (!r.sharedOn && r.quoteDueOn && r.quoteDueOn <= today) {
    const late = r.quoteDueOn < today;
    add({ key: "due", stamp: r.quoteDueOn, severity: late ? "warning" : "info", title: `${r.client}: quotes due to the client ${late ? formatDate(r.quoteDueOn) : "today"}`, body: `${r.rfqNo}, ${quotes}.` });
  }
  if (!r.sharedOn && r.replyBy && r.replyBy < today && r.waiting.length) {
    add({ key: "late", stamp: r.replyBy, severity: "warning", title: `${r.client}: no reply from ${r.waiting.join(", ")}`, body: `${r.rfqNo}, asked to reply by ${formatDate(r.replyBy)}.` });
  }
  if (r.validTill && r.validTill < today && r.quotes > 0) {
    add({ key: "expired", stamp: r.validTill, severity: "warning", title: `${r.client}: the quotes have expired`, body: `${r.rfqNo}, valid until ${formatDate(r.validTill)}.` });
  } else if (r.sharedOn && Date.parse(today) - Date.parse(r.sharedOn) >= DECIDE_AFTER_DAYS * 864e5) {
    add({ key: "decide", stamp: r.sharedOn, severity: "info", title: `${r.client}: ask which quote they want`, body: `${r.rfqNo}, comparison sent ${formatDate(r.sharedOn)}.` });
  }
  return out;
}

export async function remind(tx: Tx, tenantId: string): Promise<number> {
  const today = istToday();
  // Parked opportunities wait for their own revisit date.
  const rows = (await tx.execute(sql`
    SELECT r.id, r.opportunity_id, r.rfq_no, r.quote_due_on::text AS due, r.reply_by::text AS reply_by, r.valid_till::text AS valid_till, r.alerts,
           (r.shared_at AT TIME ZONE 'Asia/Kolkata')::date::text AS shared_on, i.name AS client, COALESCE(bi.current_stage_key, 'identified') AS stage, u.id AS owner_id,
           (SELECT COUNT(*)::int FROM insurance_rfq_quotes q WHERE q.tenant_id = r.tenant_id AND q.rfq_id = r.id AND q.status = 'quoted') AS quotes,
           ARRAY(SELECT q.insurer FROM insurance_rfq_quotes q WHERE q.tenant_id = r.tenant_id AND q.rfq_id = r.id AND q.status = 'awaited' AND q.asked_at IS NOT NULL ORDER BY 1) AS waiting
      FROM insurance_rfqs r
      JOIN client_opportunities o ON o.id = r.opportunity_id AND o.tenant_id = r.tenant_id AND o.status = 'open' AND o.parked_at IS NULL
      JOIN investors i ON i.id = o.investor_id AND i.tenant_id = o.tenant_id AND i.deleted_at IS NULL
      JOIN users u ON u.id = COALESCE(o.owner_id, r.created_by) AND u.status = 'active' AND u.deleted_at IS NULL
      LEFT JOIN blueprint_instances bi ON bi.tenant_id = o.tenant_id AND bi.subject_type = 'opportunity' AND bi.subject_id = o.id
     WHERE r.tenant_id = ${tenantId}::uuid AND (r.quote_due_on <= ${today}::date OR r.reply_by < ${today}::date OR r.valid_till < ${today}::date OR r.shared_at IS NOT NULL)
     ORDER BY r.created_at LIMIT 1000`)).rows as Array<Record<string, any>>;
  let n = 0;
  for (const r of rows) {
    const found = alertsFor({
      opportunityId: r.opportunity_id, rfqNo: r.rfq_no, client: r.client, stage: r.stage, quoteDueOn: r.due, replyBy: r.reply_by, validTill: r.valid_till,
      sharedOn: r.shared_on, waiting: r.waiting, quotes: Number(r.quotes), alerts: r.alerts ?? {},
    }, today);
    if (!found.length) continue;
    for (const a of found) {
      await createNotification(tx, { tenantId, userId: r.owner_id, kind: `insurance_rfq.${a.key}`, severity: a.severity, title: a.title, body: a.body, linkUrl: `/dashboard/opportunities/${r.opportunity_id}` });
      n++;
    }
    await tx.execute(sql`UPDATE insurance_rfqs SET alerts = alerts || ${JSON.stringify(Object.fromEntries(found.map((a) => [a.key, a.stamp])))}::jsonb WHERE id = ${r.id}::uuid AND tenant_id = ${tenantId}::uuid`);
  }
  return n;
}

export async function runRfqScan(tx: Tx, tenantId: string): Promise<{ raised: number; reminded: number; lapsed: number }> {
  if ((await loadTenantLicense(tenantId)).featureFlags?.[RFQ_FLAG] !== true || !workingDayStarted()) return { raised: 0, reminded: 0, lapsed: 0 };
  return { raised: await autoRaiseRenewals(tx, tenantId), reminded: await remind(tx, tenantId), lapsed: await lapseLostRenewals(tx, tenantId) };
}
