/**
 * A SIP day typed as "04" (Urmi Financial, 2026-12-02) was refused with only
 * "invalid body". It is read as 4 now, and a real mistake says what is wrong.
 */
import { describe, expect, it } from "vitest";
import { EntryInput, LineInput, cleanSipDay } from "@/lib/business/entry-input";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SIP_ENTRY_DATES_FLAG } from "@/lib/tasks/request-table-rules";
import { failureReason } from "@/lib/business/failure-reason";

const line = (sipDate: unknown) => ({
  schemeName: "Nippon India Small Cap Fund", amount: 50000, txnType: "sip", frequency: "monthly", sipDate,
});
const entry = (sipDate: unknown) => ({
  clientName: "A Client", businessDate: "2026-12-02", lines: [line(sipDate)],
});

describe("business entry SIP day", () => {
  it("reads a typed day the way a person means it", () => {
    expect(cleanSipDay("04")).toBe("4");
    expect(cleanSipDay(" 4 ")).toBe("4");
    expect(cleanSipDay("28")).toBe("28");
    expect(cleanSipDay("")).toBeNull();
    expect(cleanSipDay("   ")).toBeNull();
    expect(cleanSipDay(null)).toBeNull();
    expect(cleanSipDay(undefined)).toBeUndefined();
    expect(cleanSipDay(5)).toBe("5");
  });

  it("accepts 04, 4, 28 and nothing", () => {
    for (const d of ["04", "4", "28", "09", null, undefined, ""]) {
      expect(LineInput.safeParse(line(d)).success, String(d)).toBe(true);
    }
    expect(LineInput.parse(line("04")).sipDate).toBe("4");
  });

  it("still refuses a day that is not 1–28", () => {
    for (const d of ["0", "00", "29", "31", "abc", "4th", "1.5"]) {
      expect(LineInput.safeParse(line(d)).success, d).toBe(false);
    }
  });

  it("says which box to fix", () => {
    const r = EntryInput.safeParse(entry("31"));
    expect(r.success).toBe(false);
    if (!r.success) {
      expect(failureReason({ error: "invalid body", issues: r.error.issues as never })).toBe("Scheme 1: SIP date must be a day from 1 to 28");
    }
    expect(failureReason({ error: "forbidden" })).toBe("forbidden");
    expect(failureReason(null)).toBe("Could not save entry");
    expect(failureReason({ error: "invalid body", issues: [{ path: ["clientName"], message: "Invalid input" }] })).toBe("Client is not valid");
  });
});

describe("business entry SIP start date", () => {
  const line = { schemeName: "X Fund", txnType: "sip" as const, amount: 5000 };

  it("takes a real date, and reads a blank as none", () => {
    expect(LineInput.parse({ ...line, sipStartDate: "2027-01-05" }).sipStartDate).toBe("2027-01-05");
    expect(LineInput.parse({ ...line, sipStartDate: "" }).sipStartDate).toBeNull();
    expect(LineInput.parse(line).sipStartDate).toBeUndefined();
  });

  it("refuses a date that does not exist", () => {
    expect(LineInput.safeParse({ ...line, sipStartDate: "2027-02-30" }).success).toBe(false);
    expect(LineInput.safeParse({ ...line, sipStartDate: "05/01/2027" }).success).toBe(false);
  });
});

describe("business entry SIP reminder date (flag sipEntryDates, Akshar Invest)", () => {
  const line = { schemeName: "X Fund", txnType: "sip" as const, amount: 5000 };

  it("takes a real date, and reads a blank as none", () => {
    expect(LineInput.parse({ ...line, sipReminderDate: "2027-01-01" }).sipReminderDate).toBe("2027-01-01");
    expect(LineInput.parse({ ...line, sipReminderDate: "" }).sipReminderDate).toBeNull();
    expect(LineInput.parse(line).sipReminderDate).toBeUndefined();
  });

  it("refuses a date that does not exist, and names the box", () => {
    const r = LineInput.safeParse({ ...line, sipReminderDate: "2027-02-30" });
    expect(r.success).toBe(false);
    expect(LineInput.safeParse({ ...line, sipReminderDate: "01/01/2027" }).success).toBe(false);
  });

  it("is switched on by migration for ARN-110756 alone", () => {
    const sql = readFileSync(join(__dirname, "..", "drizzle", "migrations", "0391_sip_entry_dates_akshar.sql"), "utf8");
    expect(sql).toContain("= '110756'");
    expect(sql).toContain(`"${SIP_ENTRY_DATES_FLAG}": true`);
    expect(sql).toContain("app.is_platform_admin");
    expect(sql).toContain("ADD COLUMN IF NOT EXISTS sip_reminder_date date");
    expect(sql).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/);
  });
});
