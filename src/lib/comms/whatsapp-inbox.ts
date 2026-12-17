/**
 * The WhatsApp Chats page (/dashboard/whatsapp): one row per client or lead
 * the firm has a WhatsApp conversation with, newest first, from the CRM's own
 * message log — sends from the CRM and the replies Vartify's webhook (and the
 * open chat) record. Access is the Communications rule (`commsScopeSql`), so
 * an RM sees only their own clients' and leads' chats.
 */

import { sql } from "drizzle-orm";
import type { SessionUser } from "@/lib/auth/session";
import { commsScopeSql } from "./inbox-scope";

export type WaChatRow = {
  type: "investor" | "lead";
  id: string;
  name: string;
  phone: string | null;
  lastAt: string;
  lastDirection: "inbound" | "outbound";
  lastStatus: string;
  preview: string;
  /** The client wrote last — nobody has answered yet. */
  awaiting: boolean;
};

type Row = {
  kind: "investor" | "lead"; rid: string; name: string; phone: string | null;
  created_at: string | Date; direction: "inbound" | "outbound"; status: string;
  template_key: string | null; body: string | null; total: string | number; awaiting_total: string | number;
};

export type WaChatList = { chats: WaChatRow[]; awaitingCount: number; total: number };

/** How far back the list looks. */
const LOOKBACK_DAYS = 180;

export async function listWhatsAppChats(
  tx: any,
  session: SessionUser,
  opts: { q?: string; awaiting?: boolean; limit?: number } = {},
): Promise<WaChatList> {
  const scope = await commsScopeSql(tx, session, "c");
  const q = (opts.q ?? "").trim();
  const digits = q.replace(/\D/g, "");
  const like = `%${q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
  const search = !q
    ? sql`TRUE`
    : digits.length >= 4
      ? sql`regexp_replace(COALESCE(x.phone, ''), '\\D', '', 'g') LIKE ${`%${digits}%`}`
      : sql`x.name ILIKE ${like}`;
  const limit = Math.min(Math.max(opts.limit ?? 100, 1), 300);

  const r = await tx.execute(sql`
    WITH last AS (
      SELECT DISTINCT ON (COALESCE(c.investor_id, c.lead_id))
        c.investor_id, c.lead_id, c.direction, c.status, c.created_at,
        c.payload, c.inbound_content, c.template_key
      FROM communications c
      WHERE c.tenant_id = ${session.tenantId}::uuid
        AND c.channel = 'whatsapp'
        AND (c.investor_id IS NOT NULL OR c.lead_id IS NOT NULL)
        AND c.status NOT LIKE 'skipped%'
        AND c.created_at > now() - make_interval(days => ${LOOKBACK_DAYS}::int)
        AND ${scope}
      ORDER BY COALESCE(c.investor_id, c.lead_id), c.created_at DESC
    ),
    x AS (
      SELECT
        CASE WHEN last.investor_id IS NOT NULL THEN 'investor' ELSE 'lead' END AS kind,
        COALESCE(last.investor_id, last.lead_id) AS rid,
        COALESCE(i.name, l.name, 'Unknown') AS name,
        COALESCE(NULLIF(i.whatsapp_phone, ''), i.phone, l.phone) AS phone,
        last.created_at, last.direction, last.status, last.template_key,
        COALESCE(last.inbound_content->>'text', last.payload->'rendered'->>'text', last.payload->>'text', '') AS body
      FROM last
      LEFT JOIN investors i ON i.id = last.investor_id AND i.tenant_id = ${session.tenantId}::uuid
      LEFT JOIN leads l ON l.id = last.lead_id AND last.investor_id IS NULL AND l.tenant_id = ${session.tenantId}::uuid
      WHERE (last.investor_id IS NULL OR (i.id IS NOT NULL AND i.deleted_at IS NULL AND i.merged_into_id IS NULL))
        AND (last.investor_id IS NOT NULL OR (l.id IS NOT NULL AND l.lost_reason IS DISTINCT FROM '__deleted__'))
    ),
    f AS (
      SELECT x.*, count(*) OVER () AS total,
        count(*) FILTER (WHERE x.direction = 'inbound') OVER () AS awaiting_total
      FROM x WHERE ${search}
    )
    SELECT * FROM f
    WHERE ${opts.awaiting ? sql`f.direction = 'inbound'` : sql`TRUE`}
    ORDER BY f.created_at DESC
    LIMIT ${limit}
  `);
  const rows: Row[] = r.rows ?? [];
  return {
    chats: rows.map((x) => ({
      type: x.kind,
      id: String(x.rid),
      name: x.name,
      phone: x.phone ?? null,
      lastAt: new Date(x.created_at).toISOString(),
      lastDirection: x.direction,
      lastStatus: x.status,
      preview: String(x.body || (x.template_key ? `Template: ${x.template_key}` : "")).replace(/\s+/g, " ").slice(0, 140),
      awaiting: x.direction === "inbound",
    })),
    awaitingCount: Number(rows[0]?.awaiting_total ?? 0),
    total: Number(rows[0]?.total ?? 0),
  };
}
