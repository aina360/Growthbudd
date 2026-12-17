import { describe, expect, it } from "vitest";
import { allocationAfter, sharePct } from "@/lib/proposals/allocation";
import { equityBucket, lineHoldingNotes } from "@/lib/proposals/holdings-check";
import { goalEffect } from "@/lib/proposals/goal-effect";
import { DEFAULT_PROPOSAL_SETTINGS, ProposalSettingsSchema, capClass, returnCapErrors } from "@/lib/proposals/settings-core";
import { itemAmountText, itemExitAmount, itemKindLabel, totals } from "@/lib/proposals/items";
import { factsText, taxText } from "@/lib/proposals/tax-text";
import { strip } from "@/lib/mf/scheme-performance-core";

const mf = (o: Record<string, unknown>) => ({ kind: "mf", ...o });

describe("return caps", () => {
  it("classifies categories", () => {
    expect(capClass("Equity: Flexi Cap")).toBe("equity");
    expect(capClass("Debt: Liquid")).toBe("debt");
    expect(capClass("Hybrid: Balanced Advantage")).toBe("hybrid");
  });
  it("blocks an expected return above the firm's cap, and only that", () => {
    const errs = returnCapErrors(DEFAULT_PROPOSAL_SETTINGS, [
      mf({ schemeName: "A Flexi Cap", category: "Equity: Flexi Cap", recommendationType: "sip", monthlyAmount: 5000, expectedReturn: 15 }),
      mf({ schemeName: "B Liquid", category: "Debt: Liquid", recommendationType: "lumpsum", lumpsum: 1e5, expectedReturn: 7 }),
    ]);
    expect(errs).toHaveLength(1);
    expect(errs[0]).toMatch(/Line 1/);
    expect(errs[0]).toMatch(/12%/);
  });
  it("is off when the firm switches it off", () => {
    const s = ProposalSettingsSchema.parse({ returnCaps: { enabled: false } });
    expect(returnCapErrors(s, [mf({ category: "Equity: Small Cap", expectedReturn: 25 })])).toEqual([]);
  });
  it("refuses a model portfolio whose weights do not add to 100", () => {
    const bad = ProposalSettingsSchema.safeParse({
      modelPortfolios: [{ id: "m1", name: "Growth", profile: null, lines: [{ schemeName: "X", weightPct: 60 }, { schemeName: "Y", weightPct: 30 }] }],
    });
    expect(bad.success).toBe(false);
  });
});

describe("switch and redeem lines", () => {
  const sw = mf({ recommendationType: "switch", schemeName: "Old Fund", category: "Debt: Short Duration", toSchemeName: "New Fund", toCategory: "Equity: Large Cap", amount: 200000 });
  const red = mf({ recommendationType: "redeem", schemeName: "Gold Fund", category: "Other: Gold FoF", allUnits: true, taxEstimate: { amount: 50000, gain: 8000, ltGain: 8000, stGain: 0, equity: false, shortTermPct: 0, incomplete: false, asOf: "2026-12-17" } });

  it("labels and amounts", () => {
    expect(itemKindLabel(sw)).toMatch(/Switch/);
    expect(itemExitAmount(sw)).toBe(200000);
    expect(itemExitAmount(red)).toBe(50000); // all units → the server's estimate
    expect(itemAmountText(red)).toMatch(/All units/);
  });
  it("are not new money", () => {
    const t = totals([sw, red]);
    expect(t.monthly).toBe(0);
    expect(t.oneTime).toBe(0);
    expect(t.redemptions).toBe(50000);
  });
  it("move the asset mix", () => {
    const v = allocationAfter({ debt: 500000, equity: 500000, gold: 50000 }, [sw, red])!;
    expect(v.after.debt).toBe(300000);
    expect(v.after.equity).toBe(700000);
    expect(v.after.gold).toBe(0);
    expect(v.afterTotal).toBe(1000000);
  });
});

describe("allocation", () => {
  it("adds one-time money and a year of SIPs", () => {
    const v = allocationAfter({ equity: 100000 }, [
      mf({ recommendationType: "sip", category: "Debt: Liquid", monthlyAmount: 5000 }),
      mf({ recommendationType: "lumpsum", category: "Equity: Flexi Cap", lumpsum: 40000 }),
    ])!;
    expect(v.after.debt).toBe(60000);
    expect(v.after.equity).toBe(140000);
    expect(sharePct(v.after.equity, v.afterTotal)).toBe(70);
  });
  it("is null when nothing moves", () => {
    expect(allocationAfter({ equity: 1 }, [mf({ recommendationType: "sip" })])).toBeNull();
  });
});

