/**
 * What the reminder scanner does between an approved quote and the policy, for
 * a firm with the switch "insuranceIssuance" on:
 *
 *   sends     the client's form once a quote is approved, and the request to
 *             the insurer once the form is filled, and one reminder to the
 *             client when the form is still empty after three days, each only
 *             when the owner has switched it on (Client forms). Tried once;
 *             when it does not go, the opportunity's owner is told.
 *   reminds   its owner, once, of what has waited too long. In-app only: no
 *             mail, no task.
 */

import { sql } from "drizzle-orm";
import { type Tx, withTenant } from "@/db/client";
import { createNotification } from "@/lib/notifications/create";
import { INSURANCE_JOURNEY_PATHS, journeyOf } from "@/lib/opportunities/stages";
import { workingDayStarted } from "@/lib/tasks/due";
import { startingType } from "../rfq/core";
import { makeForm, personAs, sendForm } from "./client-form";
import { clientReminderDue, type Facts, formReminder, type Process, proposalSettled, remindersOf, type Trip, tripOf } from "./core";
import { act, issuanceEnabled, istDay, KEY, loadIssuanceSettings, openRaw, processFor, standing, stepQuote, suggestedForm, viewOf } from "./service";

type Row = {
  id: string; client: string; approvedAt: string; process: Process; facts: Facts; alerts: Record<string, string>; trip: Trip | null; people: string[];
  form: { id: string; status: string; since: string; sentAt: string | null; remindedAt: string | null; expiresAt: string; submittedAt: string | null; conflicts: number } | null;
};
const iso = (v: unknown): string | null => (v ? new Date(v as string).toISOString() : null);
/** The stages after a quote is approved, but for the last. */
export const AFTER = [...new Set(Object.entries(KEY).flatMap(([j, k]) => { const path = INSURANCE_JOURNEY_PATHS[j as keyof typeof KEY] as string[]; return path.slice(path.indexOf(k.proposal), -1); }))];

