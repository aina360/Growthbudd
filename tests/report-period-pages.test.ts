/**
 * The dedicated report pages' period helpers (2026-11-19):
 * components/reports/period-pages/period.ts, plus the India-time FY start.
 */
import { describe, expect, it } from "vitest";
import { filterParams, legacyPeriodRedirect, periodInstants } from "@/components/reports/period-pages/period";
import { resolveReportPeriod } from "@/lib/reports/period";
import { proposalRowValues, summariseConversion, type ConversionRow } from "@/lib/proposals/conversion";
import { currentFyStartYear } from "@/lib/tax/realized-gains";

const BASE = "/dashboard/reports/lead-funnel";

describe("legacyPeriodRedirect", () => {
  it("does nothing without the old param", () => {
    expect(legacyPeriodRedirect(BASE, { period: "fy" }, "w", "last_90")).toBeNull();
    expect(legacyPeriodRedirect(BASE, {}, "w", "last_90")).toBeNull();
  });

  it("maps old day windows to report periods", () => {
    expect(legacyPeriodRedirect(BASE, { w: "30" }, "w", "last_90")).toBe(`${BASE}?period=last_30`);
    expect(legacyPeriodRedirect(BASE, { w: "180" }, "w", "last_90")).toBe(`${BASE}?period=last_6m`);
    expect(legacyPeriodRedirect(BASE, { w: "365" }, "w", "last_90")).toBe(`${BASE}?period=last_12m`);
    expect(legacyPeriodRedirect(BASE, { w: "all" }, "w", "last_90")).toBe(`${BASE}?period=all`);
  });

  it("drops the param when it names the default, and keeps the other params", () => {
    expect(legacyPeriodRedirect(BASE, { w: "90" }, "w", "last_90")).toBe(BASE);
    expect(legacyPeriodRedirect(BASE, { w: "90", j: "opportunities", rm: "x" }, "w", "last_90")).toBe(`${BASE}?j=opportunities&rm=x`);
  });

  it("an explicit valid period wins over the old param", () => {
    expect(legacyPeriodRedirect(BASE, { w: "30", period: "fy" }, "w", "last_90")).toBe(`${BASE}?period=fy`);
  });

  it("drops an unknown old value", () => {
    expect(legacyPeriodRedirect(BASE, { w: "7" }, "w", "last_90")).toBe(BASE);
  });

  it("handles a page whose old window used `period` itself", () => {
    expect(legacyPeriodRedirect(BASE, { period: "365" }, "period", "last_90")).toBe(`${BASE}?period=last_12m`);
    expect(legacyPeriodRedirect(BASE, { period: "90" }, "period", "last_90")).toBe(BASE);
    expect(legacyPeriodRedirect(BASE, { period: "all" }, "period", "last_90")).toBeNull();
    expect(legacyPeriodRedirect(BASE, { period: "last_30" }, "period", "last_90")).toBeNull();
  });
});

describe("periodInstants", () => {
  it("bounds a period at India midnight, end exclusive", () => {
    const p = resolveReportPeriod("custom", { from: "2026-04-01", to: "2026-04-30", today: "2026-11-19", fallback: "last_90" });
    const { from, to } = periodInstants(p);
    expect(from.toISOString()).toBe("2026-03-31T18:30:00.000Z");
    expect(to?.toISOString()).toBe("2026-04-30T18:30:00.000Z");
  });

  it("all time has no end", () => {
    const p = resolveReportPeriod("all", { today: "2026-11-19", fallback: "last_90" });
    expect(periodInstants(p).to).toBeNull();
  });

  it("last 90 days covers 90 India days ending today", () => {
    const p = resolveReportPeriod("last_90", { today: "2026-11-19", fallback: "last_90" });
    const { from, to } = periodInstants(p);
    expect(Math.round((to!.getTime() - from.getTime()) / 864e5)).toBe(90);
  });
});

describe("filterParams", () => {
  it("keeps only the report filters", () => {
    expect(filterParams({ period: "fy", rm: "a", branch: "b", j: "leads", stage: "x", from: "2026-01-01", to: "2026-02-01" }).toString()).toBe(
      "period=fy&from=2026-01-01&to=2026-02-01&rm=a&branch=b",
    );
  });
});

describe("proposalRowValues", () => {
  const row = (over: Partial<ConversionRow>): ConversionRow => ({
    id: "p", status: "sent", prepared_by: "A", products: [], accepted_items: null, executed_amount: null,
    sent_at: "2026-10-01T00:00:00Z", accepted_at: null, executed_at: null, ...over,
  });

  it("per-proposal values sum to the totals", () => {
    const rows = [
      row({ id: "1", status: "accepted", executed_amount: "5000" }),
      row({ id: "2", status: "sent" }),
      row({ id: "3", status: "declined" }),
    ];
    const sum = rows.map(proposalRowValues).reduce(
      (a, v) => ({ proposed: a.proposed + v.proposed, accepted: a.accepted + v.accepted, executed: a.executed + v.executed }),
      { proposed: 0, accepted: 0, executed: 0 },
    );
    const t = summariseConversion(rows).total;
    expect(sum.proposed).toBe(t.proposedValue);
    expect(sum.accepted).toBe(t.acceptedValue);
    expect(sum.executed).toBe(t.executedValue);
    expect(proposalRowValues(rows[0]).won).toBe(true);
    expect(proposalRowValues(rows[1]).won).toBe(false);
  });
});

describe("currentFyStartYear (India time)", () => {
  it("turns over at India midnight on 1 April, not UTC midnight", () => {
    expect(currentFyStartYear(new Date("2026-03-31T18:00:00Z"))).toBe(2025); // 23:30 IST, 31 Mar
    expect(currentFyStartYear(new Date("2026-03-31T19:00:00Z"))).toBe(2026); // 00:30 IST, 1 Apr
    expect(currentFyStartYear(new Date("2026-11-19T10:00:00Z"))).toBe(2026);
    expect(currentFyStartYear(new Date("2027-01-15T10:00:00Z"))).toBe(2026);
  });
});
