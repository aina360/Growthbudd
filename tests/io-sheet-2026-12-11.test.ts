import { describe, expect, it } from "vitest";
import { groupIntoEntries, parseZohoTransactions } from "@/lib/imports/zoho/io/financial-transactions";
import { computeInvestorValuation, type ValuationSnapshot, type ValuationTransaction } from "@/lib/finance/valuation";
import { fullSchemeName, inferPlanOption, planRank, type NavRow } from "@/lib/schemes/full-name";
import { schemeMatches } from "@/lib/proposals/execution";
import { schemeNameKey } from "@/lib/finance/scheme-name-key";
import { datePresets, groupByClient, parseClientwise, type ClientwiseLine } from "@/lib/business/clientwise";
import { balanceDate } from "@/lib/rta/kfintech";
import { hasSubTask } from "@/lib/tasks/sub-task-files";

const NOW = new Date("2026-12-11T00:00:00Z");
const tx = (o: Partial<ValuationTransaction>): ValuationTransaction => ({
  investor_id: "i1", folio_id: "f1", folio_number: "77716064274", amc_code: "189", amc_name: "Bajaj", scheme_code: "151898",
  scheme_name: "Bajaj Finserv Flexi Cap Fund - Regular Plan - Growth", direction: "inflow", type: "sip", amount: 8000, units: 480,
  order_date: "2026-12-07", latest_nav: 16.5, latest_nav_date: "2026-12-10", statement_asof: "2026-11-26", ...o,
} as ValuationTransaction);
const leg = (scheme: Record<string, unknown>, o: Partial<ValuationSnapshot> = {}): ValuationSnapshot => ({
  investor_id: "i1", folio_id: "f1", folio_number: "77716064274", amc_code: "189", amc_name: "Bajaj", latest_nav: 16.5,
  latest_nav_date: "2026-12-10", statement_asof: "2026-11-26",
  scheme: { schemeCode: "151898", schemeName: "Bajaj Finserv Flexi Cap Fund - Regular Plan - Growth", ...scheme }, ...o,
} as ValuationSnapshot);

describe("AUM between registrar statements (statementRollForward)", () => {
  const bought = [tx({ order_date: "2026-11-30", units: 479.794 }), tx({ order_date: "2026-12-03", type: "lumpsum", amount: 99995, units: 6033.609 }), tx({ units: 479.047 })];

  it("a folio opened after the statement counts what was bought", () => {
    const v = computeInvestorValuation(bought, [leg({})], NOW);
    expect(v.currentValue).toBeCloseTo(6992.45 * 16.5, 1);
    expect(v.holdings[0].historyCoverage).toBe("ledger");
  });
  it("stays closed without dated statements, as for every other firm", () => {
    const undated = (r: any) => ({ ...r, statement_asof: undefined });
    expect(computeInvestorValuation(bought.map(undated), [undated(leg({}))], NOW).currentValue).toBe(0);
  });
  it("a statement balance moves with the SIPs after its date, and opening balances never do", () => {
    const rows = [
      tx({ order_date: "2026-11-20", units: 100 }), // already in the statement
      tx({ order_date: "2026-12-05", type: "opening_balance", units: 1014.941, amount: 0 }),
      tx({ order_date: "2026-12-04", units: 41.87 }),
    ];
    const v = computeInvestorValuation(rows, [leg({ units: 1056.811, snapshotDate: "2026-11-25" })], NOW);
    expect(v.holdings).toHaveLength(1);
    expect(v.holdings[0].netUnits).toBeCloseTo(1098.681, 3);
  });
  it("an old folio the statement leaves out stays sold", () => {
    const old = [tx({ order_date: "2024-01-05", units: 500 })];
    expect(computeInvestorValuation(old, [leg({})], NOW).currentValue).toBe(0);
  });
  it("a redemption after the statement takes units off", () => {
    const v = computeInvestorValuation([tx({ direction: "outflow", type: "redemption", units: 56.811 })], [leg({ units: 1056.811, snapshotDate: "2026-11-25" })], NOW);
    expect(v.holdings[0].netUnits).toBeCloseTo(1000, 3);
  });
  it("a junk transaction date reads as the report's day", () => {
    expect(balanceDate("2030-01-15", "2026-11-27")).toBe("2026-11-27");
    expect(balanceDate("2026-11-25", "2026-11-27")).toBe("2026-11-25");
    expect(balanceDate(null, "2026-11-27")).toBe("2026-11-27");
  });
});

