/**
 * A scheme's past performance (pure part: types, maths, wording — safe in the
 * browser; the NAV download is in scheme-performance.ts) — trailing returns from its NAV history.
 *
 * One definition for everything that shows how a scheme has done: the
 * proposal (builder, proposal page, the client's link and the PDF) and the
 * Review of Investments calculator's returns API.
 *
 * NAVs come from mfapi.in, which republishes AMFI's daily NAVs by AMFI scheme
 * code — the code the Scheme Master and scheme_nav use. Point-to-point:
 * periods under a year are absolute, a year and over compounded annual (CAGR).
 *
 * Two cases never get a figure (the SEBI advertising-code reading a
 * distributor should follow):
 *   - a scheme with under a year of NAVs ("young");
 *   - an IDCW option, whose NAV falls by every payout, so NAV-to-NAV
 *     understates what an investor earned.
 */

import { xirr, type CashFlow } from "@/lib/finance/xirr";

const DAY = 86_400_000;

export type NavPoint = { t: number; nav: number };

export type TrailingReturns = {
  m1: number | null; m3: number | null; m6: number | null;
  y1: number | null; y3: number | null; y5: number | null; y10: number | null;
  si: number | null;
};

/** What a proposal line keeps: frozen with the proposal, so a sent proposal
 *  always shows the figures the client saw. */
export type SchemePerformance = {
  schemeCode: string;
  /** Date of the latest NAV the returns run to (ISO). */
  asOf: string;
  nav: number;
  /** % a year (CAGR); null when the scheme is younger than the period. */
  y1: number | null;
  y3: number | null;
  y5: number | null;
  y10: number | null;
  /** What a monthly SIP of ₹1 would have done over the last 3 / 5 years
   *  (scale by the line's monthly amount) — a SIP is judged by its XIRR,
   *  not by point-to-point returns. Absent when the scheme is younger. */
  sip3y?: SipResult | null;
  sip5y?: SipResult | null;
  /** Set when no figure may be shown. */
  withheld?: "young" | "idcw";
  /** First NAV on record — the launch date when the history starts after mfapi's 2006 start. */
  firstNav?: string;
};

/** NAV on the day, or the last one before it (a holiday has no NAV). */
function navOnOrBefore(points: NavPoint[], target: number): number | null {
  let lo = 0, hi = points.length - 1, best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid].t <= target) { best = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return best >= 0 ? points[best].nav : null;
}

/** Trailing returns, % (absolute under a year, CAGR from a year). `points` ascending. */
export function trailingReturns(points: NavPoint[]): TrailingReturns {
  const empty: TrailingReturns = { m1: null, m3: null, m6: null, y1: null, y3: null, y5: null, y10: null, si: null };
  if (points.length < 2) return empty;
  const latest = points[points.length - 1];
  const first = points[0];
  const over = (days: number): number | null => {
    // A period that starts before the first NAV has no starting value — never
    // stretch the scheme's shorter history over it.
    if (latest.t - days * DAY < first.t - 4 * DAY) return null;
    const past = navOnOrBefore(points, latest.t - days * DAY);
    if (past == null || past <= 0) return null;
    const growth = latest.nav / past;
    const years = days / 365;
    return (years >= 1 ? Math.pow(growth, 1 / years) - 1 : growth - 1) * 100;
  };
  const siYears = (latest.t - first.t) / (365 * DAY);
  return {
    m1: over(30), m3: over(91), m6: over(182),
    y1: over(365), y3: over(1095), y5: over(1826), y10: over(3652),
    si: first.nav > 0 && siYears >= 1 ? (Math.pow(latest.nav / first.nav, 1 / siYears) - 1) * 100 : null,
  };
}

export type SipResult = {
  /** Instalments paid (₹1 each). */
  months: number;
  /** Value today of those instalments. */
  valuePerRupee: number;
  /** % a year, money-weighted. */
  xirr: number | null;
};

/** NAV on the day, or the first one after it (an instalment on a holiday is
 *  bought at the next NAV). */
