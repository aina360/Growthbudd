/** "Daily" on a SIP registration or modification row, and what it becomes in the SIP book. */

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { FREQUENCIES, FREQUENCY_LABELS, frequenciesFor } from "@/lib/tasks/request-types";
import { RequestLineInput } from "@/lib/tasks/request-line-input";
import { toSipFrequency } from "@/lib/business/create-entry";
import { lineMark, recurringFrequency } from "@/lib/tasks/book-business";
import { EntryInput } from "@/lib/business/entry-input";
import { monthlySipAmount } from "@/lib/metrics/sip-frequency";

const keys = (k: string) => frequenciesFor(k).map(([v]) => v);

describe("daily SIP", () => {
  it("is offered on SIP registration and modification only", () => {
    expect(keys("sip_registration")).toContain("daily");
    expect(keys("sip_modification")).toContain("daily");
    for (const k of ["stp", "swp"]) expect(frequenciesFor(k)).toEqual(FREQUENCIES);
    expect(FREQUENCY_LABELS.daily).toBe("Daily");
  });

  it("is the same in the app", () => {
    // Read, not imported: the app's files compile under their own tsconfig.
    const rule = (path: string) => /const DAILY_REQUESTS[\s\S]*?FREQUENCY_LABELS[^\n]*/.exec(readFileSync(path, "utf8").replace(/\r\n/g, "\n"))?.[0];
    expect(rule("src/lib/tasks/request-types.ts")).toBeTruthy();
    expect(rule("mobile/src/features/tasks/request-types.ts")).toBe(rule("src/lib/tasks/request-types.ts"));
  });

  it("is taken on a row and on the Business Entry it books, and stays daily in the SIP book", () => {
    const investorId = "55555555-5555-4555-8555-555555555555";
    expect(RequestLineInput.safeParse({ investorId, investorName: "A", requestKey: "sip_registration", frequency: "daily" }).success).toBe(true);
    const entry = EntryInput.safeParse({
      investorId, clientName: "A", productType: "mutual_fund", businessDate: "2026-12-31", status: "draft", rmId: investorId,
      lines: [{ schemeName: "A Fund", txnType: "sip", amount: 100, frequency: "daily" }],
    });
    expect(entry.success).toBe(true);
    expect(toSipFrequency("daily")).toBe("daily");
    expect(monthlySipAmount(100, "daily")).toBe(2100);
  });

  it("is what a Daily SIP request books, without breaking an older draft's mark", () => {
    expect(recurringFrequency("Daily SIP", null)).toBe("daily");
    expect(recurringFrequency(undefined, undefined)).toBe("monthly");
    expect(recurringFrequency(undefined, "weekly")).toBe("weekly");
    const booked = { schemeName: "A Fund", txnType: "sip", amount: 100, typeLabel: "Daily SIP", frequency: "daily" };
    expect(lineMark({ ...booked, frequency: null })).toBe(lineMark(booked));
  });
});
