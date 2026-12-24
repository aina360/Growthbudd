/**
 * What the client login works out from a client's holdings: the 1-day change,
 * where the money is, the value over the past year, a past date's portfolio,
 * which SIP and goal a fund belongs to, and the tax-saving purchases of a year.
 *
 * Pure. Every function takes the CRM's own valuation, so a figure here is never
 * a second opinion on the client page's. What cannot be known is left out and
 * said so, never drawn as zero: a holding whose purchases are not all on record
 * has no past value, only today's.
 */
import type { HoldingMove, InvestorValuation, SchemeHolding } from "@/lib/finance/valuation";
import { schemeNameKey } from "@/lib/finance/scheme-name-key";
import { monthEndOf } from "@/lib/finance/month-end-dates";
import { xirr } from "@/lib/finance/xirr";
import { addYears } from "@/lib/fund-research/nav";
import { ASSET_CLASSES, classifyScheme, type AssetClass } from "@/lib/metrics/asset-class";
import { PRODUCT_GROUPS, STATUS_IN_FORCE } from "@/lib/insurance/book";

const DUST = 0.0005;
const DAY = 86_400_000;
const daysApart = (a: string, b: string) => Math.abs(Date.parse(b) - Date.parse(a)) / DAY;

/** Still held: units on record, or a value the statement gives without units. */
export const isOpen = (h: SchemeHolding) => h.netUnits > DUST || (h.currentValue ?? 0) > 0;
/** Every purchase and sale is on record and dated, so its past is known. */
const fullHistory = (h: SchemeHolding) =>
  h.historyCoverage === "ledger" && !!h.moves?.length && Math.abs(h.moves.reduce((s, m) => s + m.units, 0) - h.netUnits) < 0.01;

/** What the NAV master holds for an AMFI scheme. */
export type NavFact = { prevNav: number | null; prevNavDate: string | null; category: string | null };
export type NavFacts = Map<string, NavFact>;
const factOf = (h: SchemeHolding, facts: NavFacts) => (h.amfiCode ? facts.get(h.amfiCode) : undefined);

// ------------------------------------------------------------- 1-day change

/** A NAV this much older than the newest is a fund that stopped publishing, not yesterday's. */
const FRESH_DAYS = 7;
/** Below this share of the money, the change of the rest would mislead. */
const ENOUGH = 0.9;

export type DayChange = { amount: number; fraction: number };

/** What the holdings gained between their last two NAVs. Null until most of the money has both. */
export function dayChange(holdings: SchemeHolding[], facts: NavFacts): DayChange | null {
  const priced = holdings.filter((h) => h.netUnits > DUST && (h.currentValue ?? 0) > 0);
  const newest = priced.reduce<string | null>((m, h) => (h.navDate && (!m || h.navDate > m) ? h.navDate : m), null);
  if (!newest) return null;
  let total = 0, now = 0, before = 0;
  for (const h of priced) {
    total += h.currentValue!;
    const f = factOf(h, facts);
    if (!f?.prevNav || !f.prevNavDate || !h.navDate || h.latestNav == null) continue;
    if (f.prevNavDate >= h.navDate || daysApart(f.prevNavDate, h.navDate) > FRESH_DAYS || daysApart(h.navDate, newest) > FRESH_DAYS) continue;
    now += h.netUnits * h.latestNav;
    before += h.netUnits * f.prevNav;
  }
  if (before <= 0 || now < total * ENOUGH) return null;
  return { amount: now - before, fraction: (now - before) / before };
}

// --------------------------------------------------------------- allocation

export type Slice = { label: string; value: number; pct: number };
export type Allocation = { total: number; classes: Array<Slice & { key: AssetClass }>; categories: Slice[] };

/** How a client reads the classes; AMFI files index funds and funds of funds under "Other". */
const CLASS_LABEL: Record<AssetClass, string> = {
  Equity: "Equity", Hybrid: "Hybrid", Debt: "Debt", "Solution oriented": "Retirement and children's",
  Other: "Index, gold and other", "Category not recorded": "Not classified",
};

function classOf(h: SchemeHolding, facts: NavFacts) {
  const known = classifyScheme(factOf(h, facts)?.category);
  if (known.assetClass !== "Category not recorded") return known;
  // No category on record: the name says it for most funds ("… Small Cap Fund").
  const named = classifyScheme(h.schemeName);
  return named.assetClass === "Other" || !h.schemeName ? known : { assetClass: named.assetClass, category: "Not recorded" };
}

