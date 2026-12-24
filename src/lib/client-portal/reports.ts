/** The client login's table reports: what each says, from the client's own records. */
import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { formatDate, formatMoneyFull, humanise } from "@/lib/format";
import type { InvestorValuation } from "@/lib/finance/valuation";
import { fyLabel, type DividendEntry } from "@/lib/tax/firm-gains";
import type { ClientSip } from "./data";
import type { PastPortfolio, elssPurchases } from "./portfolio-core";
import type { TableReport } from "./report-pdf";
import { rowsOf, type Num, type When } from "./rows";

const units = (n: number) => n.toLocaleString("en-IN", { minimumFractionDigits: 3, maximumFractionDigits: 3 });
const money = (n: number | null | undefined) => (n == null ? "-" : formatMoneyFull(n));
const sum = (xs: Array<number | null>) => xs.reduce<number>((s, x) => s + (x ?? 0), 0);
const REGISTRAR = "Based on the transactions your registrars (CAMS and KFintech) have sent us. The fund house's own statement is the final record.";

// ------------------------------------------------------------ SIP, STP, SWP

export type Transfer = { kind: "stp" | "swp"; scheme: string; folio: string | null; last: string; amount: number; times: number };

/**
 * Systematic transfers and withdrawals seen in the last 12 months. No register
 * of STPs and SWPs reaches the CRM, only their instalments, so each says when it
 * last ran and never that it is still running.
 */
export async function loadTransfers(tx: Tx, investorId: string): Promise<Transfer[]> {
  const r = await tx.execute(sql`
    SELECT type, scheme_name, folio_number, count(*)::int AS times, max(order_date)::text AS last,
           (array_agg(amount ORDER BY order_date DESC))[1] AS amount
      FROM transactions
     WHERE investor_id = ${investorId}::uuid AND type IN ('stp', 'swp') AND direction = 'outflow'
       AND status IN ('processed', 'successful') AND order_date > (now() AT TIME ZONE 'Asia/Kolkata')::date - 365
     GROUP BY type, scheme_name, folio_number
     ORDER BY type, max(order_date) DESC`);
  return rowsOf<{ type: "stp" | "swp"; scheme_name: string | null; folio_number: string | null; times: number; last: When; amount: Num }>(r).map((x) => ({
    kind: x.type, scheme: x.scheme_name ?? "Scheme", folio: x.folio_number, last: String(x.last).slice(0, 10), amount: Math.abs(Number(x.amount ?? 0)), times: Number(x.times),
  }));
}

export function systematicReport(sips: ClientSip[], transfers: Transfer[]): TableReport {
  const active = sips.filter((s) => s.status === "active");
  const section = (kind: "stp" | "swp", heading: string) => {
    const rows = transfers.filter((t) => t.kind === kind);
    return rows.length ? [{
      heading,
      columns: [{ label: "Scheme", width: 46 }, { label: "Folio", width: 20 }, { label: "Last on", width: 14 }, { label: "Amount", width: 12, right: true }, { label: "Times", width: 8, right: true }],
      rows: rows.map((t) => [t.scheme, t.folio ?? "-", formatDate(t.last), money(t.amount), String(t.times)]),
    }] : [];
  };
  return {
    title: "SIP, STP and SWP",
    sections: [
      {
        heading: "SIPs",
        columns: [{ label: "Scheme", width: 35 }, { label: "Folio", width: 16 }, { label: "Amount", width: 12, right: true }, { label: "How often", width: 12 }, { label: "Next on", width: 15 }, { label: "Status", width: 10 }],
        rows: sips.map((s) => [s.schemeName, s.folioNumber ?? "-", money(s.amount), humanise(s.frequency), s.status === "active" && s.nextOn ? formatDate(s.nextOn) : "-", humanise(s.status)]),
        total: active.length > 1 ? ["Running SIPs, a month", "", money(sum(active.map((s) => s.monthly))), "", "", ""] : undefined,
        empty: "No SIP on record.",
      },
      ...section("stp", "Transfers between funds (STP), last 12 months"),
      ...section("swp", "Regular withdrawals (SWP), last 12 months"),
    ],
    notes: [...(transfers.length ? ["STP and SWP are listed from the instalments that went through. One that has ended may still show here."] : []), REGISTRAR],
  };
}

// ----------------------------------------------------------------- dividends

