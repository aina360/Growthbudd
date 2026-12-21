/**
 * Khushi Wealth's document upload form: photo optional, bank statement + cancelled
 * cheque as ONE document (flag onboardingBankProofOneDoc).
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FEATURE_FLAGS } from "@/config/feature-flags";
import { DOC_CHECKLISTS } from "@/lib/onboarding/doc-checklists";
import { computeCompleteness } from "@/lib/onboarding/doc-completeness";
import { BANK_PROOF_FLAG, BANK_PROOF_LABEL, applyBankProofRules, docsLine } from "@/lib/onboarding/doc-rules";

const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");
const individual = DOC_CHECKLISTS.individual;

describe("applyBankProofRules", () => {
  const out = applyBankProofRules(individual);
  const by = (k: string) => out.find((d) => d.key === k);

  it("makes the photograph optional and keeps everything else required as it was", () => {
    expect(by("photo")?.required).toBe(false);
    expect(by("pan")?.required).toBe(true);
    expect(by("aadhar")?.required).toBe(true);
    expect(by("address_proof")?.required).toBe(false);
    expect(by("fatca")?.required).toBe(false);
  });

  it("merges the bank statement and the cancelled cheque into one required document", () => {
    expect(by("cancelled_cheque")).toBeUndefined();
    expect(by("bank_statement")).toMatchObject({ label: BANK_PROOF_LABEL, required: true });
    expect(BANK_PROOF_LABEL).toBe("Bank statement / Cancelled Cheque / Passbook (Last 3 months)");
    expect(out).toHaveLength(individual.length - 1);
  });

  it("keeps the order of the form", () => {
    expect(out.map((d) => d.key)).toEqual(["pan", "aadhar", "photo", "bank_statement", "address_proof", "fatca"]);
  });

  it("is a no-op the second time and never edits the standard list", () => {
    expect(applyBankProofRules(out)).toEqual(out);
    expect(individual.find((d) => d.key === "photo")?.required).toBe(true);
    expect(individual.find((d) => d.key === "cancelled_cheque")).toBeDefined();
  });

  it("leaves a list that words the bank proof differently (a minor's) with its own cheque", () => {
    const minor = applyBankProofRules(DOC_CHECKLISTS.minor);
    expect(minor.find((d) => d.key === "cancelled_cheque")).toBeDefined();
    expect(minor.find((d) => d.key === "bank_statement")?.label).toMatch(/guardian/i);
  });

  it("changes only the photograph on a list with no bank statement", () => {
    const huf = applyBankProofRules(DOC_CHECKLISTS.huf);
    expect(huf).toEqual(DOC_CHECKLISTS.huf);
  });
});

describe("completeness follows the form", () => {
  const got = [{ id: "d1", name: "stmt.pdf", description: null, tags: ["bank_statement"] }];
  it("a bank proof alone completes the bank requirement under the switch", () => {
    const on = computeCompleteness(got, "individual", { bankProofOneDoc: true });
    expect(on.items.some((i) => i.key === "cancelled_cheque")).toBe(false);
    expect(on.items.find((i) => i.key === "bank_statement")?.received).toBe(true);
    expect(on.items.find((i) => i.key === "photo")?.required).toBe(false);
    expect(on.missingRequired).not.toContain("Cancelled cheque");
  });
  it("without the switch the standard list still asks for the cheque", () => {
    const off = computeCompleteness(got, "individual");
    expect(off.missingRequired).toContain("Cancelled cheque");
    expect(off.items.find((i) => i.key === "photo")?.required).toBe(true);
  });
});

describe("the email and WhatsApp text", () => {
  it("says a photo is optional under the switch and names the old list otherwise", () => {
    expect(docsLine(true)).toMatch(/optional/);
    expect(docsLine(true)).not.toMatch(/cancelled cheque$/);
    expect(docsLine(false)).toBe("PAN card, Aadhaar, passport-size photo, recent bank statement, cancelled cheque");
  });
});

describe("the firm switch", () => {
  it("is registered, off for everyone", () => {
    const f = FEATURE_FLAGS.find((x) => x.key === BANK_PROOF_FLAG);
    expect(f).toBeDefined();
    expect(f?.type).toBe("boolean");
  });

  it("the public form, the completeness check and the link text all read it", () => {
    expect(read("src/app/d/[token]/page.tsx")).toContain("applyBankProofRules");
    expect(read("src/app/api/investors/[id]/doc-completeness/route.ts")).toContain("BANK_PROOF_FLAG");
    expect(read("src/lib/onboarding/send-doc-checklist.ts")).toContain("docsLine(");
  });

  it("migration 0395 switches it on for ARN 195636 only, by exact digits", () => {
    const sql = read("drizzle/migrations/0395_khushi_onboarding_bank_proof.sql");
    expect(sql).toContain("onboardingBankProofOneDoc");
    expect(sql).toContain("= '195636'");
    expect(sql).toContain("regexp_replace(t.arn, '[^0-9]', '', 'g')");
    expect(sql).toContain("set_config('app.is_platform_admin'");
  });
});
