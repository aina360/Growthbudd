import { describe, expect, it } from "vitest";
import { COUNTRIES, dialOf } from "@/lib/phone/countries";
import { intlDigits, joinPhone, nationalDigits, parsePhone, phoneProblem } from "@/lib/phone";
import { formatPhone } from "@/lib/utils";
import { cleanPhone } from "@/lib/data-cleanup/rules";
import { validMobile } from "@/lib/discovery/checks";
import { toE164 } from "@/lib/comms/adapters/vartify";

describe("dial codes", () => {
  it("has one row per code, and no code begins with another, so a number reads back to one country", () => {
    const codes = COUNTRIES.map((c) => c.dial);
    expect(new Set(codes).size).toBe(codes.length);
    for (const a of codes) for (const b of codes) if (a !== b) expect(b.startsWith(a), `${a} / ${b}`).toBe(false);
    for (const c of COUNTRIES) {
      expect(c.min, c.name).toBeLessThanOrEqual(c.max);
      expect(c.dial.length + c.max, c.name).toBeLessThanOrEqual(15);
      expect(dialOf(c.dial + "5".repeat(c.min))).toBe(c.dial);
    }
  });
});

describe("a mobile number as the CRM stores it", () => {
  it("keeps an Indian number as ten digits and writes any other with + and its code", () => {
    expect(joinPhone("91", "9876543210")).toBe("9876543210");
    expect(joinPhone("971", "501234567")).toBe("+971501234567");
    expect(joinPhone("971", "")).toBe("");
  });

  it("reads every way an Indian number is already on file", () => {
    for (const v of ["9876543210", "+919876543210", "+91 98765-43210", "919876543210", "09876543210", "00919876543210"]) {
      expect(parsePhone(v), v).toEqual({ dial: "91", national: "9876543210" });
    }
  });

  it("reads a foreign number back to its country, and leaves an odd entry as written", () => {
    expect(parsePhone("+971501234567")).toEqual({ dial: "971", national: "501234567" });
    expect(parsePhone("+65 8123 4567")).toEqual({ dial: "65", national: "81234567" });
    for (const v of ["98250 11111 / 98250 22222", "98******10"]) expect(parsePhone(v)).toEqual({ dial: "91", national: v });
  });

  it("types only as many digits as the country has, without a leading 0", () => {
    expect(nationalDigits("91", "098765432109")).toBe("9876543210");
    expect(nationalDigits("91", "919876543210")).toBe("9876543210");
    expect(nationalDigits("971", "050 123 45678")).toBe("501234567");
    expect(nationalDigits("65", "8123456789")).toBe("81234567");
    expect(nationalDigits("225", "0701020304")).toBe("0701020304");
  });

  it("says what is wrong in the country's own terms", () => {
    for (const v of ["", null, "9876543210", "+919876543210", "+971501234567", "+6581234567", "+12015550123"]) expect(phoneProblem(v), String(v)).toBeNull();
    expect(phoneProblem("98765")).toMatch(/10-digit/);
    expect(phoneProblem("1876543210")).toMatch(/6, 7, 8 or 9/);
    expect(phoneProblem("+97150123")).toBe("A mobile number in United Arab Emirates (UAE) has 9 digits after +971");
  });
});

describe("a ten-digit foreign number is never taken for an Indian one", () => {
  const sg = "+6581234567";
  it("dials, shows and cleans it with its own code", () => {
    expect(intlDigits(sg)).toBe("6581234567");
    expect(toE164(sg)).toBe(sg);
    expect(formatPhone(sg)).toBe("+65 81234567");
    expect(cleanPhone(sg)).toBeNull();
    expect(validMobile(sg)).toBe(true);
  });
  it("still adds 91 to an Indian one", () => {
    for (const v of ["9876543210", "09876543210", "+91 98765 43210", "919876543210"]) expect(intlDigits(v), v).toBe("919876543210");
    expect(intlDigits(null)).toBe("");
    expect(formatPhone("9876543210")).toBe("+91 98765 43210");
    expect(validMobile("")).toBe(false);
  });
});
