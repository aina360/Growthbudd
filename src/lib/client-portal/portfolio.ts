/**
 * The market data behind the client login's portfolio figures: what the NAV
 * master holds for a client's schemes, their month-end NAVs, and NAVs on a past
 * date. The arithmetic is in portfolio-core.ts. Callers are inside withTenant
 * and have checked the signed-in client may see the investor; NAVs are public
 * market data with no tenant.
 */
import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { HISTORY_MONTHS, finishedMonths, istToday } from "@/lib/finance/month-end-dates";
import type { InvestorValuation, SchemeHolding } from "@/lib/finance/valuation";
import { loadNavPoints } from "@/lib/mf/scheme-performance";
import { rowsOf, type Num, type When } from "./rows";
import { allocation, codesHeldOn, dayChange, valueHistory, type Allocation, type DayChange, type MonthNavs, type NavFacts, type ValueHistory } from "./portfolio-core";

const codesOf = (holdings: SchemeHolding[]) => [...new Set(holdings.map((h) => h.amfiCode).filter((c): c is string => !!c))];
const isoDay = (v: When) => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));

export async function loadNavFacts(tx: Tx, holdings: SchemeHolding[]): Promise<NavFacts> {
  const codes = codesOf(holdings);
  if (!codes.length) return new Map();
  const r = await tx.execute(sql`
    SELECT scheme_code, prev_nav, prev_nav_date::text AS prev_nav_date, scheme_category
      FROM scheme_nav WHERE scheme_code IN (${sql.join(codes.map((c) => sql`${c}`), sql`, `)})`);
  return new Map(rowsOf<{ scheme_code: string; prev_nav: Num; prev_nav_date: When; scheme_category: string | null }>(r)
    .map((x) => [x.scheme_code, { prevNav: x.prev_nav == null ? null : Number(x.prev_nav), prevNavDate: isoDay(x.prev_nav_date), category: x.scheme_category }]));
}

async function loadMonthNavs(tx: Tx, holdings: SchemeHolding[], months: string[]): Promise<MonthNavs> {
  // Only a holding with dated movements has a past to value.
  const codes = codesOf(holdings.filter((h) => h.moves?.length));
  const out: MonthNavs = new Map();
  if (!codes.length) return out;
  const r = await tx.execute(sql`
    SELECT scheme_code, month::text AS month, nav FROM scheme_nav_monthly
     WHERE month >= ${months[0]}::date AND scheme_code IN (${sql.join(codes.map((c) => sql`${c}`), sql`, `)})`);
  for (const x of rowsOf<{ scheme_code: string; month: string; nav: Num }>(r)) {
    let m = out.get(x.scheme_code);
    if (!m) { m = new Map(); out.set(x.scheme_code, m); }
    m.set(x.month.slice(0, 10), Number(x.nav));
  }
  return out;
}

export type Portfolio = { facts: NavFacts; day: DayChange | null; split: Allocation; history: ValueHistory | null };

/** The 1-day change, the split and the year behind one client's holdings, or a family's together. */
export async function loadPortfolio(tx: Tx, valuations: InvestorValuation[]): Promise<Portfolio> {
  const holdings = valuations.flatMap((v) => v.holdings);
  const today = istToday();
  const months = finishedMonths(today, HISTORY_MONTHS).reverse();
  const facts = await loadNavFacts(tx, holdings);
  const navs = await loadMonthNavs(tx, holdings, months);
  return { facts, day: dayChange(holdings, facts), split: allocation(holdings, facts), history: valueHistory(holdings, navs, months, today) };
}

/** A fund that last published this long before the date asked for has no NAV for it. */
const STALE_DAYS = 10;
const AT_ONCE = 4;

/**
 * NAVs on or just before a date, for the holdings held then. Reads the public
 * NAV history over the network: call it OUTSIDE a transaction.
 */
export async function navsOn(holdings: SchemeHolding[], on: string): Promise<Map<string, { nav: number; date: string }>> {
  const codes = codesHeldOn(holdings, on);
  const asked = Date.parse(on);
  const out = new Map<string, { nav: number; date: string }>();
  for (let i = 0; i < codes.length; i += AT_ONCE) {
    await Promise.all(codes.slice(i, i + AT_ONCE).map(async (code) => {
      const got = await loadNavPoints(code).catch(() => null);
      const hit = got?.points.filter((p) => p.t <= asked).at(-1);
      if (hit && asked - hit.t <= STALE_DAYS * 86_400_000) out.set(code, { nav: hit.nav, date: new Date(hit.t).toISOString().slice(0, 10) });
    }));
  }
  return out;
}
