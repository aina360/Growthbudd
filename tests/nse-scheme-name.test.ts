import { describe, expect, it } from "vitest";
import { splitScheme } from "@/lib/nse/scheme-name";

describe("splitScheme", () => {
  it("keeps every word of the name, in order", () => {
    for (const n of ["HDFC Flexi Cap Fund - Regular Plan - Growth", "SBI Small Cap Fund Direct Growth", "ICICI Prudential Nifty 50 Index Fund - IDCW", "Growth", "", "Axis Bluechip Fund - Growth"]) {
      const [fund, plan] = splitScheme(n);
      const words = (s: string) => s.split(/[^A-Za-z0-9]+/).filter(Boolean).join(" ");
      expect(words([fund, plan].filter(Boolean).join(" "))).toBe(words(n));
      if (n) expect(fund).not.toBe("");
    }
  });
  it("puts the plan and option in the second part", () => {
    expect(splitScheme("HDFC Flexi Cap Fund - Regular Plan - Growth")[0]).toBe("HDFC Flexi Cap Fund");
    expect(splitScheme("HDFC Flexi Cap Fund - Regular Plan - Growth")[1]).toMatch(/Regular Plan.*Growth/);
  });
});