function navOnOrAfter(points: NavPoint[], target: number): NavPoint | null {
  let lo = 0, hi = points.length - 1, best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid].t >= target) { best = mid; hi = mid - 1; } else lo = mid + 1;
  }
  return best >= 0 ? points[best] : null;
}

/** A ₹1 monthly SIP over the last `years`, valued at the latest NAV. */
export function sipReturn(points: NavPoint[], years: number): SipResult | null {
  if (points.length < 2) return null;
  const latest = points[points.length - 1];
  const end = new Date(latest.t);
  const months = years * 12;
  // First instalment `months` months before the latest NAV, then monthly.
  const startMs = Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - months, end.getUTCDate());
  if (startMs < points[0].t - 4 * DAY) return null; // the scheme is younger
  const flows: CashFlow[] = [];
  let units = 0;
  for (let k = 0; k < months; k++) {
    const due = Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - months + k, end.getUTCDate());
    const p = navOnOrAfter(points, due);
    if (!p || p.t > latest.t) break;
    units += 1 / p.nav;
    flows.push({ date: new Date(p.t), amount: -1 });
  }
  if (flows.length < months - 1) return null;
  const value = units * latest.nav;
  flows.push({ date: new Date(latest.t), amount: value });
  const r = xirr(flows);
  return {
    months: flows.length - 1,
    valuePerRupee: Math.round(value * 10000) / 10000,
    xirr: r == null || !Number.isFinite(r) ? null : Math.round(r * 10000) / 100,
  };
}

export const IDCW = /\b(idcw|dividend|payout|bonus)\b/i;

/** The proposal's snapshot from a scheme's NAVs (ascending). Pure — tested. */
export function performanceFrom(schemeCode: string, schemeName: string | null | undefined, points: NavPoint[]): SchemePerformance | null {
  if (points.length < 2) return null;
  const latest = points[points.length - 1];
  const r = trailingReturns(points);
  const round = (v: number | null) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 100) / 100);
  const base = {
    schemeCode,
    asOf: new Date(latest.t).toISOString().slice(0, 10),
    nav: latest.nav,
    firstNav: new Date(points[0].t).toISOString().slice(0, 10),
  };
  const withheld = IDCW.test(schemeName ?? "") ? "idcw" : r.y1 == null ? "young" : undefined;
  if (withheld) return { ...base, y1: null, y3: null, y5: null, y10: null, withheld };
  return { ...base, y1: round(r.y1), y3: round(r.y3), y5: round(r.y5), y10: round(r.y10), sip3y: sipReturn(points, 3), sip5y: sipReturn(points, 5) };
}

/** A cached figure re-judged for this line's own name (IDCW is a name test). */
export function reName(p: SchemePerformance | null, schemeName?: string | null): SchemePerformance | null {
  if (!p || !schemeName || p.withheld === "young") return p;
  if (IDCW.test(schemeName) && p.withheld !== "idcw") return { ...p, y1: null, y3: null, y5: null, y10: null, sip3y: null, sip5y: null, withheld: "idcw" };
  return p;
}

const pct = (v: number | null) => (v == null ? "—" : `${v > 0 ? "" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)}%`);

/** "1Y 12.4% · 3Y 15.0% · 5Y 17.8%" — the periods with a figure; null when none. */
export function performanceText(p: SchemePerformance | null | undefined): string | null {
  if (!p) return null;
  if (p.withheld === "idcw") return "Not shown for an IDCW option";
  if (p.withheld === "young") return "Under a year old, so no returns are shown yet";
  const parts = (
    [["1Y", p.y1], ["3Y", p.y3], ["5Y", p.y5], ["10Y", p.y10]] as const
  ).filter(([, v]) => v != null).map(([k, v]) => `${k} ${pct(v)}`);
  return parts.length ? parts.join(" · ") : null;
}

export const formatReturnPct = pct;

const lakh = (v: number) =>
  v >= 1e7 ? `₹${(v / 1e7).toFixed(2)} Cr` : v >= 1e5 ? `₹${(v / 1e5).toFixed(2)} L` : `₹${Math.round(v).toLocaleString("en-IN")}`;

