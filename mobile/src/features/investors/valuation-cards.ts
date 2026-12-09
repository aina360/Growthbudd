/**
 * The client page's Invested / Gain / XIRR figures — the CRM's rule of
 * 2026-11-24 (commit a4ec39a7; src/lib/finance/holdings-totals.ts and the
 * client page's Stat cards).
 *
 * The book-wide Invested, Gain and XIRR are blank as soon as ONE scheme has no
 * cost on record (a holding whose purchases the RTA history never sent). The
 * cards then show partial totals over the schemes that DO have a cost, marked
 * "≈", with how many are covered — never a silent partial sum — and a partial
 * XIRR (valuation.xirrPartial) over the holdings with a complete history. A
 * client whose history is complete sees the exact figures.
 *
 * Returns are FRACTIONS on the valuation (0.124 = 12.4%), as on the web.
 */

export type TotalsHolding = {
  netUnits: number;
  /** Exact remaining cost; null when the ledger is incomplete. */
  investedNet: number | null;
  /** Cost estimated from an incomplete history. */
  investedEstimate?: number | null;
  currentValue: number | null;
  priced: boolean;
  hasTxns?: boolean;
};

export type HoldingsTotals = {
  /** Cost of every scheme that has one (exact, else estimated); null when none has. */
  invested: number | null;
  /** Current value less cost, over the schemes with BOTH a cost and a price; null when none. */
  gain: number | null;
  /** gain ÷ the cost of those same schemes, in %; null when that cost is not positive. */
  absRet: number | null;
  /** Schemes counted in Invested. */
  costRows: number;
  /** Schemes in the total. */
  rows: number;
};

/** A scheme's cost: exact where the ledger is complete, else the estimate, else unknown. */
function costOf(h: TotalsHolding): { value: number; estimated: boolean } | null {
  if (h.hasTxns && h.investedNet != null) return { value: Number(h.investedNet), estimated: false };
  if (h.investedEstimate != null) return { value: Number(h.investedEstimate), estimated: true };
  return null;
}

/** The holdings table's Total row (web computeHoldingsTotals). */
export function computeHoldingsTotals(src: readonly TotalsHolding[]): HoldingsTotals {
  const num = (v: number | null | undefined) => Number(v) || 0;
  let invested = 0, costRows = 0;
  let gain = 0, gainCost = 0, gainRows = 0;
  for (const h of src) {
    const priced = h.priced && h.currentValue != null;
    const c = costOf(h);
    if (!c) continue;
    invested += c.value; costRows++;
    if (priced) { gain += num(h.currentValue) - c.value; gainCost += c.value; gainRows++; }
  }
  return {
    invested: costRows > 0 ? invested : null,
    gain: gainRows > 0 ? gain : null,
    absRet: gainRows > 0 && gainCost > 0 ? (gain / gainCost) * 100 : null,
    costRows,
    rows: src.length,
  };
}

/** The open holdings the client page totals (a fully redeemed scheme is not one). */
export function openHoldings<T extends { netUnits: number; currentValue: number | null }>(holdings: readonly T[] | null | undefined): T[] {
  // A jsonb-shaped surprise (an object, a null row) is no holdings, never a crash.
  return (Array.isArray(holdings) ? holdings : []).filter((h) => h != null && (Number(h.netUnits) > 0.0005 || (Number(h.currentValue) || 0) > 0));
}

export interface ValuationLike {
  investedNet?: number | null;
  gain?: number | null;
  absoluteReturn?: number | null;
  xirr?: number | null;
  xirrPartial?: number | null;
  holdings?: TotalsHolding[] | null;
}

/** One card: the amount (null = unknown), whether it is a partial "≈" figure, and the line under it. */
export interface Card { amount: number | null; approx: boolean; sub: string | null }
export interface PercentCard { pct: number | null; approx: boolean; sub: string }

/** "12.4%" — the web's formatPercent (one decimal). */
export const pct1 = (n: number) => `${n.toFixed(1)}%`;

export function valuationCards(v: ValuationLike | null | undefined): { invested: Card; gain: Card; xirr: PercentCard } {
  const val: ValuationLike = v && typeof v === "object" ? v : {};
  const part = computeHoldingsTotals(openHoldings((val.holdings ?? []) as any));
  const partNote = `Covers ${part.costRows} of ${part.rows} schemes whose cost is on record`;
  const num = (x: number | null | undefined) => (x == null || !Number.isFinite(Number(x)) ? null : Number(x));

  const investedNet = num(val.investedNet);
  const invested: Card = investedNet != null
    ? { amount: investedNet, approx: false, sub: null }
    : part.invested != null
      ? { amount: part.invested, approx: true, sub: partNote }
      : { amount: null, approx: false, sub: "Cost unknown for these holdings" };

  const gainExact = num(val.gain);
  const absoluteReturn = num(val.absoluteReturn);
  const gain: Card = {
    amount: gainExact ?? part.gain,
    approx: gainExact == null && part.gain != null,
    sub: absoluteReturn != null
      ? pct1(absoluteReturn * 100)
      : part.gain != null
        ? `${part.absRet != null ? `≈ ${pct1(part.absRet)} · ` : ""}${partNote}`
        : "Needs a cost and a price for at least one holding",
  };

  const xirrExact = num(val.xirr);
  const xirrPartial = num(val.xirrPartial);
  const xirr: PercentCard = xirrExact != null
    ? { pct: xirrExact * 100, approx: false, sub: "Annualised" }
    : xirrPartial != null
      ? { pct: xirrPartial * 100, approx: true, sub: "Annualised · schemes with a complete history" }
      : { pct: null, approx: false, sub: "Needs the transaction history" };

  return { invested, gain, xirr };
}

/** A percent card's value as text: "12.4%", "≈ 8.6%", or "—". */
export const pctText = (c: PercentCard) => (c.pct == null ? "—" : `${c.approx ? "≈ " : ""}${pct1(c.pct)}`);
