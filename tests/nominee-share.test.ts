import { describe, it, expect } from "vitest";
import { NomineeSchema } from "@/lib/investors/nominee";
import { pct } from "@/lib/rta/kfintech";

describe("a nominee's share %", () => {
  it("is dropped, not refused, when a stored figure is not a percentage", () => {
    // The client forms send the stored nominee back; refusing it blocked every save.
    for (const bad of [10000, -1, null, "abc"]) {
      const r = NomineeSchema.safeParse({ name: "Asha", sharePct: bad });
      expect(r.success).toBe(true);
      expect(r.success ? r.data.sharePct : "refused").toBeUndefined();
    }
  });

  it("is kept when it is one", () => {
    expect(NomineeSchema.parse({ name: "Asha", sharePct: 50 }).sharePct).toBe(50);
    expect(NomineeSchema.parse({ name: "Asha" }).sharePct).toBeUndefined();
  });

  it("is not stored from a registrar file when out of range", () => {
    expect(pct("100.00")).toBe(100);
    expect(pct("0")).toBe(0);
    expect(pct("10000")).toBeUndefined();
    expect(pct("-5")).toBeUndefined();
    expect(pct("")).toBeUndefined();
    expect(pct("n/a")).toBeUndefined();
  });
});
