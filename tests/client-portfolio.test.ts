import { describe, expect, it } from "vitest";
import type { HoldingMove, SchemeHolding, ValuationTransaction } from "@/lib/finance/valuation";
import { computeInvestorValuation } from "@/lib/finance/valuation";
import {
  allocation, codesHeldOn, coverTotals, dayChange, elssPurchases, fundReturn, fundTags, isElss, portfolioOn, portfolioTotals, valueHistory,
  type MonthNavs, type NavFacts,
} from "@/lib/client-portal/portfolio-core";
import { finishedMonths, istToday, monthEndOf } from "@/lib/finance/month-end-dates";
import { lastNavOfMonth } from "@/lib/finance/nav-month-ends";
import { dividendReport, elssReport, pastReport, systematicReport, taxSavingSection } from "@/lib/client-portal/reports";
import { renderTableReportPdf } from "@/lib/client-portal/report-pdf";

const mv = (date: string, units: number, amount: number, type = "purchase"): HoldingMove => ({ date, units, amount, type });

function holding(x: Partial<SchemeHolding> = {}): SchemeHolding {
  return {
    schemeCode: "100", schemeName: "Alpha Large Cap Fund - Growth", amcName: "Alpha", folioNumber: "123", folioNumbers: ["123"], folioId: "f1",
    netUnits: 10, investedNet: 1000, investedEstimate: null, latestNav: 120, navDate: "2026-12-23", currentValue: 1200, gain: 200, xirr: 0.12,
    cashFlows: null, kind: "lumpsum", priced: true, startDate: "2024-01-10", avgDays: null, realisedGain: 0, dividend: 0, hasTxns: true,
    historyCoverage: "ledger", snapshotDate: null, amfiCode: "100", moves: [mv("2024-01-10", 10, 1000)], ...x,
  };
}
const facts = (x: Record<string, { prevNav?: number; prevNavDate?: string; category?: string }>): NavFacts =>
  new Map(Object.entries(x).map(([k, v]) => [k, { prevNav: v.prevNav ?? null, prevNavDate: v.prevNavDate ?? null, category: v.category ?? null }]));

describe("months", () => {
  it("counts back finished months, across a new year", () => {
    expect(finishedMonths("2026-02-14", 3)).toEqual(["2026-01-01", "2025-12-01", "2025-11-01"]);
    expect(monthEndOf("2028-02-01")).toBe("2028-02-29");
    expect(monthEndOf("2026-12-01")).toBe("2026-12-31");
  });
  it("reads today in India", () => expect(istToday(new Date("2026-12-23T19:00:00Z"))).toBe("2026-12-24"));
  it("keeps each scheme's last NAV of the month, whatever order the file is in", () => {
    const r = lastNavOfMonth([
      { schemeCode: "1", nav: 11, navDate: "2026-10-30" }, { schemeCode: "1", nav: 10, navDate: "2026-10-28" },
      { schemeCode: "2", nav: 5, navDate: "2026-10-31" }, { schemeCode: "2", nav: 6, navDate: "2026-11-02" },
    ], "2026-10-01");
    expect(r.get("1")).toEqual({ nav: 11, navDate: "2026-10-30" });
    expect(r.get("2")).toEqual({ nav: 5, navDate: "2026-10-31" });
  });
});

describe("1-day change", () => {
  it("is units times the NAV's move", () => {
    const d = dayChange([holding()], facts({ "100": { prevNav: 119, prevNavDate: "2026-12-22" } }));
    expect(d?.amount).toBeCloseTo(10);
    expect(d?.fraction).toBeCloseTo(10 / 1190);
  });
  it("is unknown until most of the money has an earlier NAV", () => {
    expect(dayChange([holding()], facts({ "100": {} }))).toBeNull();
    const big = holding({ amfiCode: "200", currentValue: 9000, netUnits: 75 });
    expect(dayChange([holding(), big], facts({ "100": { prevNav: 119, prevNavDate: "2026-12-22" } }))).toBeNull();
  });
  it("does not call a month-old NAV yesterday's", () => {
    expect(dayChange([holding()], facts({ "100": { prevNav: 100, prevNavDate: "2026-11-20" } }))).toBeNull();
  });
  it("spans a weekend", () => {
    expect(dayChange([holding({ navDate: "2026-12-21" })], facts({ "100": { prevNav: 121, prevNavDate: "2026-12-18" } }))?.amount).toBeCloseTo(-10);
  });
});