/** Every approved quote not yet a delivered policy, and closed ones still owed a refund. Parked ones wait for their own date. */
async function rowsOf(tx: Tx, tenantId: string): Promise<Row[]> {
  const found = (await tx.execute(sql`
    SELECT o.id, o.status, o.product, o.step_details, i.name AS client, COALESCE(bi.current_stage_key, 'identified') AS stage, s.process, COALESCE(s.alerts, '{}'::jsonb) AS alerts, r.policy_type, r.details AS asked, h.at AS approved_at,
           f.id AS form_id, f.status AS form_status, COALESCE(f.sent_at, f.created_at) AS form_since, f.sent_at, f.reminded_at, f.expires_at, f.submitted_at, jsonb_array_length(f.conflicts) AS conflicts,
           jsonb_build_object('depart', f.answers->'depart', 'return', f.answers->'return', 'destination', f.answers->'destination') AS answers,
           ARRAY(SELECT u.id::text FROM users u WHERE u.tenant_id = o.tenant_id AND u.status = 'active' AND u.deleted_at IS NULL AND u.id IN (o.owner_id, i.rm_id) ORDER BY (u.id = o.owner_id) DESC NULLS LAST) AS people
      FROM client_opportunities o
      JOIN investors i ON i.id = o.investor_id AND i.tenant_id = o.tenant_id AND i.deleted_at IS NULL
      LEFT JOIN blueprint_instances bi ON bi.tenant_id = o.tenant_id AND bi.subject_type = 'opportunity' AND bi.subject_id = o.id
      LEFT JOIN insurance_rfqs r ON r.opportunity_id = o.id AND r.tenant_id = o.tenant_id
      LEFT JOIN insurance_issuance s ON s.opportunity_id = o.id AND s.tenant_id = o.tenant_id
      LEFT JOIN insurance_client_forms f ON f.opportunity_id = o.id AND f.tenant_id = o.tenant_id AND f.status <> 'cancelled'
      LEFT JOIN LATERAL (
        SELECT max(x.entered_at) AS at FROM blueprint_stage_history x WHERE x.tenant_id = o.tenant_id AND x.subject_type = 'opportunity' AND x.subject_id = o.id AND x.stage_key IN ('gi_boe', 'li_submitted')) h ON TRUE
     WHERE o.tenant_id = ${tenantId}::uuid AND o.pipeline = 'insurance' AND o.parked_at IS NULL
       AND ((o.status = 'open' AND bi.current_stage_key IN (${sql.join(AFTER.map((k) => sql`${k}`), sql`, `)}))
            OR (o.status <> 'open' AND jsonb_path_exists(s.process, '$.refunds[*] ? (!exists(@.on))')))
     ORDER BY o.created_at LIMIT 2000`)).rows as Array<Record<string, any>>;
  return found.flatMap((r): Row[] => {
    const journey = journeyOf({ stepDetails: r.step_details });
    if (!journey) return [];
    const sd = r.step_details ?? {}, chosen = stepQuote(sd.gi_review?.chosen ?? sd.li_quotation?.chosen, null), { approved, facts } = standing(journey, r.status, r.stage, !!chosen, !!r.process);
    if (!approved || !chosen) return [];
    const type = r.policy_type ?? sd[KEY[journey].policy]?.policyType ?? startingType(r.product), approvedAt = iso(r.approved_at) ?? new Date().toISOString();
    return [{
      id: r.id, client: r.client, approvedAt, facts, alerts: r.alerts, people: r.people, process: processFor(r.process, chosen.insurer, type, approved, approvedAt),
      trip: tripOf(type, r.submitted_at ? r.answers : null, r.asked), form: r.form_id ? { id: r.form_id, status: r.form_status, since: iso(r.form_since)!, sentAt: iso(r.sent_at), remindedAt: iso(r.reminded_at), expiresAt: iso(r.expires_at)!, submittedAt: iso(r.submitted_at), conflicts: Number(r.conflicts ?? 0) } : null,
    }];
  });
}

const link = (r: Row) => `/dashboard/opportunities/${r.id}`;
/** Said once: the stamp is kept with the opportunity. */
const keep = (tx: Tx, tenantId: string, r: Row, stamps: Record<string, string>) => tx.execute(sql`
  INSERT INTO insurance_issuance (opportunity_id, tenant_id, alerts) VALUES (${r.id}::uuid, ${tenantId}::uuid, ${JSON.stringify(stamps)}::jsonb)
  ON CONFLICT (opportunity_id) DO UPDATE SET alerts = insurance_issuance.alerts || excluded.alerts`);

export async function remindIssuance(tenantId: string): Promise<number> {
  return withTenant(tenantId, async (tx) => {
    const today = istDay(), owners = (await tx.execute(sql`SELECT id::text FROM users WHERE tenant_id = ${tenantId}::uuid AND status = 'active' AND deleted_at IS NULL AND 'owner' = ANY(roles::text[])`)).rows as Array<{ id: string }>;
    let told = 0;
    for (const r of await rowsOf(tx, tenantId)) {
      const form = r.facts.open && !proposalSettled(r.process, r.facts) ? formReminder(r.form, today) : null;
      const due = [...remindersOf(r.process, r.facts, today, r.trip), ...(form ? [form] : [])].filter((x) => r.alerts[x.key] !== x.stamp);
      if (!due.length) continue;
      for (const x of due) {
        for (const userId of r.people.length ? r.people.slice(0, 1) : owners.map((u) => u.id)) {
          await createNotification(tx, { tenantId, userId, kind: `insurance_issuance.${x.key.split("_")[0]}`, severity: x.key === "trip" ? "warning" : "info", title: `${r.client}: ${x.title}`, body: r.process.insurer, linkUrl: link(r) });
          told++;
        }
      }
      await keep(tx, tenantId, r, Object.fromEntries(due.map((x) => [x.key, x.stamp])));
    }
    return told;
  });
}

