import { normalizeDiscoveryData } from "../normalize";
import { computeDiscovery } from "../calc";

describe("normalizeDiscoveryData", () => {
  test("anything that is not an object is an empty fact-find", () => {
    expect(normalizeDiscoveryData(null)).toEqual({});
    expect(normalizeDiscoveryData("x")).toEqual({});
    expect(normalizeDiscoveryData([1])).toEqual({});
  });

  test("lists become lists of rows; maps become objects", () => {
    const d = normalizeDiscoveryData({
      income: { 0: { amount: 5 } },
      assets: [null, { currentValue: "100000" }, "junk"],
      expenses: ["rent"],
      identification: { fullName: "A" },
      riskProfile: { horizon: "long", bad: 3 },
    });
    expect(d.income).toEqual([]);
    expect(d.assets).toEqual([{ currentValue: "100000" }]);
    expect(d.expenses).toEqual({});
    expect(d.identification).toEqual({ fullName: "A" });
    expect(d.riskProfile).toEqual({ horizon: "long" });
  });

  test("recorded risk, prefill tags and SIP total are made readable or dropped", () => {
    const d = normalizeDiscoveryData({
      recordedRisk: { category: "moderate", score: "42", provisional: "yes" },
      prefilledFromRecord: ["identification.pan", 7, null],
      existingSipMonthly: "abc",
    });
    expect(d.recordedRisk).toEqual({ category: "moderate", score: 42, date: null, provisional: false, responseId: null });
    expect(d.prefilledFromRecord).toEqual(["identification.pan"]);
    expect(d.existingSipMonthly).toBeUndefined();
    expect(normalizeDiscoveryData({ recordedRisk: { score: 1 } }).recordedRisk).toBeUndefined();
  });

  test("the engine runs on a messy row without throwing", () => {
    const d = normalizeDiscoveryData({ income: "n/a", liabilities: { emi: 5 }, goals: [null], healthInsurance: [{ sumInsured: "500000" }] });
    expect(() => computeDiscovery(d, { today: "2026-12-04" })).not.toThrow();
  });
});
