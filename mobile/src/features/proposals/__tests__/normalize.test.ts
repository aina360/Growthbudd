/** Proposals as production stores them: older lines with no kind, nulls in arrays, money as text. */
jest.mock("../../../api/client", () => ({ api: {} }));
import { normalizeLine, normalizeProposal, normalizeProposals, normalizeSnapshot } from "../normalize";
import { lineTitle, lineAmount, riskReady } from "../api";
import { riskGateMessage } from "../shared/risk-gate";

describe("normalizeLine", () => {
  it("a line with no kind is read by the name it carries", () => {
    expect(normalizeLine({ schemeName: "Axis Bluechip", monthlyAmount: 5000 })).toMatchObject({ kind: "mf", schemeName: "Axis Bluechip" });
    expect(normalizeLine({ policyName: "Term" })).toMatchObject({ kind: "insurance" });
    expect(normalizeLine({ name: "Bond", amount: 1 })).toMatchObject({ kind: "other", productName: "Bond" });
  });
  it("null and non-objects are dropped", () => {
    expect(normalizeLine(null)).toBeNull();
    expect(normalizeLine("x")).toBeNull();
  });
  it("a kind-ful line with no name still has one", () => {
    expect(lineTitle(normalizeLine({ kind: "pms" })!)).toBe("Recommendation");
  });
});

describe("normalizeProposal", () => {
  it("products null / with junk → only usable lines; accepted indexes are numbers", () => {
    const p = normalizeProposal({ id: "p", products: [null, { schemeName: "X" }], acceptedItems: ["0", "x", -1] })!;
    expect(p.products).toHaveLength(1);
    expect(p.acceptedItems).toEqual([0]);
    expect(normalizeProposal({ id: "p", products: null })!.products).toEqual([]);
  });
  it("money as text is a number, absent stays null", () => {
    const p = normalizeProposal({ id: "p", totalInvestment: "120000.00", executedAmount: null })!;
    expect(p.totalInvestment).toBe(120000);
    expect(p.executedAmount).toBeNull();
  });
  it("a row with no id is dropped from the list", () => {
    expect(normalizeProposals([{ id: "a" }, { title: "x" }, null]).map((p) => p.id)).toEqual(["a"]);
    expect(normalizeProposals(undefined)).toEqual([]);
  });
  it("lineAmount of an unknown kind is 0, not NaN", () => {
    expect(lineAmount({ kind: "zzz" } as any)).toBe(0);
  });
});

describe("normalizeSnapshot", () => {
  it("no risk block reads as Not completed, and the send gate says so", () => {
    const s = normalizeSnapshot({ subjectId: "i", kind: "investor" })!;
    expect(s.risk).toEqual({ category: null, score: null, signedAt: null, status: "Not completed" });
    expect(s.goals).toEqual([]);
    expect(riskReady(s)).toBe(false);
    expect(riskGateMessage([{ kind: "mf" }], s)).toMatch(/not on record/);
  });
  it("holdings as text become numbers; a half band is no band", () => {
    const s = normalizeSnapshot({ subjectId: "i", holdings: { aum: "100", equityPct: null }, band: { floor: 10 } })!;
    expect(s.holdings).toEqual({ aum: 100, sipBook: 0, equityPct: null, equityValue: 0 });
    expect(s.band).toBeNull();
  });
});