/** The mails the owner may switch on. The client is reminded only in working hours. */
export async function sendIssuanceMails(tenantId: string, daytime = workingDayStarted()): Promise<number> {
  const now = new Date();
  const { settings, rows } = await withTenant(tenantId, async (tx) => {
    const settings = await loadIssuanceSettings(tx, tenantId);
    return { settings, rows: settings.autoFormSince || settings.autoRemindSince || settings.autoInsurerSince ? await rowsOf(tx, tenantId) : [] };
  });
  let sent = 0;
  for (const r of rows) {
    if (!r.facts.open || !r.people[0] || proposalSettled(r.process, r.facts) || r.process.proposals.length) continue;
    const form = !!settings.autoFormSince && r.approvedAt >= settings.autoFormSince && !r.form && r.alerts.auto_form !== r.approvedAt;
    const insurer = !form && !!settings.autoInsurerSince && !!r.form?.submittedAt && r.form.submittedAt >= settings.autoInsurerSince && !r.process.sent && r.alerts.auto_insurer !== r.form.submittedAt;
    const remind = !form && !insurer && daytime && clientReminderDue(r.form, settings.autoRemindSince, now, istDay(now));
    if (!form && !insurer && !remind) continue;
    const s = await personAs(tenantId, r.people[0]);
    if (!s) continue;
    try {
      if (form) {
        // Marked and made together, so a second scan never sends another.
        const made = await withTenant(tenantId, async (tx) => {
          const o = await openRaw(tx, tenantId, r.id, true);
          const had = (await tx.execute(sql`SELECT 1 FROM insurance_client_forms WHERE tenant_id = ${tenantId}::uuid AND opportunity_id = ${r.id}::uuid AND status <> 'cancelled'`)).rows.length > 0;
          await keep(tx, tenantId, r, { auto_form: r.approvedAt });
          if (had || !o.approved) return false;
          await makeForm(tx, o, suggestedForm(o), s.userId, "Automatic");
          return true;
        });
        if (!made) continue;
        await sendForm(s, r.id);
      } else if (remind) {
        const mine = await withTenant(tenantId, async (tx) => (await tx.execute(sql`
          UPDATE insurance_client_forms SET reminded_at = now(), updated_at = now()
           WHERE id = ${r.form!.id}::uuid AND tenant_id = ${tenantId}::uuid AND status IN ('sent', 'opened') AND reminded_at IS NULL RETURNING id`)).rows.length > 0);
        if (!mine) continue;
        await sendForm(s, r.id);
      } else {
        await withTenant(tenantId, (tx) => keep(tx, tenantId, r, { auto_insurer: r.form!.submittedAt! }));
        if (r.form!.conflicts) throw new Error("Some answers differ from the client's record. Check them first.");
        const to = (await withTenant(tenantId, async (tx) => viewOf(tx, s, await openRaw(tx, tenantId, r.id)))).insurerEmail;
        if (!to) throw new Error(`There is no email address for ${r.process.insurer}.`);
        await act(s, r.id, { do: "requested", to });
      }
      sent++;
    } catch (e) {
      const title = form ? `${r.client}: the form was not emailed` : remind ? `${r.client}: the reminder for the form was not emailed` : `${r.client}: the request to ${r.process.insurer} was not emailed`;
      await withTenant(tenantId, (tx) => createNotification(tx, { tenantId, userId: s.userId, kind: "insurance_issuance.not_sent", severity: "warning", title, body: (e as Error).message.slice(0, 300), linkUrl: link(r) }));
    }
  }
  return sent;
}

export async function runIssuanceScan(tenantId: string): Promise<{ sent: number; told: number }> {
  if (!(await issuanceEnabled({ tenantId }))) return { sent: 0, told: 0 };
  return { sent: await sendIssuanceMails(tenantId), told: workingDayStarted() ? await remindIssuance(tenantId) : 0 };
}
