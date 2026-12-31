import { describe, expect, it } from "vitest";
import { EntryInput } from "@/lib/business/entry-input";
import { takesUnits } from "@/lib/business/entry-options";
import { LINE_REMARKS_MAX } from "@/lib/business/line-limits";

const entry = (line: Record<string, unknown>) =>
  EntryInput.safeParse({
    clientName: "Test Client",
    businessDate: "2026-12-30",
    lines: [{ schemeName: "Test Fund", amount: 0, ...line }],
  });

describe("business entry rows: remarks and units", () => {
  it("keeps each row's remarks", () => {
    const r = entry({ notes: "Client will sign on Monday" });
    expect(r.success && r.data.lines[0].notes).toBe("Client will sign on Monday");
  });

  it("takes a long remark already on an imported row, up to the limit", () => {
    expect(entry({ notes: "x".repeat(LINE_REMARKS_MAX) }).success).toBe(true);
    expect(entry({ notes: "x".repeat(LINE_REMARKS_MAX + 1) }).success).toBe(false);
  });

  it("asks units of a redemption and a switch only", () => {
    expect(["redemption", "switch"].every(takesUnits)).toBe(true);
    expect(["lumpsum", "sip", "stp", "swp"].some(takesUnits)).toBe(false);
  });

  it("accepts a switch of all units with no amount", () => {
    const r = entry({ txnType: "switch", allUnits: true });
    expect(r.success && r.data.lines[0].allUnits).toBe(true);
  });
});
