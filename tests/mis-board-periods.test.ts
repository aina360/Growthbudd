/**
 * The MIS board reports' period grains (lib/reports/board/periods.ts): every
 * default and quick pick is worked out from the India date it is given, the
 * month and FY lists keep the shape the boards always offered, and the
 * request parsers fall back to India-time defaults.
 */
import { describe, expect, it } from "vitest";
import {
  addMonths,
  defaultBoardMonth,
  fyAsOfPicks,
  fyBounds,
  fyMonths,
  fyOfMonth,
  lastFy,
  lastMonth,
  monthBounds,
  monthLabel,
  parseBoardFy,
  parseBoardMonth,
  quickPicks,
  recentFys,
  recentMonths,
  shiftFy,
  shortMonthLabel,
  thisFy,
  thisMonth,
} from "@/lib/reports/board/periods";
import { indiaToday } from "@/lib/dashboards/system/period";

describe("month arithmetic", () => {
  it("adds and subtracts months across years", () => {
    expect(addMonths("2026-11", 1)).toBe("2026-12");
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(addMonths("2026-01", -1)).toBe("2025-12");
    expect(addMonths("2026-03", -15)).toBe("2024-12");
  });

  it("bounds a month by its first day and the next month's first day", () => {
    expect(monthBounds("2026-12")).toEqual({ start: "2026-12-01", end: "2027-01-01" });
    expect(monthBounds("2026-02")).toEqual({ start: "2026-02-01", end: "2026-03-01" });
  });

  it("labels months", () => {
    expect(monthLabel("2026-11")).toBe("Nov 2026");
    expect(shortMonthLabel("2027-01")).toBe("Jan'27");
  });
});

describe("India-time defaults", () => {
  it("this / last month from the India date", () => {
    expect(thisMonth("2026-11-19")).toBe("2026-11");
    expect(lastMonth("2026-11-19")).toBe("2026-10");
    expect(lastMonth("2026-01-01")).toBe("2025-12");
    expect(defaultBoardMonth("2026-01-01")).toBe("2025-12");
  });

  it("the default month follows India's clock, not UTC", () => {
    // 1 Dec 2026, 00:30 IST = 30 Nov 2026, 19:00 UTC.
    const now = new Date("2026-11-30T19:00:00Z");
    const today = indiaToday(now);
    expect(today).toBe("2026-12-01");
    expect(defaultBoardMonth(today)).toBe("2026-11");
    expect(thisMonth(today)).toBe("2026-12");
  });

  it("this / last FY turn on 1 April", () => {
    expect(thisFy("2026-03-31")).toBe("2025-26");
    expect(thisFy("2026-04-01")).toBe("2026-27");
    expect(lastFy("2026-04-01")).toBe("2025-26");
    expect(shiftFy("2099-00", 1)).toBe("2100-01");
  });

  it("FY of a month, FY bounds and months", () => {
    expect(fyOfMonth("2026-03")).toBe("2025-26");
    expect(fyOfMonth("2026-04")).toBe("2026-27");
    expect(fyBounds("2026-27")).toEqual({ start: "2026-04-01", end: "2027-04-01" });
    const m = fyMonths("2026-27");
    expect(m).toHaveLength(12);
    expect(m[0]).toBe("2026-04");
    expect(m[8]).toBe("2026-12");
    expect(m[11]).toBe("2027-03");
  });
});

describe("lists and quick picks", () => {
  it("lists 24 months, this month first", () => {
    const list = recentMonths(24, "2026-11-19");
    expect(list).toHaveLength(24);
    expect(list[0]).toEqual({ value: "2026-11", label: "Nov 2026" });
    expect(list[1].value).toBe("2026-10");
    expect(list[23].value).toBe("2024-12");
  });

  it("lists FYs newest first, next FY on top (targets are set ahead)", () => {
    const list = recentFys(5, "2026-11-19");
    expect(list.map((o) => o.value)).toEqual(["2027-28", "2026-27", "2025-26", "2024-25", "2023-24"]);
    expect(list[1].label).toBe("FY 2026-27");
  });

  it("month boards get This month / Last month", () => {
    expect(quickPicks("month", "2026-11-19")).toEqual([
      { key: "this_month", label: "This month", value: "2026-11" },
      { key: "last_month", label: "Last month", value: "2026-10" },
    ]);
  });

  it("FY boards get This FY / Last FY", () => {
    expect(quickPicks("fy", "2026-11-19").map((p) => p.value)).toEqual(["2026-27", "2025-26"]);
  });

  it("an as-of-month board maps This FY / Last FY onto a month", () => {
    // Mid-year: this FY as of the last closed month; last FY as of its March.
    expect(fyAsOfPicks("2026-11-19").map((p) => p.value)).toEqual(["2026-10", "2026-03"]);
    // In April no month of the new FY has closed — read it as of April.
    expect(fyAsOfPicks("2026-04-10").map((p) => p.value)).toEqual(["2026-04", "2026-03"]);
  });
});

describe("request parsers", () => {
  it("keeps a valid month, else the India-time default", () => {
    expect(parseBoardMonth("2026-07")).toBe("2026-07");
    expect(parseBoardMonth("2026-13")).toBe(defaultBoardMonth());
    expect(parseBoardMonth(null)).toBe(defaultBoardMonth());
    expect(parseBoardMonth("junk", () => "2020-01")).toBe("2020-01");
  });

  it("keeps a valid FY, else this FY in India", () => {
    expect(parseBoardFy("2025-26")).toBe("2025-26");
    expect(parseBoardFy("")).toBe(thisFy());
    expect(parseBoardFy("2025")).toBe(thisFy());
  });
});