export function allocation(holdings: SchemeHolding[], facts: NavFacts): Allocation {
  const cls = new Map<AssetClass, number>(), cat = new Map<string, number>();
  let total = 0;
  for (const h of holdings) {
    const value = isOpen(h) ? h.currentValue ?? 0 : 0;
    if (value <= 0) continue;
    const c = classOf(h, facts);
    total += value;
    cls.set(c.assetClass, (cls.get(c.assetClass) ?? 0) + value);
    cat.set(c.category, (cat.get(c.category) ?? 0) + value);
  }
  const share = (value: number) => (total > 0 ? (value / total) * 100 : 0);
  return {
    total,
    classes: ASSET_CLASSES.filter((k) => cls.has(k)).map((k) => ({ key: k, label: CLASS_LABEL[k], value: cls.get(k)!, pct: share(cls.get(k)!) })),
    categories: [...cat].sort((a, b) => b[1] - a[1]).map(([label, value]) => ({ label, value, pct: share(value) })),
  };
}

// --------------------------------------------------------- value over a year

export type HistoryPoint = { on: string; value: number; invested: number };
export type ValueHistory = {
  points: HistoryPoint[];
  /** Funds whose past is not known, and what they are worth today. */
  leftOut: { funds: number; value: number };
};
/** AMFI scheme → first day of a month → that month's last NAV. */
export type MonthNavs = Map<string, Map<string, number>>;

/**
 * The client's value and net investment at each month's end, then today.
 * `months` are first days, oldest first. Null when there is nothing to compare,
 * or when more than half of today's money has no known past.
 */
export function valueHistory(holdings: SchemeHolding[], navs: MonthNavs, months: string[], today: string): ValueHistory | null {
  const ends = months.map(monthEndOf);
  const points: HistoryPoint[] = [...ends, today].map((on) => ({ on, value: 0, invested: 0 }));
  const leftOut = { funds: 0, value: 0 };
  let total = 0;
  for (const h of holdings) {
    const open = isOpen(h);
    const nowValue = open ? h.currentValue : 0;
    total += nowValue ?? 0;
    const row = fullHistory(h) && nowValue != null ? pastOf(h, navs, months, ends) : null;
    if (!row) {
      if (open || h.moves?.some((m) => m.date > ends[0])) { leftOut.funds++; leftOut.value += nowValue ?? 0; }
      continue;
    }
    row.forEach((r, i) => { points[i].value += r.value; points[i].invested += r.invested; });
    const last = points[points.length - 1];
    last.value += nowValue!;
    last.invested += h.moves!.reduce((s, m) => s + m.amount, 0);
  }
  // The months before the first purchase are not a flat line at zero.
  const first = points.findIndex((p) => p.value > 0 || p.invested !== 0);
  const drawn = first < 0 ? [] : points.slice(first);
  if (drawn.length < 2 || total <= 0 || leftOut.value > total / 2) return null;
  return { points: drawn, leftOut };
}

/** One holding at each month's end, or null when a month it was held has no NAV. */
function pastOf(h: SchemeHolding, navs: MonthNavs, months: string[], ends: string[]): Array<{ value: number; invested: number }> | null {
  const own = h.amfiCode ? navs.get(h.amfiCode) : undefined;
  const out: Array<{ value: number; invested: number }> = [];
  for (const [i, end] of ends.entries()) {
    let units = 0, invested = 0;
    for (const m of h.moves!) if (m.date <= end) { units += m.units; invested += m.amount; }
    if (units <= DUST) { out.push({ value: 0, invested }); continue; }
    const nav = own?.get(months[i]);
    if (!nav) return null;
    out.push({ value: units * nav, invested });
  }
  return out;
}

// -------------------------------------------------- the portfolio on a date

export type PastRow = { scheme: string; folio: string | null; units: number; cost: number; nav: number | null; navDate: string | null; value: number | null };
export type PastPortfolio = { rows: PastRow[]; notIncluded: string[] };

/** Units held and their average cost at the end of a day. */
function heldOn(moves: HoldingMove[], on: string): { units: number; cost: number } {
  let units = 0, cost = 0;
  for (const m of moves) {
    if (m.date > on || m.type === "dividend_payout") continue;
    if (m.amount > 0 || m.units > 0) { units += m.units; cost += m.amount; continue; }
    const sold = Math.min(-m.units, units);
    if (units > 0) cost -= (cost / units) * sold;
    units += m.units;
  }
  return { units: units > DUST ? units : 0, cost: units > DUST ? Math.max(0, cost) : 0 };
}

