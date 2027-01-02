import { describe, expect, it } from "vitest";
import { cleanPaste, numberKind, takes } from "@/lib/forms/numbers-only";

const f = (type: string, inputMode = "", letters?: string) => numberKind({ type, inputMode, letters });

describe("number fields take no letters", () => {
  it("knows a number field and a phone field by the browser's own marks", () => {
    expect([f("number"), f("text", "decimal"), f("text", "numeric")]).toEqual(["number", "number", "number"]);
    expect([f("tel"), f("text", "tel")]).toEqual(["phone", "phone"]);
    expect([f("text"), f("email", "email"), f("search")]).toEqual([null, null, null]);
    expect(f("text", "numeric", "ok")).toBeNull();
  });

  it("refuses letters, the e a browser allows, and other scripts", () => {
    for (const c of ["a", "Z", "e", "E", "ક", "ह", "@", "#"]) expect(takes("number", c)).toBe(false);
    for (const c of ["0", "9", ".", ",", "-", "+", " ", "%"]) expect(takes("number", c)).toBe(true);
    expect(takes("phone", "x")).toBe(false);
    expect(takes("phone", "+91 (79) 2222-0000")).toBe(true);
  });

  it("takes a pasted amount without its rupee sign, and never cuts words off one", () => {
    expect(cleanPaste("number", "Rs. 5,000/-")).toBe("5,000");
    expect(cleanPaste("number", "₹ 12,50,000.50")).toBe("12,50,000.50");
    expect(cleanPaste("number", "INR 700")).toBe("700");
    for (const t of ["5 lakh", "2.5 Cr", "1E+07", "five"]) expect(cleanPaste("number", t)).toBeNull();
    expect(cleanPaste("phone", "98250 00000 ext 4")).toBeNull();
  });
});
