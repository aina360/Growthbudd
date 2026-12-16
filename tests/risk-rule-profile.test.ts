import { describe, it, expect } from "vitest";
import { clientBand, ruleForPosition, type LadderBand } from "@/lib/risk-profile/rule-profile";

const DEFAULT3: LadderBand[] = [
  { id: "conservative", label: "Conservative", minScore: 8, maxScore: 18 },
  { id: "moderate", label: "Moderate", minScore: 19, maxScore: 29 },
  { id: "aggressive", label: "Aggressive", minScore: 30, maxScore: 40 },
];
const CUSTOM5: LadderBand[] = [
  { id: "very_safe", label: "Very safe", minScore: 8, maxScore: 14 },
  { id: "careful", label: "Careful", minScore: 15, maxScore: 21 },
  { id: "balanced", label: "Balanced", minScore: 22, maxScore: 28 },
  { id: "growth", label: "Growth", minScore: 29, maxScore: 34 },
  { id: "bold", label: "Bold", minScore: 35, maxScore: 40 },
];

describe("which suitability rule a firm's risk band follows", () => {
  it("keeps a band whose id is a canonical profile", () => {
    expect(clientBand(DEFAULT3, { category: "moderate", score: 24 }).rule).toBe("moderate");
    expect(clientBand(DEFAULT3, { category: "moderate", score: 35 }).rule).toBe("aggressive");
  });

  it("follows the score on the firm's current bands, not the stored category", () => {
    // A custom band is stored as "moderate"; the score says it is the top band.
    expect(clientBand(CUSTOM5, { category: "moderate", score: 38 })).toMatchObject({ rule: "very_aggressive", band: { label: "Bold" } });
    expect(clientBand(CUSTOM5, { category: "moderate", score: 9 })).toMatchObject({ rule: "conservative", band: { label: "Very safe" } });
  });

  it("spreads other ladders from lowest to highest", () => {
    expect([0, 1, 2, 3, 4].map((i) => ruleForPosition(i, 5))).toEqual(["conservative", "moderate", "moderate", "aggressive", "very_aggressive"]);
    expect([0, 1, 2, 3].map((i) => ruleForPosition(i, 4))).toEqual(["conservative", "moderate", "aggressive", "very_aggressive"]);
    expect([0, 1, 2].map((i) => ruleForPosition(i, 3))).toEqual(["conservative", "moderate", "aggressive"]);
    expect([0, 1].map((i) => ruleForPosition(i, 2))).toEqual(["conservative", "aggressive"]);
  });

  it("uses the category's id when there is no score, and the category itself with no ladder", () => {
    expect(clientBand(CUSTOM5, { category: "bold", score: null }).rule).toBe("very_aggressive");
    expect(clientBand([], { category: "aggressive", score: 33 }).rule).toBe("aggressive");
    expect(clientBand(null, { category: "somethingelse", score: null }).rule).toBeNull();
  });

  it("falls back to the stored category when the score is on no band", () => {
    expect(clientBand(DEFAULT3, { category: "aggressive", score: 99 }).rule).toBe("aggressive");
  });
});