/** The schemes a client held on a date, and the AMFI codes to price them with. */
export function codesHeldOn(holdings: SchemeHolding[], on: string): string[] {
  return [...new Set(holdings.filter((h) => fullHistory(h) && h.amfiCode && heldOn(h.moves!, on).units > 0).map((h) => h.amfiCode!))];
}

/** `navAt`: the last NAV on or before the date. A holding with an incomplete history is named, not guessed. */
export function portfolioOn(holdings: SchemeHolding[], on: string, navAt: (code: string) => { nav: number; date: string } | null): PastPortfolio {
  const rows: PastRow[] = [], notIncluded: string[] = [];
  for (const h of holdings) {
    if (!fullHistory(h)) {
      if (isOpen(h) || h.moves?.some((m) => m.date <= on)) notIncluded.push(h.schemeName ?? "Scheme");
      continue;
    }
    const { units, cost } = heldOn(h.moves!, on);
    if (!units) continue;
    const p = h.amfiCode ? navAt(h.amfiCode) : null;
    rows.push({ scheme: h.schemeName ?? "Scheme", folio: h.folioNumber, units, cost, nav: p?.nav ?? null, navDate: p?.date ?? null, value: p ? units * p.nav : null });
  }
  return { rows: rows.sort((a, b) => (b.value ?? 0) - (a.value ?? 0)), notIncluded: [...new Set(notIncluded)] };
}

// ---------------------------------------------- the SIP and goals of a fund

type SipLike = { id: string; schemeName: string; folioNumber: string | null; status: string };
type GoalLike = { name: string; funds: Array<{ kind: "folio" | "sip"; id: string }> };
export type FundTags<S> = { sips: S[]; goals: string[] };

/** "0012345/67" and "12345" are one folio: CAMS prints a check digit, KFintech leading zeros. */
const folioKey = (f: string | null) => (f ?? "").replace(/\s+/g, "").split("/")[0].replace(/^0+/, "").toUpperCase();
const nameId = (n: string | null) => { const k = schemeNameKey(n); return k ? `${k.tokens}|${k.direct}` : null; };

/**
 * Each open holding's running SIPs and the goals it is linked to, in the order
 * of `holdings`. A SIP that fits no holding, or more than one, tags none.
 */
export function fundTags<S extends SipLike>(holdings: SchemeHolding[], sips: S[], goals: GoalLike[]): Array<FundTags<S>> {
  const tags: Array<FundTags<S>> = holdings.map(() => ({ sips: [], goals: [] }));
  const add = (i: number, goal: string) => { if (!tags[i].goals.includes(goal)) tags[i].goals.push(goal); };
  const names = holdings.map((h) => nameId(h.schemeName));
  const home = new Map<string, number>();
  for (const s of sips) {
    const key = nameId(s.schemeName);
    if (!key) continue;
    const same = names.flatMap((n, i) => (n === key ? [i] : []));
    const folio = folioKey(s.folioNumber);
    const inFolio = folio ? same.filter((i) => holdings[i].folioNumbers.some((f) => folioKey(f) === folio)) : [];
    const at = inFolio.length === 1 ? inFolio[0] : same.length === 1 ? same[0] : null;
    if (at == null) continue;
    home.set(s.id, at);
    if (s.status === "active") tags[at].sips.push(s);
  }
  for (const g of goals) for (const f of g.funds) {
    if (f.kind === "sip") { const at = home.get(f.id); if (at != null) add(at, g.name); }
    else holdings.forEach((h, i) => { if (h.folioId === f.id) add(i, g.name); });
  }
  return tags;
}

// --------------------------------------------------------------- insurance

const COVERS: Array<{ label: string; groups: string[] }> = [
  { label: "Life cover", groups: ["life", "ulip"] },
  { label: "Health cover", groups: ["health", "ghi"] },
  { label: "Accident cover", groups: ["pa", "gpa"] },
];

/** Cover of the policies in force, by kind. A policy with no sum assured on record adds nothing. */
export function coverTotals(policies: Array<{ policyType: string | null; status: string; sumAssured: number | null }>): Array<{ label: string; amount: number }> {
  const inForce = policies.filter((p) => (STATUS_IN_FORCE as readonly string[]).includes(p.status));
  return COVERS.map((c) => {
    const types = PRODUCT_GROUPS.filter((g) => c.groups.includes(g.key)).flatMap((g) => [...g.types] as string[]);
    return { label: c.label, amount: inForce.filter((p) => types.includes(p.policyType ?? "")).reduce((s, p) => s + (p.sumAssured ?? 0), 0) };
  }).filter((c) => c.amount > 0);
}

