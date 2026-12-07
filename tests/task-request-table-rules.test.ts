/**
 * Financial tasks are a request table for every firm (2026-12-07): which types
 * of task use it, what each financial request's row asks, and the redemption
 * route a flagged firm must give.
 */
import { describe, expect, it } from "vitest";
import { redemptionRouteProblem, usesRequestTable } from "@/lib/tasks/request-table-rules";
import { lineColumns } from "@/lib/tasks/request-lines";
import { REQUEST_TYPE_BY_KEY, requestTypesFor } from "@/lib/tasks/request-types";

describe("which tasks are a table", () => {
  it("Financial for every firm, the others only with the flag, General never", () => {
    expect(usesRequestTable("financial", false)).toBe(true);
    expect(usesRequestTable("non_financial", false)).toBe(false);
    expect(usesRequestTable("insurance", false)).toBe(false);
    expect(usesRequestTable("non_financial", true)).toBe(true);
    expect(usesRequestTable("insurance", true)).toBe(true);
    expect(usesRequestTable("general", true)).toBe(false);
  });

  it("only a financial request has schemes, so only the table has to ask for them", () => {
    for (const c of ["non_financial", "insurance"] as const) {
      for (const r of requestTypesFor(c)) expect(r.rowFields).toEqual([]);
    }
  });
});

describe("each financial request's columns", () => {
  const cols = (key: string) => [...lineColumns(REQUEST_TYPE_BY_KEY[key])].sort().join(" ");

  it("follows the request picked", () => {
    const plain = "amount folio mode scheme";
    const dated = "amount folio frequency mode scheme sipDay";
    expect(Object.fromEntries(requestTypesFor("financial").map((r) => [r.key, cols(r.key)]))).toEqual({
      purchase: plain,
      additional_purchase: plain,
      redemption: "amount folio mode scheme units",
      switch: "amount folio fromScheme mode scheme units",
      sip_registration: dated,
      sip_modification: dated,
      sip_stop: plain,
      stp: "amount folio frequency fromScheme mode scheme sipDay",
      swp: dated,
      mandate_create: "amount mode",
      mandate_renewal: "amount mode",
      sip_rejection_followup: "amount folio scheme",
      pms: "amount mode scheme",
      aif: "amount mode scheme",
    });
  });
});

describe("the redemption route", () => {
  it("is asked of redemption rows only", () => {
    expect(redemptionRouteProblem({ requestKey: "redemption" }, 1)).toBe("Row 2: choose Online or Offline for the redemption.");
    expect(redemptionRouteProblem({ requestKey: "redemption", mode: "offline" }, 0)).toBeNull();
    expect(redemptionRouteProblem({ requestKey: "purchase" }, 0)).toBeNull();
  });
});