describe("scheme names AMFI leaves incomplete", () => {
  const row = (code: string, isin: string, re: string, nav: number, o: Partial<NavRow> = {}): NavRow =>
    ({ code, name: "HSBC Small Cap Fund", isin, isinReinvest: re, nav, navDate: "2026-12-10", altName: "HSBC Small Cap Fund", ...o });
  const hsbc = [row("151130", "INF917K01QA1", "-", 104.0179), row("151132", "INF917K01PZ0", "INF917K01XP5", 49.3935),
    row("151133", "INF917K01QC7", "-", 92.2947), row("151131", "INF917K01QB9", "INF917K01XQ3", 41.7656)];

  it("tells the four HSBC Small Cap schemes apart", () => {
    const po = inferPlanOption(hsbc);
    expect(hsbc.map((r) => fullSchemeName(r, po.get(r.code)!))).toEqual([
      "HSBC Small Cap Fund - Direct Plan - Growth Option", "HSBC Small Cap Fund - Direct Plan - IDCW Option",
      "HSBC Small Cap Fund - Regular Plan - Growth Option", "HSBC Small Cap Fund - Regular Plan - IDCW Option"]);
    expect([...hsbc].sort((a, b) => planRank(po.get(a.code)!) - planRank(po.get(b.code)!))[0].code).toBe("151133");
  });
  it("uses the catalogue's fuller name", () => {
    const r = [row("1", "INF109K01A", "-", 40, { name: "ICICI Prudential Bluechip Fund", altName: "ICICI Prudential Bluechip Fund - Growth" })];
    expect(fullSchemeName(r[0], inferPlanOption(r).get("1")!)).toBe("ICICI Prudential Bluechip Fund - Growth");
  });
  it("never guesses a plan when there is no pair", () => {
    const three = [hsbc[0], hsbc[2], row("9", "INF917K01QD5", "-", 80)];
    expect([...inferPlanOption(three).values()].map((p) => p.plan)).toEqual([null, null, null]);
    expect(fullSchemeName(three[0], inferPlanOption(three).get("151130")!)).toBe("HSBC Small Cap Fund - Growth Option");
  });
  it("leaves a complete name alone, and Dividend Yield is not IDCW", () => {
    const r = row("2", "INF1", "-", 10, { name: "UTI Dividend Yield Fund - Regular Plan - Growth Option" });
    expect(fullSchemeName(r, inferPlanOption([r]).get("2")!)).toBe(r.name);
  });
  it("a completed name still matches the registrar's, for business and NAV matching", () => {
    const full = "ICICI Prudential Ultra Short term Fund - Regular Plan - Growth Option";
    expect(schemeMatches(full, "ICICI PRUDENTIAL ULTRA SHORT TERM FUND-GROWTH")).toBe(true);
    expect(schemeNameKey(full)).toEqual(schemeNameKey("ICICI Prudential Ultra Short Term Fund - Growth"));
    expect(schemeNameKey("ICICI Prudential Ultra Short term Fund - Direct Plan - IDCW Option")?.direct).toBe(true);
  });
});

describe("client-wise business", () => {
  const line = (o: Partial<ClientwiseLine>): ClientwiseLine => ({ entryId: "e", investorId: "a", client: "Asha", date: "2026-12-01", type: "sip",
    label: null, scheme: "X", fromScheme: null, folio: null, frequency: null, amount: 100, status: "confirmed", rta: "pending", ...o });
  it("adds a client's lines together, largest first", () => {
    const g = groupByClient([line({}), line({ amount: 400 }), line({ investorId: null, client: "Ravi ", amount: 900 }), line({ investorId: null, client: "ravi", amount: 50 })]);
    expect(g.map((c) => [c.name.trim(), c.amount, c.lines.length])).toEqual([["Ravi", 950, 2], ["Asha", 500, 2]]);
  });
  it("ignores unknown filters and swaps a backwards range", () => {
    const f = parseClientwise({ from: "2026-12-10", to: "2026-12-01", txn: "redemption,drop table", rm: "x" }, { from: "", to: "" });
    expect(f).toMatchObject({ from: "2026-12-01", to: "2026-12-10", types: ["redemption"], rmIds: [] });
  });
});

it("a sub-task makes its person part of the task's files", () => {
  const meta = { checklist: [{ id: "1", text: "Quote", done: false, assigneeId: "u2" }] };
  expect(hasSubTask(meta, "u2")).toBe(true);
  expect(hasSubTask(meta, "u3")).toBe(false);
});

describe("Zoho financial transactions in task notes", () => {
  const notes = [
    "Transaction (Zoho) — SIP Stop · PGIM INDIA FLEXI CAP FUND - REGULAR PLAN - GROWTH · ₹6,000 · Monthly · Folio 91021513034 · Trxn date 2026-10-20 [Zoho note 6899105000027606017]",
    "Transaction (Zoho) — SIP · Bandhan Large & Mid Cap Fund - Regular Plan - Growth · ₹6,000 · Monthly from 2026-11-05 · Folio Fresh Folio · Trxn date 2026-10-20 [Zoho note 6899105000027606018]",
    "Transaction (Zoho) — STP · BANDHAN ELSS Tax Saver Fund → Bandhan Large & Mid Cap Fund · ₹9,000 · Monthly from 2026-09-01 ×25 · Trxn date 2026-08-26 [Zoho note 6899105000020269008]",
    "Transaction (Zoho) — Transaction · Executed [Zoho note 6899105000033353007]",
    "Something the team wrote",
  ].join("\n");
  it("reads type, scheme, amount, folio and date, and counts what is incomplete", () => {
    const { rows, incomplete } = parseZohoTransactions(notes);
    expect(incomplete).toBe(1);
    expect(rows.map((r) => [r.type, r.amount, r.frequency, r.folio, r.date])).toEqual([
      ["sip_stop", 6000, "monthly", "91021513034", "2026-10-20"], ["sip", 6000, "monthly", null, "2026-10-20"], ["stp", 9000, "monthly", null, "2026-08-26"]]);
    expect(rows[2]).toMatchObject({ fromScheme: "BANDHAN ELSS Tax Saver Fund", scheme: "Bandhan Large & Mid Cap Fund" });
  });
  it("one entry per client per day", () => {
    const { rows } = parseZohoTransactions(notes);
    expect(groupIntoEntries(rows.map((row) => ({ investorId: "a", taskId: "t", row }))).map((g) => g.length)).toEqual([1, 2]);
  });
});

it("date chips: week from Monday, last month whole, FY from April", () => {
  const p = Object.fromEntries(datePresets("2026-12-11").map((x) => [x.key, [x.from, x.to]]));
  expect(p).toMatchObject({ week: ["2026-12-07", "2026-12-11"], month: ["2026-12-01", "2026-12-11"], last_month: ["2026-11-01", "2026-11-30"], fy: ["2026-04-01", "2026-12-11"] });
  expect(datePresets("2026-01-03").find((x) => x.key === "last_month")).toMatchObject({ from: "2025-12-01", to: "2025-12-31" });
});