// ----------------------------------------------------------- a fund's return

/**
 * A fund's return as a client should read it: a yearly rate once it has been
 * held a year, before that what it has gained so far. Annualising a few weeks
 * turns +3% into +60%.
 */
export function fundReturn(h: SchemeHolding, today: string): { fraction: number; yearly: boolean } | null {
  if (h.startDate && daysApart(h.startDate, today) < 365) {
    return h.gain != null && h.investedNet ? { fraction: h.gain / h.investedNet, yearly: false } : null;
  }
  return h.xirr == null ? null : { fraction: h.xirr, yearly: true };
}

// --------------------------------------------- one person's totals, or a family's

export type Totals = {
  /** Null when no holding has a price. */
  value: number | null;
  /** Purchases less sales and payouts, of the funds whose whole history is on record. */
  invested: number | null;
  gain: number | null;
  /** Gain on everything ever bought. */
  fraction: number | null;
  /** The part of the gain already booked by selling, at average cost. */
  booked: number;
  since: string | null;
  xirr: number | null;
  /** Funds held now, and how many of them the figures after `value` cover. */
  funds: number;
  known: number;
};

/**
 * The headline figures. A fund with no purchases on record has a value and
 * nothing else, so the rest is worked out without it and `known` of `funds`
 * says so. With every history complete these are the CRM's own totals.
 */
export function portfolioTotals(vs: InvestorValuation[]): Totals {
  const all = vs.flatMap((v) => v.holdings);
  const known = all.filter((h) => h.historyCoverage === "ledger" && h.currentValue != null && h.moves?.length);
  const moves = known.flatMap((h) => h.moves!);
  const invested = moves.reduce((s, m) => s + m.amount, 0);
  const bought = moves.reduce((s, m) => s + Math.max(0, m.amount), 0);
  const gain = known.reduce((s, h) => s + h.currentValue!, 0) - invested;
  const flows = known.flatMap((h) => h.cashFlows ?? []).map(([at, amount]) => ({ date: new Date(at), amount }));
  return {
    value: vs.some((v) => v.dataQuality.pricedHoldings > 0) ? vs.reduce((s, v) => s + v.currentValue, 0) : null,
    invested: known.length ? invested : null,
    gain: known.length ? gain : null,
    fraction: bought > 0 ? gain / bought : null,
    booked: known.reduce((s, h) => s + (h.realisedGain ?? 0), 0),
    since: known.reduce<string | null>((m, h) => (h.startDate && (!m || h.startDate < m) ? h.startDate : m), null),
    xirr: flows.length ? xirr(flows) : null,
    funds: all.filter(isOpen).length,
    known: known.filter(isOpen).length,
  };
}

// ------------------------------------------------------- tax-saving (ELSS)

export type ElssPurchase = { date: string; type: string; scheme: string; folio: string | null; units: number; amount: number; freeFrom: string };

export const isElss = (category: string | null | undefined, name: string | null | undefined) =>
  /\belss\b/i.test(category ?? "") || /\belss\b|\btax\s*-?\s*sav(er|ing)/i.test(name ?? "");

/** ELSS bought in a financial year (April `fy` to March), each with the day its 3-year lock-in ends. */
export function elssPurchases(holdings: SchemeHolding[], facts: NavFacts, fy: number): { rows: ElssPurchase[]; total: number; unknown: string[] } {
  const from = `${fy}-04-01`, to = `${fy + 1}-03-31`;
  const rows: ElssPurchase[] = [], unknown = new Set<string>();
  for (const h of holdings) {
    if (!isElss(factOf(h, facts)?.category, h.schemeName)) continue;
    if (h.historyCoverage !== "ledger") unknown.add(h.schemeName ?? "Scheme");
    for (const m of h.moves ?? []) {
      if (m.units <= 0 || m.amount <= 0 || m.type === "opening_balance" || m.date < from || m.date > to) continue;
      rows.push({ date: m.date, type: m.type, scheme: h.schemeName ?? "Scheme", folio: h.folioNumber, units: m.units, amount: m.amount, freeFrom: addYears(m.date, 3) });
    }
  }
  rows.sort((a, b) => a.date.localeCompare(b.date));
  return { rows, total: rows.reduce((s, r) => s + r.amount, 0), unknown: [...unknown] };
}
