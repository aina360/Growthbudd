/** A lead's amount as typed (lib/leads/amount.ts), and which proposal answers which opportunity. */
import { describe, expect, it } from "vitest";
import { LEAD_AMOUNT_ERROR, leadAmountInput } from "@/lib/leads/amount";
import { proposalAnswers } from "@/lib/opportunities/products";

describe("a lead's amount", () => {
  it("is stored as plain rupees", () => {
    for (const [typed, want] of [["500000", "500000"], ["2,00,000", "200000"], ["₹ 5 lakh", "500000"], ["1.5 Cr", "15000000"], ["Rs. 2500.50", "2500.5"], ["0", "0"], ["  ", null], [null, null]] as const)
      expect([typed, leadAmountInput(typed)]).toEqual([typed, want]);
  });
  it("refuses what is not an amount", () => {
    for (const bad of ["abc", "-500", "1.2.3", "5-10 lakh", "2 dozen", "constructor", "1e9"]) expect(() => leadAmountInput(bad), bad).toThrow(LEAD_AMOUNT_ERROR);
  });
});

describe("a proposal answers an opportunity", () => {
  const mixed = (...kinds: string[]) => ({ type: "mixed", products: kinds.map((kind) => ({ kind })) });
  it("by its lines when it is mixed", () => {
    expect(proposalAnswers("health_insurance", mixed("other"))).toBe(false);
    expect(proposalAnswers("fd_bonds_ncd", mixed("other"))).toBe(true);
    expect(proposalAnswers("health_insurance", mixed("mf", "insurance"))).toBe(true);
    expect(proposalAnswers("mutual_funds", mixed("insurance"))).toBe(false);
    expect(proposalAnswers("pms", mixed("aif"))).toBe(true);
  });
  it("by its type otherwise, and when there are no lines to read", () => {
    expect(proposalAnswers("mutual_funds", { type: "mutual_fund", products: [] })).toBe(true);
    expect(proposalAnswers("life_insurance", { type: "mutual_fund", products: [{ kind: "insurance" }] })).toBe(false);
    expect(proposalAnswers("nps", { type: "comprehensive", products: null })).toBe(true);
  });
});
