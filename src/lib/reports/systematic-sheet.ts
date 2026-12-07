/**
 * The monthly SIP / STP / SWP sheet (Investment Options, 2026-12-07: "Monthly
 * SIP, STP, SWP sheet not generated"). Firm flag `systematicSheet`.
 *
 * One row per systematic plan running in the month:
 *  - SIPs from the SIP book (`sips`): active or paused, started by the month's
 *    end and not ended before it began;
 *  - STPs and SWPs, which the registrar's registration feed does not give the
 *    CRM (lib/rta/process.ts drops them), from counted Business entries
 *    (confirmed / emailed) booked by the month's end.
 * Only clients the viewer can see, live ones only.
 */
import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import type { SessionUser } from "@/lib/auth/session";
import { investorScopeSql } from "@/lib/investors/access";

export const SYSTEMATIC_SHEET_FLAG = "systematicSheet";

export type SystematicRow = {
  kind: "SIP" | "STP" | "SWP";
  investorId: string | null;
  clientName: string;
  rmName: string | null;
  schemeName: string;
  fromSchemeName: string | null;
  folio: string | null;
  amount: number;
  day: string | null;
  frequency: string | null;
  startDate: string | null;
  endDate: string | null;
  status: string;
};

/** "2026-12" → first and last day. */
export function monthBounds(ym: string): { from: string; to: string } | null {
  const m = /^(\d{4})-(\d{2})$/.exec(ym);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  if (mo < 1 || mo > 12) return null;
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return { from: `${m[1]}-${m[2]}-01`, to: `${m[1]}-${m[2]}-${String(last).padStart(2, "0")}` };
}

export async function loadSystematicSheet(tx: Tx, session: SessionUser, ym: string, kinds: Array<"SIP" | "STP" | "SWP">): Promise<SystematicRow[]> {
  const b = monthBounds(ym);
  if (!b) return [];
  const scope = await investorScopeSql(tx, session, "i");
  const live = sql`i.deleted_at IS NULL AND i.merged_into_id IS NULL AND COALESCE(i.status, '') NOT IN ('closed', 'exited')`;
  const out: SystematicRow[] = [];

  if (kinds.includes("SIP")) {
    const r = await tx.execute(sql`
      SELECT s.investor_id, i.name AS client_name, u.name AS rm_name, s.scheme_name, s.folio_number AS folio,
             s.amount, s.sip_date AS day, s.frequency, s.start_date, s.end_date, s.status
        FROM sips s
        JOIN investors i ON i.id = s.investor_id
        LEFT JOIN users u ON u.id = i.rm_id
       WHERE s.status IN ('active', 'paused')
         AND (s.start_date IS NULL OR s.start_date <= ${b.to}::date)
         AND (s.end_date IS NULL OR s.end_date >= ${b.from}::date)
         AND ${live} AND ${scope}
       ORDER BY i.name, s.scheme_name
       LIMIT 20000`);
    for (const x of r.rows as any[]) {
      out.push({
        kind: "SIP", investorId: x.investor_id, clientName: x.client_name, rmName: x.rm_name ?? null,
        schemeName: x.scheme_name ?? "", fromSchemeName: null, folio: x.folio ?? null, amount: Number(x.amount) || 0,
        day: x.day ?? null, frequency: x.frequency ?? null,
        startDate: x.start_date ? String(x.start_date).slice(0, 10) : null, endDate: x.end_date ? String(x.end_date).slice(0, 10) : null,
        status: x.status,
      });
    }
  }

  const lineKinds = kinds.filter((k) => k !== "SIP").map((k) => k.toLowerCase());
  if (lineKinds.length) {
    const r = await tx.execute(sql`
      SELECT upper(l.txn_type) AS kind, e.investor_id, COALESCE(i.name, e.client_name) AS client_name, u.name AS rm_name,
             l.scheme_name, l.from_scheme_name, COALESCE(NULLIF(l.folio_no, ''), e.folio_no) AS folio,
             l.amount, l.sip_date AS day, l.frequency, e.business_date AS start_date
        FROM business_entry_lines l
        JOIN business_entries e ON e.id = l.entry_id
        JOIN investors i ON i.id = e.investor_id
        LEFT JOIN users u ON u.id = COALESCE(e.rm_id, i.rm_id)
       WHERE l.txn_type IN (${sql.join(lineKinds.map((k) => sql`${k}`), sql`, `)})
         AND e.status IN ('confirmed', 'emailed')
         AND e.business_date <= ${b.to}::date
         AND COALESCE(l.frequency, 'monthly') <> 'one_time'
         AND l.rta_status IS DISTINCT FROM 'rejected'
         AND ${live} AND ${scope}
       ORDER BY 3, l.scheme_name
       LIMIT 20000`);
    for (const x of r.rows as any[]) {
      out.push({
        kind: x.kind, investorId: x.investor_id, clientName: x.client_name, rmName: x.rm_name ?? null,
        schemeName: x.scheme_name ?? "", fromSchemeName: x.from_scheme_name ?? null, folio: x.folio ?? null, amount: Number(x.amount) || 0,
        day: x.day ?? null, frequency: x.frequency ?? null,
        startDate: x.start_date ? String(x.start_date).slice(0, 10) : null, endDate: null, status: "booked",
      });
    }
  }
  return out;
}

export const SHEET_HEADER = ["Type", "Client", "RM", "Scheme", "From scheme", "Folio", "Amount", "Day", "Frequency", "Start / booked", "End", "Status"];

export function sheetAoa(rows: SystematicRow[]): (string | number)[][] {
  return [
    SHEET_HEADER,
    ...rows.map((r) => [r.kind, r.clientName, r.rmName ?? "", r.schemeName, r.fromSchemeName ?? "", r.folio ?? "", r.amount, r.day ?? "", r.frequency ?? "", r.startDate ?? "", r.endDate ?? "", r.status]),
  ];
}
