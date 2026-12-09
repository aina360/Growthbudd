/**
 * A SIP day typed as "04" (Urmi Financial, 2026-12-02) was refused with only
 * "invalid body". It is read as 4 now, and a real mistake says what is wrong.
 */
import { describe, expect, it } from "vitest";
import { EntryInput, LineInput, cleanSipDay } from "@/lib/business/entry-input";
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
