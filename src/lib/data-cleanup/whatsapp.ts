/**
 * Is this client / lead on WhatsApp? SERVER-ONLY.
 *
 * WhatsApp has no public "does this number have WhatsApp" lookup any more —
 * Meta closed the contacts check, and tools that "verify" numbers do it by
 * scraping, which breaks Meta's terms and gets a business number banned. So
 * the CRM learns it from what happened to the firm's OWN messages, which is
 * exact rather than guessed:
 *
 *   • 'on'      — a message to them was delivered or read, or they wrote to the
 *                 firm on WhatsApp;
 *   • 'not_on'  — WhatsApp refused a message because the number cannot receive
 *                 it (Meta error 131026: not a WhatsApp number, or an app too
 *                 old to accept business messages);
 *   • null      — nothing sent yet, so not known.
 *
 * The LATEST piece of evidence wins, so someone who joins WhatsApp later
 * turns 'on' with the next delivered message. Kept on investors / leads
 * (whatsapp_status, whatsapp_checked_at — migration 0375) without touching
 * updated_at, so it never reads as an edit.
 *
 * Refreshed: when a WhatsApp status arrives (Vartify webhook), nightly in the
 * daily ops scan, and from "Check now" on the Data clean-up page.
 */
import { sql, type SQL } from "drizzle-orm";
import type { Tx } from "@/db/client";

export type WhatsappStatus = "on" | "not_on";

/** Meta's "this number cannot receive WhatsApp messages" — code 131026 and how providers word it. */
export const NOT_ON_WHATSAPP_RE = "131026|not (a )?(valid )?whatsapp (user|number)|not on whatsapp|undeliverable";

const evidence = (subjectCol: "investor_id" | "lead_id", where: SQL) => sql`
  SELECT DISTINCT ON (c.${sql.raw(subjectCol)}) c.${sql.raw(subjectCol)} AS subject_id,
         CASE WHEN c.direction = 'inbound' OR c.status IN ('delivered', 'read', 'replied') THEN 'on' ELSE 'not_on' END AS status,
         GREATEST(c.created_at, c.delivered_at, c.read_at, c.replied_at, c.failed_at) AS at
  FROM communications c
  WHERE c.channel = 'whatsapp' AND c.${sql.raw(subjectCol)} IS NOT NULL AND ${where}
    AND (c.direction = 'inbound'
      OR c.status IN ('delivered', 'read', 'replied')
      OR (c.status = 'failed' AND c.status_reason ~* ${NOT_ON_WHATSAPP_RE}))
  ORDER BY c.${sql.raw(subjectCol)}, GREATEST(c.created_at, c.delivered_at, c.read_at, c.replied_at, c.failed_at) DESC`;

async function refresh(tx: Tx, where: SQL): Promise<number> {
  let n = 0;
  for (const [table, col] of [["investors", "investor_id"], ["leads", "lead_id"]] as const) {
    const r = await tx.execute(sql`
      UPDATE ${sql.raw(table)} s SET whatsapp_status = e.status, whatsapp_checked_at = e.at
      FROM (${evidence(col, where)}) e
      WHERE s.id = e.subject_id
        AND (s.whatsapp_status IS DISTINCT FROM e.status OR s.whatsapp_checked_at IS DISTINCT FROM e.at)`);
    n += Number((r as { rowCount?: number | null }).rowCount ?? 0);
  }
  return n;
}

/** Every client and lead of one firm. */
export function refreshWhatsappStatus(tx: Tx, tenantId: string): Promise<number> {
  return refresh(tx, sql`c.tenant_id = ${tenantId}::uuid`);
}

/** The client or lead one message was for — run when its WhatsApp status arrives. */
export function refreshWhatsappForMessage(tx: Tx, communicationId: string): Promise<number> {
  return refresh(
    tx,
    sql`(c.tenant_id, COALESCE(c.investor_id, c.lead_id)) = (
          SELECT m.tenant_id, COALESCE(m.investor_id, m.lead_id) FROM communications m WHERE m.id = ${communicationId}::uuid)`
  );
}

export type WhatsappCounts = { on: number; notOn: number; unknown: number; noNumber: number };

/** Live clients (or leads) by WhatsApp status, inside the viewer's scope. */
export async function whatsappCounts(tx: Tx, table: "investors" | "leads", where: SQL): Promise<WhatsappCounts> {
  const alias = table === "investors" ? "i" : "l";
  const number =
    table === "investors"
      ? sql`COALESCE(NULLIF(trim(i.whatsapp_phone), ''), NULLIF(trim(i.phone), ''))`
      : sql`NULLIF(trim(l.phone), '')`;
  const r = await tx.execute(sql`
    SELECT
      COUNT(*) FILTER (WHERE ${sql.raw(alias)}.whatsapp_status = 'on')::int AS on_,
      COUNT(*) FILTER (WHERE ${sql.raw(alias)}.whatsapp_status = 'not_on')::int AS not_on,
      COUNT(*) FILTER (WHERE ${sql.raw(alias)}.whatsapp_status IS NULL AND ${number} IS NOT NULL)::int AS unknown,
      COUNT(*) FILTER (WHERE ${sql.raw(alias)}.whatsapp_status IS NULL AND ${number} IS NULL)::int AS no_number
    FROM ${sql.raw(table)} ${sql.raw(alias)}
    WHERE ${where}`);
  const x = ((r.rows as Array<{ on_: number; not_on: number; unknown: number; no_number: number }>)[0] ?? {}) as Partial<{ on_: number; not_on: number; unknown: number; no_number: number }>;
  return { on: x.on_ ?? 0, notOn: x.not_on ?? 0, unknown: x.unknown ?? 0, noNumber: x.no_number ?? 0 };
}

export type NotOnRow = { id: string; name: string; number: string | null; at: string | null };

/** The clients / leads WhatsApp could not reach — the list to call and fix. */
export async function notOnWhatsapp(tx: Tx, table: "investors" | "leads", where: SQL, limit = 200): Promise<NotOnRow[]> {
  const alias = table === "investors" ? "i" : "l";
  const number = table === "investors" ? sql`COALESCE(NULLIF(trim(i.whatsapp_phone), ''), i.phone)` : sql`l.phone`;
  const r = await tx.execute(sql`
    SELECT ${sql.raw(alias)}.id, ${sql.raw(alias)}.name, ${number} AS number, ${sql.raw(alias)}.whatsapp_checked_at AS at
    FROM ${sql.raw(table)} ${sql.raw(alias)}
    WHERE ${where} AND ${sql.raw(alias)}.whatsapp_status = 'not_on'
    ORDER BY ${sql.raw(alias)}.name
    LIMIT ${limit}`);
  return (r.rows as Array<{ id: string; name: string; number: string | null; at: string | Date | null }>).map((x) => ({ id: x.id, name: x.name, number: x.number, at: x.at ? new Date(x.at).toISOString() : null }));
}
