/**
 * A "SIP Pause" line records the months paused and the pause date; the date the
 * SIP starts again is worked out from them.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LineInput } from "@/lib/business/entry-input";
import { isSipPause, sipResumeDate } from "@/lib/business/sip-pause";
import { failureReason } from "@/lib/business/failure-reason";
import { lineMark } from "@/lib/tasks/book-business";

const line = { schemeName: "X Fund", txnType: "other" as const, typeLabel: "SIP Pause", amount: 5000 };

describe("the date a paused SIP starts again", () => {
  it("is the pause date plus the months, on the same day", () => {
    expect(sipResumeDate("2026-12-29", 3)).toBe("2027-03-29");
    expect(sipResumeDate("2026-12-29", "12")).toBe("2027-12-29");
  });

  it("takes the month's last day when it has fewer", () => {
    expect(sipResumeDate("2026-11-30", 3)).toBe("2027-02-28");
    expect(sipResumeDate("2028-01-31", 1)).toBe("2028-02-29");
  });

  it("is blank until both are given", () => {
    expect(sipResumeDate("", 3)).toBeNull();
    expect(sipResumeDate("2026-12-29", "")).toBeNull();
    expect(sipResumeDate("2026-12-29", 13)).toBeNull();
  });
});

describe("business entry SIP Pause line", () => {
  it("is known by its type label", () => {
    expect(isSipPause("SIP Pause")).toBe(true);
    expect(isSipPause("SIP Pause (rejected)")).toBe(true);
    expect(isSipPause("SIP Stop")).toBe(false);
    expect(isSipPause(null)).toBe(false);
  });

  it("takes 1 to 12 months and a real date, and reads blanks as none", () => {
    const ok = LineInput.parse({ ...line, sipPauseMonths: 12, sipPauseDate: "2027-01-05" });
    expect([ok.sipPauseMonths, ok.sipPauseDate]).toEqual([12, "2027-01-05"]);
    const blank = LineInput.parse({ ...line, sipPauseMonths: "", sipPauseDate: "" });
    expect([blank.sipPauseMonths, blank.sipPauseDate]).toEqual([null, null]);
    expect(LineInput.parse(line).sipPauseMonths).toBeUndefined();
  });

  it("refuses other values and names the box", () => {
    for (const bad of [0, 13, 1.5]) expect(LineInput.safeParse({ ...line, sipPauseMonths: bad }).success, String(bad)).toBe(false);
    const r = LineInput.safeParse({ ...line, sipPauseDate: "2027-02-30" });
    expect(r.success).toBe(false);
    if (!r.success) {
      const issues = r.error.issues.map((i) => ({ ...i, path: ["lines", 0, ...i.path] }));
      expect(failureReason({ error: "invalid body", issues: issues as never })).toBe("Scheme 1: Pause Date must be a real date");
    }
  });

  it("counts a pause typed onto a task's draft as an edit by hand", () => {
    const booked = { schemeName: "X Fund", txnType: "other", amount: 5000 };
    expect(lineMark({ ...booked, sipPauseMonths: 3, sipPauseDate: "2027-01-05" })).not.toBe(lineMark(booked));
    expect(lineMark({ ...booked, sipPauseMonths: null, sipPauseDate: null })).toBe(lineMark(booked));
  });

  it("has its columns in a migration", () => {
    const sql = readFileSync(join(__dirname, "..", "drizzle", "migrations", "0428_business_entry_sip_pause.sql"), "utf8");
    for (const col of ["sip_pause_months smallint", "sip_pause_date date", "sip_resume_date date"]) {
      expect(sql).toContain(`ADD COLUMN IF NOT EXISTS ${col}`);
    }
  });
});