/** "₹15,000 a month for the last 5 years: ₹9.00 L in, ₹12.41 L today (XIRR 13.8%)"
 *  — the longest SIP period the scheme has, for this line's monthly amount
 *  (₹10,000 when the line has none). `rupee` swaps the ₹ sign (PDF fonts). */
export function sipText(p: SchemePerformance | null | undefined, monthly?: number | null, rupee = "₹"): string | null {
  if (!p || p.withheld) return null;
  const s = p.sip5y ?? p.sip3y;
  if (!s || s.xirr == null) return null;
  const years = p.sip5y ? 5 : 3;
  const m = monthly && monthly > 0 ? monthly : 10000;
  const t = `${lakh(m)} a month for the last ${years} years: ${lakh(m * s.months)} in, ${lakh(m * s.valuePerRupee)} today (XIRR ${pct(s.xirr)})`;
  return rupee === "₹" ? t : t.split("₹").join(rupee);
}

/** Never trust a figure the browser sent — performance is the server's. */
/** Line fields only the server may write — whatever the browser sends for
 *  them is dropped before the server fills them in. */
export const SERVER_FIELDS = ["performance", "toPerformance", "firmVerdict", "toFirmVerdict", "schemeFacts", "taxEstimate"] as const;

export function strip<T extends Record<string, any>>(it: T): T {
  if (!it || typeof it !== "object" || !SERVER_FIELDS.some((f) => f in it)) return it;
  const rest: Record<string, unknown> = { ...it };
  for (const f of SERVER_FIELDS) delete rest[f];
  return rest as T;
}

/** The line's own scheme is being left (or its SIP stopped): its past returns are not a recommendation. */
const NOT_BOUGHT = new Set(["switch", "redeem", "redeem_repurchase", "sip_stop", "sip_change"]);
/** The second scheme is where the money goes. */
const BOUGHT_INTO = new Set(["stp", "switch", "redeem_repurchase"]);

/** True when any MF line's figure is missing or older than `days`. */
export function performanceStale(products: Array<Record<string, any>>, days = 7, now = Date.now()): boolean {
  return products.some((it) => {
    if (it?.kind !== "mf" || !it.schemeCode) return false;
    if (NOT_BOUGHT.has(it.recommendationType)) return false;
    const p = it.performance as SchemePerformance | undefined;
    if (!p || p.schemeCode !== String(it.schemeCode)) return true;
    return now - new Date(p.asOf).getTime() > days * DAY;
  });
}

/** MF lines still without a figure take the stored one for the same scheme —
 *  so a save made while the NAV source is down never loses what was there.
 *  `previous` must be what the DATABASE holds, never what the browser sent. */
export function fillMissingPerformance<T extends Record<string, any>>(products: T[], previous: unknown): T[] {
  const byCode = new Map<string, SchemePerformance>();
  for (const it of Array.isArray(previous) ? previous : []) {
    if (it?.kind !== "mf") continue;
    if (it.performance?.schemeCode) byCode.set(it.performance.schemeCode, it.performance);
    if (it.toPerformance?.schemeCode) byCode.set(it.toPerformance.schemeCode, it.toPerformance);
  }
  if (!byCode.size) return products;
  return products.map((it) => {
    if (it?.kind !== "mf") return it;
    const out: Record<string, any> = { ...it };
    const leaving = NOT_BOUGHT.has(it.recommendationType);
    if (!out.performance && !leaving && it.schemeCode && byCode.has(String(it.schemeCode))) {
      out.performance = reName(byCode.get(String(it.schemeCode))!, it.schemeName);
    }
    if (!out.toPerformance && BOUGHT_INTO.has(it.recommendationType) && it.toSchemeCode && byCode.has(String(it.toSchemeCode))) {
      out.toPerformance = reName(byCode.get(String(it.toSchemeCode))!, it.toSchemeName);
    }
    return out as T;
  });
}