describe("where the money is", () => {
  const f = facts({ "1": { category: "Equity Scheme - Large Cap Fund" }, "2": { category: "Debt Scheme - Liquid Fund" }, "3": { category: "Other Scheme - Index Funds" } });
  it("splits by class and category, and adds up", () => {
    const a = allocation([holding({ amfiCode: "1", currentValue: 600 }), holding({ amfiCode: "2", currentValue: 300 }), holding({ amfiCode: "3", currentValue: 100 })], f);
    expect(a.total).toBe(1000);
    expect(a.classes.map((c) => [c.key, c.pct])).toEqual([["Equity", 60], ["Debt", 30], ["Other", 10]]);
    expect(a.categories[0]).toMatchObject({ label: "Large Cap", value: 600 });
  });
  it("uses the name when no category is on record, and says so when neither helps", () => {
    const a = allocation([holding({ amfiCode: null, schemeName: "Beta Small Cap Fund", currentValue: 50 }), holding({ amfiCode: null, schemeName: "Gamma FX", currentValue: 50 })], f);
    expect(a.classes.map((c) => c.key)).toEqual(["Equity", "Category not recorded"]);
  });
  it("leaves out what was sold", () => expect(allocation([holding({ netUnits: 0, currentValue: 0 })], f).classes).toEqual([]));
});

describe("the year's chart", () => {
  const months = ["2026-09-01", "2026-10-01", "2026-11-01"];
  const navs: MonthNavs = new Map([["100", new Map([["2026-09-01", 100], ["2026-10-01", 110], ["2026-11-01", 90]])]]);
  it("values each month's own units at that month's NAV", () => {
    const h = holding({ netUnits: 15, currentValue: 1800, moves: [mv("2026-09-10", 10, 1000), mv("2026-10-10", 10, 1100), mv("2026-11-10", -5, -500, "redemption")] });
    const r = valueHistory([h], navs, months, "2026-12-24")!;
    expect(r.points).toEqual([
      { on: "2026-09-30", value: 1000, invested: 1000 },
      { on: "2026-10-31", value: 2200, invested: 2100 },
      { on: "2026-11-30", value: 1350, invested: 1600 },
      { on: "2026-12-24", value: 1800, invested: 1600 },
    ]);
    expect(r.leftOut).toEqual({ funds: 0, value: 0 });
  });
  it("starts at the first purchase, not at a flat zero", () => {
    const h = holding({ moves: [mv("2026-10-10", 10, 1000)] });
    expect(valueHistory([h], navs, months, "2026-12-24")!.points.map((p) => p.on)).toEqual(["2026-10-31", "2026-11-30", "2026-12-24"]);
  });
  it("names what it leaves out, and is not drawn on less than half the money", () => {
    const h = holding({ moves: [mv("2026-08-10", 10, 1000)] });
    const old = holding({ historyCoverage: "snapshot_only", moves: undefined, currentValue: 500 });
    expect(valueHistory([h, old], navs, months, "2026-12-24")!.leftOut).toEqual({ funds: 1, value: 500 });
    expect(valueHistory([h, { ...old, currentValue: 5000 }], navs, months, "2026-12-24")).toBeNull();
  });
  it("leaves out a fund with a month missing rather than draw a dip to zero", () => {
    const h = holding({ moves: [mv("2026-08-10", 10, 1000)] });
    expect(valueHistory([h], new Map([["100", new Map([["2026-09-01", 100]])]]), months, "2026-12-24")).toBeNull();
  });
  it("does not trust movements that do not add up to the units held", () => {
    expect(valueHistory([holding({ netUnits: 12 })], navs, months, "2026-12-24")).toBeNull();
  });
});

describe("the portfolio on a past date", () => {
  const h = holding({ netUnits: 5, moves: [mv("2025-01-10", 10, 1000), mv("2025-06-10", 10, 2000), mv("2025-09-10", -15, -3000, "redemption")] });
  const nav = () => ({ nav: 150, date: "2025-06-30" });
  it("shows the units and average cost of that day", () => {
    expect(portfolioOn([h], "2025-06-30", nav).rows[0]).toMatchObject({ units: 20, cost: 3000, value: 3000 });
    expect(portfolioOn([h], "2025-12-31", nav).rows[0]).toMatchObject({ units: 5, cost: 750, value: 750 });
    expect(portfolioOn([h], "2025-01-09", nav).rows).toEqual([]);
  });
  it("asks for NAVs only of what was held then", () => {
    expect(codesHeldOn([h], "2025-01-09")).toEqual([]);
    expect(codesHeldOn([h], "2025-06-30")).toEqual(["100"]);
  });
  it("keeps a fund with no NAV that day, without a value", () => {
    expect(portfolioOn([h], "2025-06-30", () => null).rows[0]).toMatchObject({ units: 20, nav: null, value: null });
  });
  it("names a fund whose history is not complete", () => {
    expect(portfolioOn([{ ...h, historyCoverage: "incomplete" }], "2025-06-30", nav)).toEqual({ rows: [], notIncluded: [h.schemeName] });
  });
});

