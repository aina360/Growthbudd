import { describe, expect, it } from "vitest";
import { MEETING_ID, MAX_MEETING_BYTES, parseMeeting } from "@/lib/plan-fit/meeting";

const base = { firm: "Shree Wealth", ans: { firm: "Shree Wealth", aumNow: 150 }, svc: { comp: { status: 2, items: [0, 1] } } };

describe("Plan Fit meeting records", () => {
  it("accepts the id the page generates and nothing else", () => {
    expect(MEETING_ID.test("m1765338000000ab12")).toBe(true);
    expect(MEETING_ID.test("m1")).toBe(false);
    expect(MEETING_ID.test("../users")).toBe(false);
    expect(MEETING_ID.test("M1765338000000AB12")).toBe(false);
  });

  it("keeps a normal meeting and fills the defaults", () => {
    const r = parseMeeting({ ...base, plan: 1, next: "2027-01-15", ack: { a1: true }, by: "someone" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.doc.firm).toBe("Shree Wealth");
    expect(r.doc.plan).toBe(1);
    expect(r.doc.notes).toBe("");
    expect("by" in r.doc).toBe(false); // who saved it is recorded by the server, never taken from the body
  });

  it("refuses a meeting without a firm, a bad date or a plan out of range", () => {
    expect(parseMeeting({ ...base, firm: "  " }).ok).toBe(false);
    expect(parseMeeting({ ...base, next: "15/01/2027" }).ok).toBe(false);
    expect(parseMeeting({ ...base, plan: 5 }).ok).toBe(false);
    expect(parseMeeting(null).ok).toBe(false);
  });

  it("refuses an oversized body", () => {
    const r = parseMeeting({ ...base, ans: { blob: "x".repeat(MAX_MEETING_BYTES) } });
    expect(r).toEqual({ ok: false, error: "The meeting is too large to save." });
  });
});
