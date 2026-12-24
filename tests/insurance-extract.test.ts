import { describe, expect, it } from "vitest";
import { toFreq, toPolicyType, structuredToDraft } from "@/lib/insurance/extract/to-draft";
import { cleanPolicyNumber, isServiceEmail, isTollFree, toIso, toMoney, toYears } from "@/lib/insurance/extract/validate";
import { parseInsurancePolicy } from "@/lib/insurance/parse-policy";
import { NF } from "@/lib/insurance/extract/types";

describe("premium frequency as the document prints it", () => {
  it("half-yearly and semi-annual are semi_annual, never annual", () => {
    for (const s of ["Half Yearly", "half-yearly", "Semi Annual", "semi_annual", "Semi-Annually", "6 monthly"]) {
      expect(toFreq(s)).toBe("semi_annual");
    }
  });
  it("reads the other modes", () => {
    expect(toFreq("Quarterly")).toBe("quarterly");
    expect(toFreq("Monthly")).toBe("monthly");
    expect(toFreq("Yearly")).toBe("annual");
    expect(toFreq("Annual")).toBe("annual");
    expect(toFreq("Single Premium")).toBe("single");
    expect(toFreq("")).toBeNull();
  });
});

describe("policy type", () => {
  it("picks the specific word first", () => {
    expect(toPolicyType("Term Life Insurance", "life")).toBe("term");
    expect(toPolicyType("Critical Illness Plan", "health")).toBe("critical_illness");
    expect(toPolicyType("Unit Linked Insurance Plan", "life")).toBe("ulip");
    expect(toPolicyType("Money Back Plan", "life")).toBe("money_back");
    expect(toPolicyType("Family Floater Mediclaim", "health")).toBe("health");
    expect(toPolicyType("Private Car Package", "motor")).toBe("motor");
  });
  it("falls back to the document kind, and an empty or odd string never picks the first enum value", () => {
    expect(toPolicyType("", "life")).toBe("life_other");
    expect(toPolicyType("123", "health")).toBe("health");
    expect(toPolicyType(null, "unknown")).toBeNull();
  });
});

describe("policy number", () => {
  it("keeps the separators insurers print", () => {
    expect(cleanPolicyNumber("2805 2003 1234 5600 000")).toBe("2805 2003 1234 5600 000");
    expect(cleanPolicyNumber("P/11/2024/001234")).toBe("P/11/2024/001234");
    expect(cleanPolicyNumber("OG-24-1234-5678-0000.01")).toBe("OG-24-1234-5678-0000.01");
    expect(cleanPolicyNumber("  HD  123456789 ")).toBe("HD 123456789");
  });
  it("still refuses OCR junk", () => {
    expect(cleanPolicyNumber("Policy No: ###")).toBeNull();
    expect(cleanPolicyNumber("ABC")).toBeNull();
    expect(cleanPolicyNumber("NOTANUMBER")).toBeNull();
    expect(cleanPolicyNumber("12|34|56")).toBeNull();
  });
});

describe("dates", () => {
  it("reads the shapes a policy prints (day first)", () => {
    expect(toIso("05/03/2024")).toBe("2024-03-05");
    expect(toIso("05-03-24")).toBe("2024-03-05");
    expect(toIso("5 Mar 2024")).toBe("2024-03-05");
    expect(toIso("05-Mar-24")).toBe("2024-03-05");
    expect(toIso("5th March, 2024")).toBe("2024-03-05");
    expect(toIso("March 5, 2024")).toBe("2024-03-05");
    expect(toIso("2024-03-05")).toBe("2024-03-05");
    expect(toIso("31/02/2024")).toBeNull();
  });
});