describe("holding overlap", () => {
  const held = [
    { schemeCode: "100", schemeName: "Alpha Flexi Cap", folioNumber: "1", category: "Equity: Flexi Cap", value: 250000 },
    { schemeCode: "200", schemeName: "Beta Flexi Cap", folioNumber: "2", category: "Equity: Flexi Cap", value: 90000 },
  ];
  it("says when the client already holds the scheme", () => {
    const notes = lineHoldingNotes(0, [mf({ schemeCode: "100", schemeName: "Alpha Flexi Cap", category: "Equity: Flexi Cap", recommendationType: "sip" })], held);
    expect(notes[0].tone).toBe("info");
    expect(notes[0].text).toMatch(/Already holds/);
    expect(notes.some((n) => /Beta Flexi Cap/.test(n.text))).toBe(true);
  });
  it("warns about two lines in one category", () => {
    const items = [
      mf({ schemeCode: "300", schemeName: "Gamma Small Cap", category: "Equity: Small Cap", recommendationType: "sip" }),
      mf({ schemeCode: "400", schemeName: "Delta Small Cap", category: "Equity: Small Cap", recommendationType: "lumpsum" }),
    ];
    expect(lineHoldingNotes(0, items, []).map((n) => n.text).join(" ")).toMatch(/Line 2/);
  });
  it("does not treat a liquid fund as an equity bucket", () => {
    expect(equityBucket("Debt: Liquid")).toBeNull();
  });
});

describe("goal effect", () => {
  const goal = {
    id: "g1", name: "Child's education", targetYear: 2036, targetAmount: 5000000, targetDate: "2036-06-01",
    currentValue: 300000, existingMonthlySip: 5000, expectedReturn: 12, inflationPct: 0, stepUpPct: 0, glidePath: null,
  };
  it("raises the projected share of the target", () => {
    const e = goalEffect(goal, [mf({ recommendationType: "sip", monthlyAmount: 10000, goalId: "g1" })], new Date("2026-12-17"))!;
    expect(e.addedMonthly).toBe(10000);
    expect(e.afterPct).toBeGreaterThan(e.beforePct);
  });
  it("ignores lines for other goals", () => {
    expect(goalEffect(goal, [mf({ recommendationType: "sip", monthlyAmount: 10000, goalId: "g2" })])).toBeNull();
  });
});

describe("texts", () => {
  it("tax estimate", () => {
    const t = taxText({ amount: 200000, gain: 40000, ltGain: 30000, stGain: 10000, equity: true, shortTermPct: 25, incomplete: false, asOf: "2026-12-17" });
    expect(t).toMatch(/long-term/);
    expect(t).toMatch(/equity rates/);
    expect(t).toMatch(/exit load/);
    expect(taxText(null)).toBeNull();
  });
  it("scheme facts", () => {
    expect(factsText({ expenseRatioPct: 1.62, benchmark: "NIFTY 500 TRI", asOf: null })).toBe("Expense ratio 1.62% · Benchmark NIFTY 500 TRI");
    expect(factsText({ expenseRatioPct: null, benchmark: null, asOf: null })).toBeNull();
  });
});

describe("server-filled fields", () => {
  it("are stripped from what the browser sends", () => {
    const it = strip(mf({ schemeName: "X", firmVerdict: "pass", taxEstimate: { amount: 1 }, schemeFacts: {}, performance: {} })) as any;
    expect(it.firmVerdict).toBeUndefined();
    expect(it.taxEstimate).toBeUndefined();
    expect(it.schemeFacts).toBeUndefined();
    expect(it.performance).toBeUndefined();
    expect(it.schemeName).toBe("X");
  });
});

describe("all units with no estimate yet", () => {
  it("leaves the mix at the holding's value", () => {
    const v = allocationAfter(
      { debt: 200000, equity: 180000 },
      [{ kind: "mf", recommendationType: "redeem", schemeCode: "100868", category: "Debt: Liquid", allUnits: true }],
      [{ schemeCode: "100868", folioNumber: "F1", value: 200000 }],
    )!;
    expect(v.after.debt).toBe(0);
    expect(v.afterTotal).toBe(180000);
  });
});

describe("switch within a category", () => {
  it("does not warn about the fund being switched out of", () => {
    const held = [{ schemeCode: "101762", schemeName: "HDFC Flexi Cap", folioNumber: "F", category: "Equity: Flexi Cap", value: 180000 }];
    const notes = lineHoldingNotes(0, [{ kind: "mf", recommendationType: "switch", schemeCode: "101762", toSchemeCode: "122640", toSchemeName: "PPFAS Flexi Cap", toCategory: "Equity: Flexi Cap", amount: 1e5 }], held);
    expect(notes).toEqual([]);
  });
});