export function dividendReport(entries: DividendEntry[], fy: number): TableReport {
  const byScheme = new Map<string, { paid: number; reinvested: number }>();
  for (const e of entries) {
    const at = byScheme.get(e.scheme ?? "Scheme") ?? { paid: 0, reinvested: 0 };
    if (e.type === "dividend_payout") at.paid += e.amount; else at.reinvested += e.amount;
    byScheme.set(e.scheme ?? "Scheme", at);
  }
  const all = [...byScheme.values()];
  return {
    title: "Dividends (IDCW)", subtitles: [fyLabel(fy)],
    sections: [
      {
        heading: "By scheme",
        columns: [{ label: "Scheme", width: 55 }, { label: "Paid to you", width: 15, right: true }, { label: "Reinvested", width: 15, right: true }, { label: "Total", width: 15, right: true }],
        rows: [...byScheme].map(([name, d]) => [name, money(d.paid), money(d.reinvested), money(d.paid + d.reinvested)]),
        total: byScheme.size > 1 ? ["Total", money(sum(all.map((d) => d.paid))), money(sum(all.map((d) => d.reinvested))), money(sum(all.map((d) => d.paid + d.reinvested)))] : undefined,
        empty: `No dividend on record in ${fyLabel(fy)}.`,
      },
      ...(entries.length ? [{
        heading: "Every payment",
        columns: [{ label: "Scheme", width: 55 }, { label: "Date", width: 15 }, { label: "How", width: 15 }, { label: "Amount", width: 15, right: true }],
        rows: entries.map((e) => [e.scheme ?? "Scheme", formatDate(e.date), e.type === "dividend_payout" ? "Paid to you" : "Reinvested", money(e.amount)]),
      }] : []),
    ],
    notes: ["Dividends are taxed as your income, whether paid out or reinvested. Tax may have been deducted at source: check Form 26AS or AIS.", REGISTRAR],
  };
}

// ---------------------------------------------------------- tax saving (ELSS)

/** The Income-tax Act, 2025 (from 1 April 2026) moved section 80C to section 123. */
export const taxSavingSection = (fy: number) => (fy >= 2026 ? "section 123 (earlier 80C)" : "section 80C");

const BOUGHT_AS: Record<string, string> = { sip: "SIP", stp: "STP", switch: "Switch in", dividend_reinvest: "Dividend reinvested" };

export function elssReport(e: ReturnType<typeof elssPurchases>, fy: number): TableReport {
  return {
    title: "Tax-saving funds (ELSS)", subtitles: [fyLabel(fy)],
    sections: [{
      heading: `Bought in ${fyLabel(fy)}`,
      columns: [{ label: "Scheme", width: 30 }, { label: "Folio", width: 14 }, { label: "Date", width: 15 }, { label: "Bought as", width: 13 }, { label: "Amount", width: 12, right: true }, { label: "Lock-in ends", width: 16, right: true }],
      rows: e.rows.map((r) => [r.scheme, r.folio ?? "-", formatDate(r.date), BOUGHT_AS[r.type] ?? "Purchase", money(r.amount), formatDate(r.freeFrom)]),
      total: e.rows.length > 1 ? ["Total", "", "", "", money(e.total), ""] : undefined,
      empty: `No ELSS purchase on record in ${fyLabel(fy)}.`,
    }],
    notes: [
      `The deduction under ${taxSavingSection(fy)} is up to Rs 1,50,000 a year across all such investments, and only in the old tax regime.`,
      "Each purchase, and each SIP instalment, is locked for three years from its own date.",
      ...(e.unknown.length ? [`We may not have every purchase of: ${e.unknown.join("; ")}.`] : []),
      REGISTRAR,
    ],
  };
}

// ------------------------------------------------------- portfolio on a date

export function pastReport(p: PastPortfolio, on: string): TableReport {
  const priced = p.rows.filter((r) => r.value != null);
  const all = priced.length === p.rows.length;
  return {
    title: "Portfolio on a past date", subtitles: [`As on ${formatDate(on)}`],
    sections: [{
      columns: [{ label: "Scheme", width: 36 }, { label: "Folio", width: 15 }, { label: "Units", width: 12, right: true }, { label: "NAV", width: 13, right: true }, { label: "Cost", width: 13, right: true }, { label: "Value", width: 13, right: true }],
      rows: p.rows.map((r) => [r.scheme, r.folio ?? "-", units(r.units), r.nav == null ? "-" : r.nav.toFixed(4), money(r.cost), money(r.value)]),
      total: priced.length ? [all ? "Total" : "Total of the funds with a NAV", "", "", "", money(sum(priced.map((r) => r.cost))), money(sum(priced.map((r) => r.value)))] : undefined,
      empty: "No fund with a full history was held on this date.",
    }],
    notes: [
      "Units you held at the end of that day, at the NAV of that day or the last one before it. Cost is the average cost of those units.",
      ...(all ? [] : ["A fund shown without a value has no NAV on record for that date, and is not in the total."]),
      ...(p.notIncluded.length ? [`Not included, because we do not have every purchase and sale: ${p.notIncluded.join("; ")}.`] : []),
      REGISTRAR,
    ],
  };
}

/** The first day this client held anything on record. */
export function firstDay(v: InvestorValuation): string | null {
  return v.holdings.flatMap((h) => h.moves ?? []).reduce<string | null>((m, x) => (!m || x.date < m ? x.date : m), null);
}