describe("premium is filled as the document prints it", () => {
  const empty = () => ({
    policy: {
      insurer: NF(), planName: NF(), policyNumber: NF(), policyType: NF(), businessType: NF(), sumAssured: NF(),
      annualPremium: NF(), installmentPremium: NF(), premiumFrequency: NF(), commission: NF(), policyStartDate: NF(),
      policyTermYears: NF(), premiumPayingTermYears: NF(), maturityDate: NF(), renewalDate: NF(),
    },
    policyholder: {}, proposer: {}, nominee: {}, agency: {}, receipt: {}, premiumSummary: {},
    insuredMembers: [], sumInsured: [], optionalCovers: [], premiumDetails: [], exclusions: [],
    documentKind: "life", overallConfidence: 1, warnings: [],
  }) as any;
  const f = (value: any) => ({ value, confidence: 1, source: null, page: null });

  it("carries the per-payment figure through untouched", () => {
    const x = empty();
    x.policy.installmentPremium = f(2500);
    x.policy.premiumFrequency = f("Quarterly");
    const d = structuredToDraft(x);
    expect(d.installmentPremium).toBe(2500);
    expect(d.premiumFrequency).toBe("quarterly");
  });

  it("warns when the instalment and the year do not agree", () => {
    const x = empty();
    x.policy.installmentPremium = f(2500);
    x.policy.annualPremium = f(7000);
    x.policy.premiumFrequency = f("Quarterly");
    expect(structuredToDraft(x).warnings.join(" ")).toMatch(/do not match/);
    x.policy.annualPremium = f(10000);
    expect(structuredToDraft(x).warnings.join(" ")).not.toMatch(/do not match/);
  });
});

describe("the basic reader keeps an instalment apart from a year", () => {
  it("'Premium payable' is an instalment, 'Annual premium' is annual", () => {
    const a = parseInsurancePolicy("Policy No: HD123456789\nPremium Payable: Rs. 2,500\nMode: Quarterly\n");
    expect(a.installmentPremium).toBe(2500);
    expect(a.annualPremium).toBeNull();
    const b = parseInsurancePolicy("Policy No: HD123456789\nAnnual Premium: Rs. 10,000\nMode: Quarterly\n");
    expect(b.annualPremium).toBe(10000);
    expect(b.installmentPremium ?? null).toBeNull();
  });
});

describe("values as documents write them", () => {
  it("reads lakh and crore, and only the first figure", () => {
    expect(toMoney("10 Lakh")).toBe(1000000);
    expect(toMoney("Rs. 1.5 Crore")).toBe(15000000);
    expect(toMoney("₹5,00,000/-")).toBe(500000);
    expect(toMoney("500000 / 10 years")).toBe(500000);
  });
  it("a term is a number of years", () => {
    expect(toYears("30 Years")).toBe(30);
    expect(toYears("10 / 10")).toBe(10);
    expect(toYears("12 months")).toBe(1);
    expect(toYears("Up to age 75")).toBeNull();
  });
  it("an insurer's mailbox and helpline are nobody's contact", () => {
    expect(isServiceEmail("customersupport@insurer.com")).toBe(true);
    expect(isServiceEmail("service@insurer.com")).toBe(true);
    expect(isServiceEmail("rajesh.shah@example.com")).toBe(false);
    expect(isTollFree("1800 266 6666")).toBe(true);
  });
});

describe("what is insured decides the type, not a word in the name", () => {
  it("a long-term two-wheeler policy and a home 'Raksha' policy are not term life", () => {
    expect(toPolicyType("Long Term Two Wheeler Policy", "general")).toBe("motor");
    expect(toPolicyType("Bharat Griha Raksha", "general")).toBe("home");
    expect(toPolicyType("Health Protect", "unknown")).toBe("health");
    expect(toPolicyType(null, "life", "Sampoorna Raksha Supreme")).toBe("term");
  });
  it("reads the general covers", () => {
    expect(toPolicyType("Group Health Insurance", "health")).toBe("group_health");
    expect(toPolicyType("Marine Cargo", "general")).toBe("marine");
    expect(toPolicyType("Standard Fire and Special Perils", "general")).toBe("fire");
  });
});

