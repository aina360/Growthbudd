/**
 * Invested / Gain / XIRR when a cost is unknown — the CRM's rule (commit
 * a4ec39a7, src/lib/finance/holdings-totals.ts): partial totals over the
 * schemes with a cost, marked "≈", with how many are covered; a null is never
 * a zero; returns arrive as fractions.
 */
import { computeHoldingsTotals, openHoldings, pctText, valuationCards } from "../valuation-cards";

const h = (o: Partial<{ netUnits: number; investedNet: number | null; investedEstimate: number | null; currentValue: number | null; priced: boolean; hasTxns: boolean }>) => ({
  netUnits: 100, investedNet: null, investedEstimate: null, currentValue: null, priced: true, hasTxns: true, ...o,
});

describe("holdings totals (web computeHoldingsTotals)", () => {
  it("totals only the schemes with a cost, and Gain only those also priced", () => {
    const t = computeHoldingsTotals([
      h({ investedNet: 10000, currentValue: 15000 }),
      h({ investedNet: null, currentValue: 25000 }), // cost unknown
      h({ investedNet: 4000, currentValue: null, priced: false }), // cost, no price
    ]);
    expect(t.invested).toBe(14000);
    expect(t.gain).toBe(5000);
    expect(t.absRet).toBeCloseTo(50);
    expect(t.costRows).toBe(2);
    expect(t.rows).toBe(3);
  });

  it("uses the estimate when the ledger is incomplete, and null when no scheme has a cost", () => {
    expect(computeHoldingsTotals([h({ investedNet: 5, hasTxns: false, investedEstimate: 800, currentValue: 1000 })]).invested).toBe(800);
    const none = computeHoldingsTotals([h({ currentValue: 1000 })]);
    expect(none.invested).toBeNull();
    expect(none.gain).toBeNull();
    expect(none.absRet).toBeNull();
  });

  it("leaves fully redeemed schemes out", () => {
    expect(openHoldings([h({ netUnits: 0, currentValue: 0 }), h({ netUnits: 0.0001, currentValue: 12 }), h({ netUnits: 3 })])).toHaveLength(2);
  });
});

describe("valuation cards", () => {
  it("a complete history shows the exact figures, returns ×100", () => {
    const c = valuationCards({ investedNet: 10000, gain: 5000, absoluteReturn: 0.5, xirr: 0.0862, xirrPartial: null, holdings: [h({ investedNet: 10000, currentValue: 15000 })] });
    expect(c.invested).toEqual({ amount: 10000, approx: false, sub: null });
    expect(c.gain).toEqual({ amount: 5000, approx: false, sub: "50.0%" });
    expect(pctText(c.xirr)).toBe("8.6%");
    expect(c.xirr.sub).toBe("Annualised");
  });

  it("one unknown cost: partial totals with the covered count, and the partial XIRR", () => {
    const c = valuationCards({
      investedNet: null, gain: null, absoluteReturn: null, xirr: null, xirrPartial: 0.0862,
      holdings: [h({ investedNet: 10000, currentValue: 15000 }), h({ investedNet: null, currentValue: 25000 })],
    });
    expect(c.invested).toEqual({ amount: 10000, approx: true, sub: "Covers 1 of 2 schemes whose cost is on record" });
    expect(c.gain).toEqual({ amount: 5000, approx: true, sub: "≈ 50.0% · Covers 1 of 2 schemes whose cost is on record" });
    expect(pctText(c.xirr)).toBe("≈ 8.6%");
    expect(c.xirr.sub).toBe("Annualised · schemes with a complete history");
  });

  it("nothing known: a dash with the reason, never ₹0", () => {
    const c = valuationCards({ investedNet: null, gain: null, xirr: null, holdings: [h({ currentValue: 25000 })] });
    expect(c.invested).toEqual({ amount: null, approx: false, sub: "Cost unknown for these holdings" });
    expect(c.gain).toEqual({ amount: null, approx: false, sub: "Needs a cost and a price for at least one holding" });
    expect(pctText(c.xirr)).toBe("—");
    expect(c.xirr.sub).toBe("Needs the transaction history");
  });

  it("an older server with no valuation reads as unknown", () => {
    const c = valuationCards(undefined);
    expect(c.invested.amount).toBeNull();
    expect(c.gain.amount).toBeNull();
    expect(c.xirr.pct).toBeNull();
  });
});
