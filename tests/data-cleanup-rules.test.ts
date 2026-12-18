import { describe, expect, it } from "vitest";
import { cleanCity, cleanEmail, cleanName, cleanPhone, cleanState, isFix, isFlag } from "@/lib/data-cleanup/rules";

const fix = (s: ReturnType<typeof cleanEmail>) => (isFix(s) ? s.fix : null);

describe("cleanEmail", () => {
  it("lower-cases and trims", () => {
    expect(fix(cleanEmail("  Nimesh.Shah@Gmail.com "))).toBe("nimesh.shah@gmail.com");
  });
  it("fixes known provider misspellings", () => {
    expect(fix(cleanEmail("ravi@gmial.com"))).toBe("ravi@gmail.com");
    expect(fix(cleanEmail("ravi@gmail.con"))).toBe("ravi@gmail.com");
    expect(fix(cleanEmail("ravi@redifmail.com"))).toBe("rediffmail.com".replace(/^/, "ravi@"));
  });
  it("leaves a good address alone", () => {
    expect(cleanEmail("ravi@example.co.in")).toBeNull();
    expect(cleanEmail("ravi.k@firm.in")).toBeNull();
  });
  it("flags what it cannot fix", () => {
    expect(isFlag(cleanEmail("ravi at gmail"))).toBe(true);
    expect(isFlag(cleanEmail("na@na.com"))).toBe(true);
    expect(isFlag(cleanEmail("a@x.com, b@y.com"))).toBe(true);
  });
  it("ignores blanks", () => {
    expect(cleanEmail(null)).toBeNull();
    expect(cleanEmail("  ")).toBeNull();
  });
});

describe("cleanPhone", () => {
  it("reduces Indian numbers to ten digits", () => {
    expect(fix(cleanPhone("+91 98250 11111"))).toBe("9825011111");
    expect(fix(cleanPhone("919825011111"))).toBe("9825011111");
    expect(fix(cleanPhone("09825011111"))).toBe("9825011111");
    expect(fix(cleanPhone("98250-11111"))).toBe("9825011111");
  });
  it("leaves a clean mobile alone", () => {
    expect(cleanPhone("9825011111")).toBeNull();
    expect(cleanPhone("+919825011111")).toBeNull();
  });
  it("keeps foreign numbers with their country code", () => {
    expect(fix(cleanPhone("+1 (415) 555-0100"))).toBe("+14155550100");
    expect(cleanPhone("+14155550100")).toBeNull();
  });
  it("flags placeholders, landlines, short and double numbers", () => {
    expect(isFlag(cleanPhone("9999999999"))).toBe(true);
    expect(isFlag(cleanPhone("0261 2345678"))).toBe(true); // landline after the 0
    expect(isFlag(cleanPhone("98250"))).toBe(true);
    expect(isFlag(cleanPhone("9825011111 / 9825022222"))).toBe(true);
  });
});

describe("cleanName", () => {
  it("writes ALL CAPS and all lower names normally", () => {
    expect(fix(cleanName("NIMESH C SHAH"))).toBe("Nimesh C Shah");
    expect(fix(cleanName("ravi kumar"))).toBe("Ravi Kumar");
    expect(fix(cleanName("MR. A.K. D'SOUZA"))).toBe("Mr. A.K. D'Souza");
    expect(fix(cleanName("RAMESH PATEL HUF"))).toBe("Ramesh Patel HUF");
    expect(fix(cleanName("NK SHAH"))).toBe("NK Shah");
  });
  it("leaves a mixed-case name as typed", () => {
    expect(cleanName("Ravi McDonald")).toBeNull();
  });
  it("only tidies spaces in an organisation's name", () => {
    expect(fix(cleanName("HDFC  BANK LTD", false))).toBe("HDFC BANK LTD");
    expect(cleanName("HDFC BANK LTD", false)).toBeNull();
  });
  it("flags digits", () => {
    expect(isFlag(cleanName("Ravi 2"))).toBe(true);
  });
});

describe("cleanState / cleanCity", () => {
  it("names states from abbreviations and misspellings", () => {
    expect(fix(cleanState("GJ"))).toBe("Gujarat");
    expect(fix(cleanState("MAHARASTRA"))).toBe("Maharashtra");
    expect(fix(cleanState("tamilnadu"))).toBe("Tamil Nadu");
    expect(fix(cleanState("Orissa"))).toBe("Odisha");
    expect(cleanState("Gujarat")).toBeNull();
  });
  it("fixes city case and known misspellings", () => {
    expect(fix(cleanCity("SURAT"))).toBe("Surat");
    expect(fix(cleanCity("Ahmedbad"))).toBe("Ahmedabad");
    expect(cleanCity("Surat")).toBeNull();
  });
});