describe("the basic reader puts each value in its own field", () => {
  const life = parseInsurancePolicy(
    [
      "HDFC Life Insurance Company Limited",
      "Plan Name: Click 2 Protect Super",
      "Policy Number: 2345 6789 0012",
      "Name of the Life Assured: Rajesh Shah",
      "Basic Sum Assured: Rs. 1,00,00,000/-",
      "Instalment Premium: Rs. 12,540",
      "Premium Payment Frequency: Half-Yearly",
      "Policy Term: 30 Years",
      "Date of Commencement of Risk: 05/03/2024",
      "Health declaration received at our home branch",
      "Nominee Name: Meena Shah",
      "Relationship of Nominee: Spouse",
      "Mobile No: 9876543210",
      "Customer care email: service@hdfclife.com, toll free 18002666666",
      "Agent Name: Vijay Patel",
      "Agent Mobile: 9123456780",
      "Section 80D is not applicable for financial year 2024-25",
    ].join("\n"),
  );
  it("fills the policy's own figures", () => {
    expect(life.insurer).toBe("HDFC Life");
    expect(life.policyType).toBe("term");
    expect(life.policyNumber).toBe("2345 6789 0012");
    expect(life.sumAssured).toBe(10000000);
    expect(life.installmentPremium).toBe(12540);
    expect(life.premiumFrequency).toBe("semi_annual");
    expect(life.policyTermYears).toBe(30);
    expect(life.policyStartDate).toBe("2024-03-05");
    expect(life.nomineeRelation).toBe("Spouse");
  });
  it("keeps the client's and the agent's contacts apart and invents nothing", () => {
    expect(life.details.mobile).toBe("9876543210");
    expect(life.details.agencyContact).toBe("9123456780");
    expect(life.details.email).toBeUndefined();
    expect(life.details.agencyEmail).toBeUndefined();
    expect(life.details.eightyDAmount).toBeUndefined();
  });
  it("does not read 'LIC' out of the word 'policy'", () => {
    expect(parseInsurancePolicy("Policy Schedule\nPolicy No: AB123456").insurer).toBeNull();
  });
  it("reads a motor schedule's period and vehicle", () => {
    const m = parseInsurancePolicy(
      "Two Wheeler Long Term Package Policy\nPeriod of Insurance: From 12/04/2024 To 11/04/2025\nVehicle Registration No: GJ-01-AB-1234\nIDV (Rs.): 65,000",
    );
    expect(m.policyType).toBe("motor");
    expect(m.policyStartDate).toBe("2024-04-12");
    expect(m.maturityDate).toBe("2025-04-11");
    expect(m.sumAssured).toBe(65000);
    expect(m.details.vehicleRegNo).toBe("GJ01AB1234");
  });
});

describe("the AI draft only carries what the document said", () => {
  const f = (value: unknown) => ({ value, confidence: 1, source: null, page: null });
  const draft = () => {
    const none = NF();
    return {
      documentKind: "motor",
      policy: {
        insurer: none, planName: none, policyNumber: none, policyType: f("Private Car"), businessType: none, sumAssured: none,
        annualPremium: none, installmentPremium: none, premiumFrequency: none, commission: none, policyStartDate: f("2024-04-12"),
        policyTermYears: none, premiumPayingTermYears: f(1), maturityDate: f("2024-04-12"), renewalDate: none,
      },
      cover: { fuelType: f("Petrol"), coverType: f("Package"), roomRentCapInr: f("5000") },
      policyholder: {}, proposer: {}, nominee: {}, agency: {}, receipt: {}, premiumSummary: {},
      insuredMembers: [], sumInsured: [], optionalCovers: [], premiumDetails: [], exclusions: [],
      overallConfidence: 1, warnings: [],
    } as any;
  };
  it("sends no empty table to replace what is on the form", () => {
    const d = structuredToDraft(draft());
    expect(d.details).not.toHaveProperty("insuredMembers");
    expect(d.details).not.toHaveProperty("nominees");
    expect(d.details).not.toHaveProperty("premiumBreakdown");
  });
  it("fills the vehicle's fields only, and drops an expiry that is not after the start", () => {
    const d = structuredToDraft(draft());
    expect(d.details.fuelType).toBe("petrol");
    expect(d.details.coverType).toBe("comprehensive");
    expect(d.details).not.toHaveProperty("roomRentCapInr");
    expect(d.maturityDate).toBeNull();
    expect(d.premiumPayingTermYears).toBeNull();
  });
});
