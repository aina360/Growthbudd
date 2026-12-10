import { describe, expect, it } from "vitest";
import { headerValueText } from "@/lib/custom-fields/header";

describe("a custom field's value in the client header", () => {
  const d = (type: string, options: string[] | null = null) => ({ label: "X", type, options });
  it("says nothing for a blank value", () => {
    expect(headerValueText(d("text"), "")).toBe("");
    expect(headerValueText(d("text"), null)).toBe("");
    expect(headerValueText(d("text"), undefined)).toBe("");
  });
  it("reads each type the way the page would", () => {
    expect(headerValueText(d("text"), " Gold ")).toBe("Gold");
    expect(headerValueText(d("checkbox"), true)).toBe("Yes");
    expect(headerValueText(d("checkbox"), false)).toBe("No");
    expect(headerValueText(d("multiselect"), ["HDFC", "Axis"])).toBe("HDFC, Axis");
    expect(headerValueText(d("date"), "2026-12-10")).toBe("10/12/2026");
    expect(headerValueText(d("currency", ["INR"]), 1250000)).toBe("₹12,50,000");
    expect(headerValueText(d("number"), 5000)).toBe("5,000");
  });
});
