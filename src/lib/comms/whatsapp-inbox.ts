/**
 * The WhatsApp Chats page (/dashboard/whatsapp): one row per client or lead
 * the firm has a WhatsApp conversation with, newest first, from the CRM's own
 * message log — sends from the CRM and the replies Vartify's webhook (and the
 * open chat) record. Access is the Communications rule (`commsScopeSql`), so
 * an RM sees only their own clients' and leads' chats.
 *
 * With Vartify connected its conversation list is merged in: unread counts,
 * the newest message when it was sent outside the CRM (an agent in Vartify's
 * app, a broadcast), and chats the log has no message for yet. Those are
 * matched to a client or lead by the last ten digits of the number; a number
 * nobody in the CRM has is left out.
 */

import { sql } from "drizzle-orm";
import type { SessionUser } from "@/lib/auth/session";
import { chatSubjectScopeSql, commsScopeSql } from "./inbox-scope";
import { phoneKey, type VartifyConversation } from "./vartify-chat-core";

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
  /** Messages nobody has opened yet (Vartify's count; 0 without Vartify). */
  unread: number;
};

type Row = {
  kind: "investor" | "lead"; rid: string; name: string; phone: string | null;
  created_at: string | Date; direction: "inbound" | "outbound"; status: string;
  template_key: string | null; body: string | null;
};

export type WaChatList = { chats: WaChatRow[]; awaitingCount: number; total: number };

/** How far back the list looks. */
const LOOKBACK_DAYS = 180;

export async function listWhatsAppChats(
  tx: any,
  session: SessionUser,
  opts: { q?: string; awaiting?: boolean; limit?: number; vartify?: VartifyConversation[] } = {},
): Promise<WaChatList> {
  const scope = await commsScopeSql(tx, session, "c");
  const q = (opts.q ?? "").trim();
  const digits = q.replace(/\D/g, "");
  const like = `%${q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
  const search = !q
    ? sql`TRUE`
    : digits.length >= 4
      ? sql`regexp_replace(COALESCE(x.phone, ''), '[^0-9]', '', 'g') LIKE ${`%${digits}%`}`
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
      SELECT x.* FROM x WHERE ${search}
    )
    SELECT * FROM f
    ORDER BY f.created_at DESC
    LIMIT 300
  `);
  const rows: Row[] = r.rows ?? [];
  const crm: WaChatRow[] = rows.map((x) => ({
      type: x.kind,
      id: String(x.rid),
      name: x.name,
      phone: x.phone ?? null,
      lastAt: new Date(x.created_at).toISOString(),
      lastDirection: x.direction,
      lastStatus: x.status,
      preview: clip(x.body || (x.template_key ? `Template: ${x.template_key}` : "")),
      awaiting: x.direction === "inbound",
      unread: 0,
    }));

  const merged = opts.vartify?.length ? await mergeVartify(tx, session, crm, opts.vartify, q, digits) : crm;
  merged.sort((a, b) => Date.parse(b.lastAt) - Date.parse(a.lastAt));
  const shown = opts.awaiting ? merged.filter((c) => c.awaiting) : merged;
  return {
    chats: shown.slice(0, limit),
    awaitingCount: merged.filter((c) => c.awaiting).length,
    total: merged.length,
  };
}

const clip = (s: string) => String(s ?? "").replace(/\s+/g, " ").slice(0, 140);

/** Fold Vartify's conversation list into the CRM's rows (see the header). */
async function mergeVartify(
  tx: any, session: SessionUser, crm: WaChatRow[], convs: VartifyConversation[], q: string, digits: string,
): Promise<WaChatRow[]> {
  const keys = [...new Set(convs.map((c) => phoneKey(c.phone)).filter((k) => k.length === 10))];
  if (!keys.length) return crm;
  const arr = sql`ARRAY[${sql.join(keys.map((k) => sql`${k}`), sql`, `)}]::text[]`;
  const tail = (col: string) => sql.raw(`right(regexp_replace(coalesce(${col}, ''), '[^0-9]', '', 'g'), 10)`);
  const [invScope, leadScope] = await Promise.all([
    chatSubjectScopeSql(tx, session, "investor", "vi"),
    chatSubjectScopeSql(tx, session, "lead", "vl"),
  ]);
  const inv = await tx.execute(sql`
    SELECT vi.id, vi.name, COALESCE(NULLIF(vi.whatsapp_phone, ''), vi.phone) AS phone,
      ${tail("vi.whatsapp_phone")} AS k1, ${tail("vi.phone")} AS k2
    FROM investors vi
    WHERE vi.tenant_id = ${session.tenantId}::uuid AND vi.deleted_at IS NULL AND vi.merged_into_id IS NULL
      AND (${tail("vi.whatsapp_phone")} = ANY(${arr}) OR ${tail("vi.phone")} = ANY(${arr}))
      AND ${invScope}
    ORDER BY (vi.status IN ('closed', 'exited')) DESC, vi.updated_at ASC
  `);
  const lds = await tx.execute(sql`
    SELECT vl.id, vl.name, vl.phone, ${tail("vl.phone")} AS k1
    FROM leads vl
    WHERE vl.tenant_id = ${session.tenantId}::uuid AND vl.lost_reason IS DISTINCT FROM '__deleted__'
      AND ${tail("vl.phone")} = ANY(${arr})
      AND ${leadScope}
    ORDER BY vl.updated_at ASC
  `);
  // Later rows win, so the order above leaves the preferred match: a live
  // client over a closed one, the most recently updated, a client over a lead.
  const byKey = new Map<string, { type: "investor" | "lead"; id: string; name: string; phone: string | null }>();
  for (const l of (lds.rows ?? []) as Array<{ id: string; name: string; phone: string | null; k1: string }>) {
    byKey.set(l.k1, { type: "lead", id: l.id, name: l.name, phone: l.phone });
  }
  for (const i of (inv.rows ?? []) as Array<{ id: string; name: string; phone: string | null; k1: string; k2: string }>) {
    for (const k of [i.k2, i.k1]) if (k && keys.includes(k)) byKey.set(k, { type: "investor", id: i.id, name: i.name, phone: i.phone });
  }

  const out = new Map(crm.map((c) => [`${c.type}:${c.id}`, c]));
  for (const conv of convs) {
    const who = byKey.get(phoneKey(conv.phone));
    if (!who) continue;
    const k = `${who.type}:${who.id}`;
    const have = out.get(k);
    const newer = conv.lastAt && (!have || Date.parse(conv.lastAt) > Date.parse(have.lastAt));
    if (!have) {
      if (q && !(digits.length >= 4 ? (who.phone ?? conv.phone).replace(/\D/g, "").includes(digits) : who.name.toLowerCase().includes(q.toLowerCase()))) continue;
      if (!conv.lastAt) continue;
    }
    const base: WaChatRow = have ?? {
      type: who.type, id: who.id, name: who.name, phone: who.phone ?? conv.phone,
      lastAt: conv.lastAt!, lastDirection: "outbound", lastStatus: "", preview: "", awaiting: false, unread: 0,
    };
    const row: WaChatRow = { ...base, unread: Math.max(base.unread, conv.unread) };
    if (newer && conv.lastDirection) {
      row.lastAt = conv.lastAt!;
      row.lastDirection = conv.lastDirection;
      row.lastStatus = conv.lastStatus ?? "";
      row.preview = clip(conv.lastBody) || row.preview;
      row.awaiting = conv.lastDirection === "inbound";
    }
    out.set(k, row);
  }
  return [...out.values()];
}
