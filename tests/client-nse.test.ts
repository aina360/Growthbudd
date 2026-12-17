/** The client login's own NSE orders: the firm's limits, the risk warning, status words, SIP dates. */
import { describe, expect, it } from "vitest";
import {
  DEFAULT_CLIENT_NSE,
  checkClientOrder,
  clientOrderView,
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
  it("puts the first SIP on the chosen day, at least eight days out", () => {
    expect(firstSipDate("2026-12-17", 10)).toBe("2027-01-10");
    expect(firstSipDate("2026-12-01", 15)).toBe("2026-12-15");
    expect(firstSipDate("2026-12-10", 15)).toBe("2027-01-15");
    expect(firstSipDate("2026-12-17", 31)).toBe("2026-12-28");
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
});
