/**
 * Client, family and lead pages fade their tab sections in. If that animation
 * keeps its end state, each section traps the popups opened inside it: the Risk
 * Profile PDF was drawn inside its card, with the next cards over it (2026-11-30).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync("src/components/investors/InvestorDetailTabs.tsx", "utf8");

describe("detail page tab sections", () => {
  it("fade in without keeping a transform that would trap popups", () => {
    const animations = [...source.matchAll(/animation:\s*nd-tab-in([^;]*);/g)].map((m) => m[1]);
    expect(animations.length).toBeGreaterThan(0);
    for (const a of animations) {
      expect(a).toContain("backwards");
      expect(a).not.toMatch(/\b(both|forwards)\b/);
    }
  });
});