describe("SIP and goal tags", () => {
  const sip = (x: object = {}) => ({ id: "s1", schemeName: "Alpha Largecap Fund Growth", folioNumber: "123/45", status: "active", ...x });
  it("finds the SIP's fund by name and folio, however the registrar wrote them", () => {
    const other = holding({ folioNumbers: ["999"], folioId: "f2" });
    expect(fundTags([other, holding()], [sip()], []).map((t) => t.sips.length)).toEqual([0, 1]);
  });
  it("tags nothing when it could be either of two", () => {
    const other = holding({ folioNumbers: ["999"], folioId: "f2" });
    expect(fundTags([other, holding()], [sip({ folioNumber: null })], []).map((t) => t.sips.length)).toEqual([0, 0]);
  });
  it("shows a paused SIP as no SIP, but keeps its goal", () => {
    const [t] = fundTags([holding({ folioId: null })], [sip({ status: "paused" })], [{ name: "House", funds: [{ kind: "sip", id: "s1" }] }]);
    expect(t).toEqual({ sips: [], goals: ["House"] });
  });
  it("names a goal once when both the folio and the SIP are linked", () => {
    const [t] = fundTags([holding()], [sip()], [{ name: "House", funds: [{ kind: "folio", id: "f1" }, { kind: "sip", id: "s1" }] }]);
    expect(t.goals).toEqual(["House"]);
  });
});

describe("cover", () => {
  it("adds policies in force only, by kind", () => {
    const p = (policyType: string, status: string, sumAssured: number | null) => ({ policyType, status, sumAssured });
    expect(coverTotals([p("health", "active", 500000), p("critical_illness", "claim_settled", 200000), p("term", "lapsed", 9000000), p("term", "active", 5000000), p("motor", "active", 300000), p("health", "active", null)]))
      .toEqual([{ label: "Life cover", amount: 5000000 }, { label: "Health cover", amount: 700000 }]);
  });
});

describe("returns", () => {
  it("does not call a few weeks a yearly rate", () => {
    expect(fundReturn(holding({ startDate: "2026-11-01", xirr: 4.2, gain: 30 }), "2026-12-24")).toEqual({ fraction: 0.03, yearly: false });
    expect(fundReturn(holding(), "2026-12-24")).toEqual({ fraction: 0.12, yearly: true });
    expect(fundReturn(holding({ startDate: null, xirr: null }), "2026-12-24")).toBeNull();
  });
});

const tx = (x: Partial<ValuationTransaction>): ValuationTransaction => ({
  investor_id: "i1", folio_id: "f1", folio_number: "123", scheme_code: "100", scheme_name: "Alpha Large Cap Fund - Growth", amc_name: "Alpha",
  type: "purchase", direction: "inflow", amount: 1000, units: 10, order_date: "2024-01-10", latest_nav: 120, latest_nav_date: "2026-12-23", amfi_code: "100", ...x,
} as ValuationTransaction);

describe("the CRM's own valuation", () => {
  const rows = [tx({}), tx({ type: "dividend_payout", direction: "outflow", amount: 50, units: 0, order_date: "2024-06-01" }), tx({ type: "redemption", direction: "outflow", amount: 480, units: 4, order_date: "2025-01-10" })];
  const now = new Date("2026-12-24T06:00:00Z");
  it("hands over dated movements only when asked", () => {
    expect(computeInvestorValuation(rows, [], now).holdings[0].moves).toBeUndefined();
    const v = computeInvestorValuation(rows, [], now, { moves: true });
    expect(v.holdings[0].moves).toEqual([
      { date: "2024-01-10", type: "purchase", units: 10, amount: 1000 },
      { date: "2024-06-01", type: "dividend_payout", units: 0, amount: -50 },
      { date: "2025-01-10", type: "redemption", units: -4, amount: -480 },
    ]);
    expect(v.holdings[0].amfiCode).toBe("100");
  });
  it("gives the same totals as the CRM's valuation when the history is complete", () => {
    const v = computeInvestorValuation(rows, [], now, { moves: true });
    const t = portfolioTotals([v]);
    expect(t).toMatchObject({ since: "2024-01-10", funds: 1, known: 1 });
    expect(t.value).toBeCloseTo(v.currentValue);
    expect(t.invested).toBeCloseTo(v.investedNet!);
    expect(t.gain).toBeCloseTo(v.gain!);
    expect(t.fraction).toBeCloseTo(v.absoluteReturn!);
    expect(t.xirr).toBeCloseTo(v.xirr!);
    expect(t.booked).toBeCloseTo(80);
  });
  it("leaves a fund with no purchases out of the gain, and says how many it covers", () => {
    const v = computeInvestorValuation(rows, [], now, { moves: true });
    const stated = holding({ historyCoverage: "snapshot_only", moves: undefined, cashFlows: null, currentValue: 500, realisedGain: null });
    const t = portfolioTotals([{ ...v, currentValue: v.currentValue + 500, holdings: [...v.holdings, stated], investedNet: null, gain: null }]);
    expect(t).toMatchObject({ funds: 2, known: 1 });
    expect(t.value).toBeCloseTo(1220);
    expect(t.gain).toBeCloseTo(v.gain!);
  });
  it("adds a family up", () => {
    const opt = { moves: true };
    const a = computeInvestorValuation(rows, [], now, opt), b = computeInvestorValuation([tx({ investor_id: "i2" })], [], now, opt), none = computeInvestorValuation([], [], now, opt);
    const t = portfolioTotals([a, b, none]);
    expect(t.value).toBeCloseTo(720 + 1200);
    expect(t.invested).toBeCloseTo(470 + 1000);
    expect(t.gain).toBeCloseTo(250 + 200);
    expect(t.xirr).not.toBeNull();
    expect(portfolioTotals([none])).toMatchObject({ value: null, invested: null, gain: null, xirr: null, funds: 0 });
  });
});

