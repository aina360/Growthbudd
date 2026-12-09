/**
 * SIP / STP / SWP reconciliation — load and save (flag `systematicRecon`,
 * Investment Options 2026-12-07). The decisions are in systematic-recon-core.ts.
 *
 * Reads, for the chosen month and the one before it, only for clients the
 * viewer can see (investorScopeSql) and only live clients:
 *  - the registrar's ledger (`transactions`): SIP, STP, SWP, purchase and
 *    SIP-stop rows, every status — reversals and bounces are part of the answer;
 *  - the SIP book (`sips`) for frequency, end date and registrations the ledger
 *    never mentions;
 *  - the SIP rejection register (`sip_rejections`) for bounce reasons;
 *  - the holdings on each folio (`folios.schemes`, from the last holdings file)
 *    for an STP's source balance and an SWP's remaining value;
 *  - the team's notes (`systematic_recon_notes`).
 * And how far each registrar's ledger reaches, so a missing file reads as that.
 */
import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import type { SessionUser } from "@/lib/auth/session";
import { investorScopeSql } from "@/lib/investors/access";
import { schemeMatches } from "@/lib/proposals/execution";
import { monthBounds } from "./systematic-sheet";
import {
  reconcile, reconKey, sortRows, actionLabel, REASON_LABEL,
  type ReconBounce, type ReconKind, type ReconPlan, type ReconRow, type ReconTxn,
} from "./systematic-recon-core";

export const SYSTEMATIC_RECON_FLAG = "systematicRecon";

export type ReconNote = { action: string | null; remark: string | null; taskId: string | null; updatedBy: string | null; updatedAt: string | null };

export type ReconViewRow = ReconRow & {
  clientName: string;
  rmId: string | null;
  rmName: string | null;
  /** STP: the source scheme's value; SWP: the scheme's value — from the last holdings file. */
  balance: number | null;
  note: ReconNote | null;
};

export type FeedReach = { feed: string; last: string | null; prevRows: number; curRows: number };

export type ReconResult = {
  month: string;
  prevMonth: string;
  rows: ReconViewRow[];
  feeds: FeedReach[];
};

