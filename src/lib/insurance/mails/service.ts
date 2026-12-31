/** The settings behind the insurance mails: what is on, who they leave from, and how they went. */

import { sql } from "drizzle-orm";
import { withTenant, type Tx } from "@/db/client";
import { insuranceMailSettings, insuranceMailSwitches } from "@/db/schema";
import { loadTenantLicense } from "@/lib/auth/license";
import type { SessionUser } from "@/lib/auth/session";
import { ensureStarterTemplate } from "@/lib/templates/ensure";
import { mailItem, MAILS_FLAG, notSentReason, type MailSettings } from "./core";

const fail = (message: string, status: number) => Object.assign(new Error(message), { status });

export const mailsEnabled = async (s: SessionUser): Promise<boolean> => (await loadTenantLicense(s.tenantId, s.roles)).featureFlags?.[MAILS_FLAG] === true;

export type SwitchState = { onSince: Date | null; changedAt: Date; changedBy: string | null };
export async function loadSwitches(tx: Tx, tenantId: string): Promise<Map<string, SwitchState>> {
  const rows = (await tx.execute(sql`
    SELECT s.key, s.on_since, s.changed_at, u.name FROM insurance_mail_switches s LEFT JOIN users u ON u.id = s.changed_by WHERE s.tenant_id = ${tenantId}::uuid`)).rows as Array<Record<string, any>>;
  return new Map(rows.map((r) => [r.key, { onSince: r.on_since ? new Date(r.on_since) : null, changedAt: new Date(r.changed_at), changedBy: r.name ?? null }]));
}

export async function loadSettings(tx: Tx, tenantId: string): Promise<MailSettings> {
  const [r] = (await tx.execute(sql`
    SELECT s.copy_to, p.id AS personal, c.id AS commercial FROM insurance_mail_settings s
      LEFT JOIN users p ON p.id = s.personal_sender AND p.status = 'active' AND p.deleted_at IS NULL
      LEFT JOIN users c ON c.id = s.commercial_sender AND c.status = 'active' AND c.deleted_at IS NULL
     WHERE s.tenant_id = ${tenantId}::uuid`)).rows as Array<Record<string, any>>;
  return { personalSender: r?.personal ?? null, commercialSender: r?.commercial ?? null, copyTo: r?.copy_to ?? null };
}

export type MailState = { on: boolean; since: string | null; by: string | null; sent: number; notSent: number; reason: string | null; templateId: string | null };
export type MailPerson = { id: string; name: string; email: string; mailbox: boolean };

export async function loadMailPage(tx: Tx, tenantId: string) {
  const on = await loadSwitches(tx, tenantId);
  const counts = (await tx.execute(sql`
    SELECT key, (COUNT(*) FILTER (WHERE status = 'sent'))::int AS sent,
           (COUNT(*) FILTER (WHERE status IN ('failed', 'skipped') OR (status = 'sending' AND created_at < now() - interval '1 hour')))::int AS not_sent,
           (array_agg(reason ORDER BY created_at DESC) FILTER (WHERE status IN ('failed', 'skipped')))[1] AS reason
      FROM insurance_mail_log WHERE tenant_id = ${tenantId}::uuid AND created_at > now() - interval '30 days' GROUP BY key`)).rows as Array<Record<string, any>>;
  const templates = (await tx.execute(sql`SELECT key, id FROM templates WHERE tenant_id = ${tenantId}::uuid AND channel = 'email' AND key LIKE 'ins\\_%'`)).rows as Array<{ key: string; id: string }>;
  const people = (await tx.execute(sql`
    SELECT u.id, u.name, u.email, EXISTS (SELECT 1 FROM tenant_integrations t WHERE t.tenant_id = u.tenant_id AND t.user_id = u.id AND t.provider = 'mailbox' AND t.is_active) AS mailbox
      FROM users u WHERE u.tenant_id = ${tenantId}::uuid AND u.status = 'active' AND u.deleted_at IS NULL ORDER BY u.name`)).rows as MailPerson[];
  // The ready-made automation that also writes to the client before a premium is due.
  const [rule] = (await tx.execute(sql`
    SELECT name FROM workflow_rules WHERE tenant_id = ${tenantId}::uuid AND module = 'insurance' AND enabled AND trigger_type = 'date_field' AND trigger_config->>'field' = 'next_premium_due_date' LIMIT 1`)).rows as Array<{ name: string }>;
  const state = (key: string): MailState => {
    const s = on.get(key), c = counts.find((x) => x.key === key);
    return {
      on: !!s?.onSince, since: s?.onSince?.toISOString() ?? null, by: s?.changedBy ?? null, sent: Number(c?.sent ?? 0), notSent: Number(c?.not_sent ?? 0), reason: notSentReason(c?.reason ?? null),
      templateId: templates.find((t) => t.key === key)?.id ?? null,
    };
  };
  return { state, people, settings: await loadSettings(tx, tenantId), alsoBy: rule?.name ?? null };
}

/** On from now, or off. Switching on a mail that is already on keeps its date. */
export async function setSwitch(tx: Tx, s: SessionUser, key: string, on: boolean): Promise<void> {
  const item = mailItem(key);
  if (!item) throw fail("Unknown mail", 404);
  if (on && item.kind === "mail") await ensureStarterTemplate(tx, s.tenantId, s.userId, key);
  const onSince = on ? new Date() : null, now = new Date();
  await tx.insert(insuranceMailSwitches).values({ tenantId: s.tenantId, key, onSince, changedBy: s.userId, changedAt: now }).onConflictDoUpdate({
    target: [insuranceMailSwitches.tenantId, insuranceMailSwitches.key],
    set: { onSince: on ? sql`COALESCE(${insuranceMailSwitches.onSince}, now())` : null, changedBy: s.userId, changedAt: now },
  });
}

/** The firm's own copy of a mail's wording, made the first time it is opened. */
export async function wordingOf(tx: Tx, s: SessionUser, key: string): Promise<string> {
  if (mailItem(key)?.kind !== "mail") throw fail("Unknown mail", 404);
  await ensureStarterTemplate(tx, s.tenantId, s.userId, key);
  const [t] = (await tx.execute(sql`SELECT id FROM templates WHERE tenant_id = ${s.tenantId}::uuid AND key = ${key} AND channel = 'email' LIMIT 1`)).rows as Array<{ id: string }>;
  return t.id;
}

export async function saveSettings(tx: Tx, s: SessionUser, v: MailSettings): Promise<void> {
  const ids = [...new Set([v.personalSender, v.commercialSender].filter((x): x is string => !!x))];
  for (const id of ids) {
    const [u] = (await tx.execute(sql`SELECT 1 FROM users WHERE id = ${id}::uuid AND tenant_id = ${s.tenantId}::uuid AND status = 'active' AND deleted_at IS NULL`)).rows;
    if (!u) throw fail("Pick an active team member.", 400);
  }
  const row = { ...v, updatedBy: s.userId, updatedAt: new Date() };
  await tx.insert(insuranceMailSettings).values({ tenantId: s.tenantId, ...row }).onConflictDoUpdate({ target: insuranceMailSettings.tenantId, set: row });
}

/** For one firm's own transaction, with the person named. */
export const asPerson = <T>(s: SessionUser, fn: (tx: Tx) => Promise<T>): Promise<T> =>
  withTenant(s.tenantId, fn, { userId: s.userId, branchId: s.branchId ?? undefined, roles: s.roles });