describe("tax-saving funds", () => {
  it("knows an ELSS by category or name", () => {
    expect(isElss("Equity Scheme - ELSS", "Anything")).toBe(true);
    expect(isElss(null, "Alpha ELSS Tax Saver Fund")).toBe(true);
    expect(isElss(null, "Alpha Taxsaver")).toBe(true);
    expect(isElss("Equity Scheme - Large Cap Fund", "Alpha Large Cap Fund")).toBe(false);
  });
  const h = holding({
    schemeName: "Alpha ELSS Tax Saver Fund", netUnits: 25,
    moves: [mv("2025-03-31", 5, 500), mv("2025-04-01", 10, 1000, "sip"), mv("2026-03-31", 10, 1500, "dividend_reinvest"), mv("2026-01-05", -0, -20, "dividend_payout")],
  });
  it("takes the year's purchases, each free three years from its own day", () => {
    const e = elssPurchases([h, holding()], new Map(), 2025);
    expect(e.rows.map((r) => [r.date, r.freeFrom])).toEqual([["2025-04-01", "2028-04-01"], ["2026-03-31", "2029-03-31"]]);
    expect(e.total).toBe(2500);
  });
  it("says when a purchase may be missing", () => {
    expect(elssPurchases([{ ...h, historyCoverage: "incomplete" }], new Map(), 2025).unknown).toEqual([h.schemeName]);
  });
  it("names the section of that year's law", () => {
    expect(taxSavingSection(2025)).toBe("section 80C");
    expect(taxSavingSection(2026)).toContain("section 123");
  });
});

describe("the report PDFs", () => {
  const brand = { displayName: "Test Firm", arn: "ARN-12345", primaryColor: "#0E2557" };
  const sip = { id: "s1", schemeName: "Alpha Fund", folioNumber: "123", amount: 5000, monthly: 5000, frequency: "monthly", sipDate: "5", nextOn: "2027-01-05", status: "active", endDate: null };
  const past = portfolioOn([holding(), holding({ historyCoverage: "incomplete", schemeName: "Old Fund" })], "2026-06-30", () => ({ nav: 100, date: "2026-06-30" }));
  const reports = {
    systematic: systematicReport([sip, { ...sip, id: "s2", status: "paused" }], [{ kind: "stp", scheme: "Alpha Liquid", folio: null, last: "2026-12-01", amount: 2000, times: 4 }]),
    empty: systematicReport([], []),
    dividends: dividendReport(Array.from({ length: 90 }, (_, i) => ({ date: "2026-05-01", scheme: `Fund ${i % 7}`, type: i % 2 ? "dividend_payout" as const : "dividend_reinvest" as const, amount: 100 })), 2026),
    elss: elssReport(elssPurchases([], new Map(), 2026), 2026),
    past: pastReport(past, "2026-06-30"),
  };
  it("counts only running SIPs in the monthly total", () => {
    expect(reports.systematic.sections[0].total).toBeUndefined();
    expect(systematicReport([sip, { ...sip, id: "s3", monthly: 1000 }, { ...sip, id: "s2", status: "paused" }], []).sections[0].total?.[2]).toContain("6,000");
  });
  it("names what the past-date statement could not include", () => expect(reports.past.notes.join(" ")).toContain("Old Fund"));
  it.each(Object.entries(reports))("%s renders", async (_name, report) => {
    const pdf = await renderTableReportPdf({ report, investor: { name: "Test Client", pan: null }, brand, generatedAt: new Date("2026-12-24T06:00:00Z") });
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
  });
});
