/** The client login's own NSE orders: the firm's limits, the risk warning, status words, SIP dates. */
import { describe, expect, it } from "vitest";
import {
  DEFAULT_CLIENT_NSE,
  checkClientOrder,
  clientOrderSteps,
  clientOrderView,
  clientSipDays,
  executionOnlyText,
  firstSipDate,
  isDirectPlan,
  suitabilityWarning,
} from "@/lib/client-portal/nse-core";

const on = { ...DEFAULT_CLIENT_NSE, enabled: true };

describe("what the firm allows", () => {
  it("is closed until the firm switches it on", () => {
    expect(checkClientOrder(DEFAULT_CLIENT_NSE, { kind: "purchase", amount: 5000 })[0]).toMatch(/does not take orders/);
  });
  it("takes an allowed kind within the limit", () => {
    expect(checkClientOrder(on, { kind: "purchase", amount: 5000 })).toEqual([]);
  });
  it("refuses a kind the firm left out, and an amount over its limit", () => {
    expect(checkClientOrder({ ...on, kinds: ["purchase"] }, { kind: "redemption", amount: 1000 }).join(" ")).toMatch(/not available/);
    expect(checkClientOrder(on, { kind: "purchase", amount: 600000 }).join(" ")).toMatch(/relationship manager/);
    expect(checkClientOrder(on, { kind: "purchase", amount: 0 }).join(" ")).toMatch(/amount/);
  });
  it("measures 'withdraw everything' by what the holding is worth", () => {
    expect(checkClientOrder(on, { kind: "redemption", amount: null, allUnits: true, holdingValue: 100000 })).toEqual([]);
    expect(checkClientOrder(on, { kind: "redemption", amount: null, allUnits: true, holdingValue: 900000 }).join(" ")).toMatch(/relationship manager/);
  });
  it("names the firm in the execution-only declaration", () => {
    expect(executionOnlyText("Demo Wealth")).toMatch(/Demo Wealth and its staff have not advised me/);
  });
});

describe("risk warning", () => {
  it("warns a conservative client off an equity fund", () => {
    expect(suitabilityWarning("conservative", false, "Equity Scheme - Large Cap Fund")).toMatch(/equity fund/);
  });
  it("does not count an arbitrage fund as equity", () => {
    expect(suitabilityWarning("conservative", false, "Hybrid Scheme - Arbitrage Fund")).toBeNull();
  });
  it("warns a moderate client only on the high-risk categories", () => {
    expect(suitabilityWarning("moderate", false, "Equity Scheme - Large Cap Fund")).toBeNull();
    expect(suitabilityWarning("moderate", false, "Equity Scheme - Small Cap Fund")).toMatch(/high-risk/);
  });
  it("says when the profile is only suggested, or missing", () => {
    expect(suitabilityWarning("conservative", true, "Equity Scheme - Flexi Cap Fund")).toMatch(/suggested from your age/);
    expect(suitabilityWarning(null, false, "Debt Scheme - Liquid Fund")).toMatch(/no risk profile/);
    expect(suitabilityWarning("aggressive", false, "Equity Scheme - Small Cap Fund")).toBeNull();
  });
});

describe("plans and dates", () => {
  it("keeps direct plans out", () => {
    expect(isDirectPlan("HDFC Flexi Cap Fund - Direct Plan - Growth")).toBe(true);
    expect(isDirectPlan("HDFC Flexi Cap Fund - Regular Plan - Growth")).toBe(false);
  });
  it("puts the first SIP on the chosen day, once NSE can still take it", () => {
    expect(firstSipDate("2026-12-17", 10)).toBe("2027-01-10");
    expect(firstSipDate("2026-12-01", 15)).toBe("2026-12-15");
    // Thursday 10 Dec: the weekend is in between, so the 15th is the first day NSE takes.
    expect(firstSipDate("2026-12-10", 15)).toBe("2026-12-15");
    expect(firstSipDate("2026-12-10", 14)).toBe("2027-01-14");
  });
  it("offers the days the fund runs on, else the usual ones", () => {
    const r = { mode: "P", frequency: "MONTHLY", dates: [1, 7, 15, 30], minGap: null, maxGap: null, minAmount: 500, maxAmount: null, multiple: null, minInstalments: null, maxInstalments: null, pause: null };
    expect(clientSipDays([r], true)).toEqual({ days: [1, 7, 15], min: 500 });
    expect(clientSipDays([r], false).days).toContain(10);
    expect(clientSipDays(null, true).min).toBeNull();
  });
});

describe("an order in the client's words", () => {
  const o = { kind: "purchase", status: "placed", paymentStatus: null as string | null, paymentLink: null as string | null, exchangeRef: "1" };
  it("asks how to pay, then to approve and pay", () => {
    expect(clientOrderView(o)).toMatchObject({ label: "Choose how to pay", action: "pay" });
    expect(clientOrderView({ ...o, paymentStatus: "requested", paymentLink: "https://x" })).toMatchObject({ action: "approve" });
    expect(clientOrderView({ ...o, paymentStatus: "failed" })).toMatchObject({ tone: "danger", action: "pay" });
    expect(clientOrderView({ ...o, status: "accepted", paymentStatus: "paid" })).toMatchObject({ label: "Paid", action: null });
  });
  it("asks a SIP or a withdrawal to be approved, and calls a live SIP active", () => {
    expect(clientOrderView({ ...o, kind: "xsip" })).toMatchObject({ label: "Waiting for your approval", action: "approve" });
    expect(clientOrderView({ ...o, kind: "xsip", status: "accepted" })).toMatchObject({ label: "Active" });
    expect(clientOrderView({ ...o, kind: "redemption", status: "rejected" })).toMatchObject({ tone: "danger", action: null });
    expect(clientOrderView({ ...o, status: "unknown" })).toMatchObject({ label: "Being sent to NSE", action: null });
  });
  it("stops asking for an approval NSE already has", () => {
    const lifecycle = { holders: [{ name: "A", status: "SUCCESS", at: "" }], payment: { status: null, mode: null, at: null }, reconciled: { status: null, at: null }, refund: null, orderStatus: null, remark: null, readAt: "" };
    expect(clientOrderView({ ...o, kind: "redemption", lifecycle })).toMatchObject({ tone: "info", action: null });
    expect(clientOrderView({ ...o, paymentStatus: "requested", lifecycle })).toMatchObject({ label: "Waiting for your payment", action: "approve" });
  });
  it("shows the steps in the client's words, and none once it is over", () => {
    expect(clientOrderSteps(o).map((s) => s.label)).toEqual(["Sent to NSE", "You approve", "You pay", "Fund house processes", "Units allotted"]);
    expect(clientOrderSteps({ ...o, status: "rejected" })).toEqual([]);
    expect(clientOrderSteps({ ...o, kind: "xsip", status: "accepted" })).toEqual([]);
  });
});