/** "2026-11" → "2026-10". */
export function previousMonth(ym: string): string {
  const y = Number(ym.slice(0, 4));
  const m = Number(ym.slice(5, 7));
  const d = new Date(Date.UTC(y, m - 2, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

const TYPE_OF: Record<string, ReconTxn["type"] | undefined> = {
  sip: "sip", stp: "stp", swp: "swp", lumpsum: "purchase", purchase: "purchase", additional_purchase: "purchase",
  sip_stop: "stop", sip_pause: "stop",
};

function roleOf(status: string, reasonCode: string | null, type: ReconTxn["type"]): ReconTxn["role"] | null {
  if (type === "stop") return "stop";
  if (status === "processed" || status === "successful") return "instalment";
  if (status === "cancelled") return reasonCode === "REVERSED" ? "instalment" : reasonCode === "REVERSAL" ? "reversal" : null;
  if (status === "rejected" || status === "failed") return "bounce";
  if (status === "pending" || status === "submitted") return "pending";
  return null;
}

export async function loadSystematicRecon(tx: Tx, session: SessionUser, ym: string, kinds: ReconKind[]): Promise<ReconResult | null> {
  const cur = monthBounds(ym);
  if (!cur) return null;
  const pm = previousMonth(ym);
  const prev = monthBounds(pm)!;
  const scope = await investorScopeSql(tx, session, "i");
  const live = sql`i.deleted_at IS NULL AND i.merged_into_id IS NULL AND COALESCE(i.status, '') NOT IN ('closed', 'exited')`;
  const visible = sql`${live}${scope ? sql` AND ${scope}` : sql``}`;

  // 1. The ledger, both months.
  const txRows = (await tx.execute(sql`
    SELECT t.investor_id, t.folio_number, t.scheme_name, t.type, t.direction,
           to_char(t.order_date, 'YYYY-MM-DD') AS d, abs(COALESCE(t.amount, 0))::float8 AS amount,
           t.status, t.reason_code, t.reason_description, t.source_feed
      FROM transactions t
      JOIN investors i ON i.id = t.investor_id
     WHERE t.tenant_id = ${session.tenantId}::uuid
       AND t.order_date BETWEEN ${prev.from}::date AND ${cur.to}::date
       AND t.type IN ('sip', 'stp', 'swp', 'lumpsum', 'purchase', 'additional_purchase', 'sip_stop', 'sip_pause')
       AND ${visible}
  `)).rows as Array<{
    investor_id: string; folio_number: string | null; scheme_name: string | null; type: string; direction: string | null;
    d: string; amount: number; status: string; reason_code: string | null; reason_description: string | null; source_feed: string | null;
  }>;
  const txns: ReconTxn[] = [];
  for (const r of txRows) {
    const type = TYPE_OF[r.type];
    if (!type) continue;
    const role = roleOf(r.status, r.reason_code, type);
    if (!role) continue;
    // A reversal of a purchase / SIP is that purchase's own leg, whatever the
    // import put in direction.
    const direction: "in" | "out" = role === "reversal" && (type === "sip" || type === "purchase")
      ? "in"
      : r.direction === "outflow" ? "out" : "in";
    txns.push({
      investorId: r.investor_id, folio: r.folio_number, scheme: r.scheme_name ?? "", type, direction,
      date: r.d, month: r.d >= cur.from ? "cur" : "prev", amount: Number(r.amount) || 0, role,
      reason: r.reason_description, feed: r.source_feed,
    });
  }

  // 2. The SIP book for these clients.
  const planRows = (await tx.execute(sql`
    SELECT s.investor_id, s.folio_number, s.scheme_name, s.amount::float8 AS amount, s.frequency,
           to_char(s.start_date, 'YYYY-MM-DD') AS start_date, to_char(s.end_date, 'YYYY-MM-DD') AS end_date, s.status
      FROM sips s
      JOIN investors i ON i.id = s.investor_id
     WHERE s.tenant_id = ${session.tenantId}::uuid
       AND (s.start_date IS NULL OR s.start_date <= ${cur.to}::date)
       AND (s.end_date IS NULL OR s.end_date >= (${prev.from}::date - 62))
       AND ${visible}
  `)).rows as Array<{ investor_id: string; folio_number: string | null; scheme_name: string | null; amount: number; frequency: string; start_date: string | null; end_date: string | null; status: string }>;
  const plans: ReconPlan[] = planRows.map((p) => ({
    investorId: p.investor_id, folio: p.folio_number, scheme: p.scheme_name ?? "", amount: Number(p.amount) || 0,
    frequency: p.frequency, startDate: p.start_date, endDate: p.end_date, status: p.status,
  }));

  // 3. Bounces from the rejection register.
  const bounceRows = (await tx.execute(sql`
    SELECT r.investor_id, r.folio_number, r.scheme_name, to_char(r.rejection_date, 'YYYY-MM-DD') AS d,
           r.rejection_amount::float8 AS amount, r.rejection_reason
      FROM sip_rejections r
      JOIN investors i ON i.id = r.investor_id
     WHERE r.tenant_id = ${session.tenantId}::uuid
       AND r.rejection_date BETWEEN ${prev.from}::date AND ${cur.to}::date
       AND ${visible}
  `)).rows as Array<{ investor_id: string; folio_number: string | null; scheme_name: string | null; d: string; amount: number; rejection_reason: string | null }>;
  const bounces: ReconBounce[] = bounceRows.map((b) => ({
    investorId: b.investor_id, folio: b.folio_number, scheme: b.scheme_name, month: b.d >= cur.from ? "cur" : "prev",
    amount: Number(b.amount) || 0, reason: b.rejection_reason,
  }));

  // 4. What each client had before the previous month — "new" vs "resumed".
  const ids = [...new Set([...txns.map((t) => t.investorId), ...plans.map((p) => p.investorId)])];
  const seenBefore = new Set<string>();
  if (ids.length) {
    const seen = (await tx.execute(sql`
      SELECT DISTINCT t.investor_id, t.folio_number, t.scheme_name
        FROM transactions t
       WHERE t.tenant_id = ${session.tenantId}::uuid
         AND t.investor_id IN (SELECT jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb)::uuid)
         AND t.order_date < ${prev.from}::date AND t.order_date >= (${prev.from}::date - 400)
         AND t.type IN ('sip', 'stp', 'lumpsum', 'purchase')
         AND t.status IN ('processed', 'successful')
    `)).rows as Array<{ investor_id: string; folio_number: string | null; scheme_name: string | null }>;
    for (const r of seen) {
      for (const k of ["SIP", "STP"] as const) seenBefore.add(reconKey(k, r.investor_id, r.folio_number, r.scheme_name ?? ""));
    }
  }

  // 6. How far each registrar's ledger reaches.
  const reach = (await tx.execute(sql`
    SELECT COALESCE(t.source_feed, 'other') AS feed,
           to_char(max(t.order_date), 'YYYY-MM-DD') AS last,
           count(*) FILTER (WHERE t.order_date BETWEEN ${prev.from}::date AND ${prev.to}::date)::int AS prev_rows,
           count(*) FILTER (WHERE t.order_date BETWEEN ${cur.from}::date AND ${cur.to}::date)::int AS cur_rows
      FROM transactions t
     WHERE t.tenant_id = ${session.tenantId}::uuid
       AND t.source_feed IN ('cams', 'kfintech')
       AND t.order_date <= ${cur.to}::date AND t.order_date >= (${prev.from}::date - 400)
     GROUP BY 1 ORDER BY 1
  `)).rows as Array<{ feed: string; last: string | null; prev_rows: number; cur_rows: number }>;
  const feeds: FeedReach[] = ["cams", "kfintech"].map((f) => {
    const r = reach.find((x) => x.feed === f);
    return { feed: f, last: r?.last ?? null, prevRows: r?.prev_rows ?? 0, curRows: r?.cur_rows ?? 0 };
  });

  // A registrar file is missing for a month when that registrar has (almost) no
  // rows in it against the other month.
  const missingFiles: Record<string, { prev: boolean; cur: boolean }> = {};
  for (const f of feeds) {
    missingFiles[f.feed] = {
      prev: f.prevRows < Math.max(1, f.curRows * 0.2),
      cur: f.curRows < Math.max(1, f.prevRows * 0.2),
    };
  }

  const all = reconcile({ txns, plans, bounces, seenBefore, missingFiles, curFrom: cur.from, curTo: cur.to, prevFrom: prev.from })
    .filter((r) => kinds.includes(r.kind));

  // 5. Names, RMs, holdings and notes for the rows we show.
  const rowIds = [...new Set(all.map((r) => r.investorId))];
  const people = new Map<string, { name: string; rmId: string | null; rmName: string | null }>();
  const holdings = new Map<string, Array<{ folio: string; schemes: Array<{ schemeName?: string; value?: number }> }>>();
  const notes = new Map<string, ReconNote>();
  if (rowIds.length) {
    const idsJson = JSON.stringify(rowIds);
    const ppl = (await tx.execute(sql`
      SELECT i.id, i.name, i.rm_id, u.name AS rm_name
        FROM investors i LEFT JOIN users u ON u.id = i.rm_id
       WHERE i.tenant_id = ${session.tenantId}::uuid
         AND i.id IN (SELECT jsonb_array_elements_text(${idsJson}::jsonb)::uuid)
    `)).rows as Array<{ id: string; name: string; rm_id: string | null; rm_name: string | null }>;
    for (const p of ppl) people.set(p.id, { name: p.name, rmId: p.rm_id, rmName: p.rm_name });

    if (all.some((r) => r.kind !== "SIP")) {
      const fol = (await tx.execute(sql`
        SELECT f.investor_id, f.folio_number, f.schemes
          FROM folios f
         WHERE f.tenant_id = ${session.tenantId}::uuid
           AND f.investor_id IN (SELECT jsonb_array_elements_text(${idsJson}::jsonb)::uuid)
      `)).rows as Array<{ investor_id: string; folio_number: string; schemes: Array<{ schemeName?: string; value?: number }> | null }>;
      for (const f of fol) {
        const list = holdings.get(f.investor_id) ?? [];
        list.push({ folio: f.folio_number, schemes: Array.isArray(f.schemes) ? f.schemes : [] });
        holdings.set(f.investor_id, list);
      }
    }

    const nts = (await tx.execute(sql`
      SELECT n.row_key, n.action, n.remark, n.task_id, u.name AS updated_by, n.updated_at
        FROM systematic_recon_notes n LEFT JOIN users u ON u.id = n.updated_by_id
       WHERE n.tenant_id = ${session.tenantId}::uuid AND n.month = ${cur.from}::date
    `)).rows as Array<{ row_key: string; action: string | null; remark: string | null; task_id: string | null; updated_by: string | null; updated_at: string | null }>;
    for (const n of nts) notes.set(n.row_key, { action: n.action, remark: n.remark, taskId: n.task_id, updatedBy: n.updated_by, updatedAt: n.updated_at });
  }

  const fnorm = (f: string | null) => (f ?? "").replace(/[^0-9a-z]/gi, "").toUpperCase();
  const valueOf = (investorId: string, folio: string | null, scheme: string | null): number | null => {
    if (!scheme) return null;
    const list = holdings.get(investorId);
    if (!list) return null;
    let total = 0, found = false;
    for (const f of list) {
      if (folio && fnorm(f.folio) !== fnorm(folio)) continue;
      for (const s of f.schemes) {
        if (s.schemeName && schemeMatches(s.schemeName, scheme)) { total += Number(s.value) || 0; found = true; }
      }
    }
    return found ? Math.round(total) : null;
  };

  const rows: ReconViewRow[] = sortRows(all.map((r) => {
    const p = people.get(r.investorId);
    return {
      ...r,
      clientName: p?.name ?? "—",
      rmId: p?.rmId ?? null,
      rmName: p?.rmName ?? null,
      balance: r.kind === "STP" ? valueOf(r.investorId, r.folio, r.source) : r.kind === "SWP" ? valueOf(r.investorId, r.folio, r.scheme) : null,
      note: notes.get(r.key) ?? null,
    };
  }));

  return { month: ym, prevMonth: pm, rows, feeds };
}

/** Save the action / remark for a row (an empty pair deletes the note unless it holds a task). */
export async function saveReconNote(
  tx: Tx,
  session: SessionUser,
  input: { month: string; rowKey: string; investorId: string | null; action: string | null; remark: string | null; taskId?: string | null },
): Promise<void> {
  const b = monthBounds(input.month);
  if (!b) throw new Error("month must be YYYY-MM");
  await tx.execute(sql`
    INSERT INTO systematic_recon_notes (tenant_id, month, row_key, investor_id, action, remark, task_id, updated_by_id)
    VALUES (${session.tenantId}::uuid, ${b.from}::date, ${input.rowKey}, ${input.investorId}::uuid,
            ${input.action}, ${input.remark}, ${input.taskId ?? null}::uuid, ${session.userId}::uuid)
    ON CONFLICT (tenant_id, month, row_key) DO UPDATE SET
      action = EXCLUDED.action,
      remark = EXCLUDED.remark,
      task_id = COALESCE(EXCLUDED.task_id, systematic_recon_notes.task_id),
      investor_id = COALESCE(EXCLUDED.investor_id, systematic_recon_notes.investor_id),
      updated_by_id = EXCLUDED.updated_by_id,
      updated_at = now()
  `);
}

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
export const shortMonth = (ym: string) => MONTHS[Number(ym.slice(5, 7)) - 1];

/** The COMPARE sheet layout, one sheet per kind asked for. */
export function reconAoa(res: ReconResult, kind: ReconKind): unknown[][] {
  const p = shortMonth(res.prevMonth), c = shortMonth(res.month);
  const withBal = kind !== "SIP";
  const head = [
    "INVESTOR", "SCHEME", ...(kind === "STP" ? ["FROM SCHEME"] : []), "FOLIO NO", p, c, "DIFFERENCE",
    ...(withBal ? ["BALANCE"] : []), "REASON", "DETAIL", "ACTIONS", "REMARKS", "RM",
  ];
  const rows = res.rows.filter((r) => r.kind === kind);
  const body = rows.map((r) => [
    r.clientName, r.scheme, ...(kind === "STP" ? [r.source ?? ""] : []), r.folio ?? "", r.prev, r.cur, r.diff,
    ...(withBal ? [r.balance ?? ""] : []), REASON_LABEL[r.reason], r.detail,
    actionLabel(r.note?.action), r.note?.remark ?? "", r.rmName ?? "",
  ]);
  const tot = (f: (r: ReconViewRow) => number) => rows.reduce((s, r) => s + f(r), 0);
  const blanks = kind === "STP" ? ["", "", ""] : ["", ""];
  return [head, ...body, ["TOTAL", ...blanks, tot((r) => r.prev), tot((r) => r.cur), tot((r) => r.diff)]];
}
