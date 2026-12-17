/**
 * A holding a CAMS valuation statement names only by its product code
 * ("HGFGPG") is priced by the full name that code carries elsewhere
 * (lib/finance/scheme-codes.ts, 16 Dec 2026: Rs 897 Cr not moving with NAV).
 */
import { describe, expect, it } from "vitest";
import { codeKey, isCodeLikeName, nameForHolding } from "@/lib/finance/scheme-codes";

const names = new Map([["HGFGPG", "HDFC Large & Mid Cap Fund - Regular Plan - Growth"]]);

describe("nameForHolding", () => {
  it("a holding with no name borrows its code's name", () => {
    expect(nameForHolding(names, "hgfgpg ", "")).toEqual({ name: "HDFC Large & Mid Cap Fund - Regular Plan - Growth", borrowed: true });
    expect(nameForHolding(names, "HGFGPG", "HGFGPG")).toEqual({ name: "HDFC Large & Mid Cap Fund - Regular Plan - Growth", borrowed: true });
  });
  it("a holding with its own name keeps it", () => {
    expect(nameForHolding(names, "HGFGPG", "HDFC Large and Mid Cap Fund - Growth")).toEqual({ name: "HDFC Large and Mid Cap Fund - Growth", borrowed: false });
  });
  it("an unknown code stays as it was", () => {
    expect(nameForHolding(names, "ZZ99", "")).toEqual({ name: "", borrowed: false });
  });
  it("what counts as a code-like name", () => {
    expect(isCodeLikeName("", "X")).toBe(true);
    expect(isCodeLikeName("K 1155", "K1155")).toBe(true);
    expect(isCodeLikeName("Kotak Multicap Fund", "K1155")).toBe(false);
    expect(codeKey(" l099g ")).toBe("L099G");
  });
});
