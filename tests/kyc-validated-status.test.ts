/**
 * "Validated" is a KYC status of its own beside "Verified" (2026-12-10). It can be picked on the
 * client forms, accepted by the APIs and import, and counts as KYC done everywhere Verified does.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isKycDone, KYC_DONE_STATUSES } from "@/lib/kyc/status";

const read = (p: string) => readFileSync(join(__dirname, "..", p), "utf8");

describe("KYC done", () => {
  it("is verified or validated, nothing else", () => {
    expect([...KYC_DONE_STATUSES]).toEqual(["verified", "validated"]);
    expect(isKycDone("verified")).toBe(true);
    expect(isKycDone("validated")).toBe(true);
    for (const s of ["pending", "registered", "hold", "rejected", "expired", "re_kyc_required", "", null, undefined]) {
      expect(isKycDone(s as string | null | undefined)).toBe(false);
    }
  });
});

describe("Validated is offered and accepted", () => {
  it("is in the column's allowed values and both client APIs", () => {
    expect(read("src/db/schema/investors.ts")).toContain('"validated", // KYC validated');
    expect(read("src/app/api/investors/[id]/route.ts")).toMatch(/"verified",\s+"validated",\s+"hold"/);
    expect(read("src/app/api/investors/route.ts")).toContain('"verified", "validated", "hold"');
    expect(read("src/app/api/investors/import/commit/route.ts").match(/"verified", "validated", "hold"/g)).toHaveLength(2);
  });

  it("is in every dropdown that lists the KYC statuses", () => {
    expect(read("src/app/dashboard/investors/new/page.tsx")).toContain('{ value: "validated", label: "Validated" }');
    expect(read("src/components/investors/ClientDetailsForm.tsx")).toContain('"verified", "validated", "hold"');
    expect(read("src/components/investors/OnboardingWizard.tsx")).toContain('["validated", "Validated"]');
    expect(read("src/app/dashboard/investors/page.tsx")).toContain('{ value: "validated", label: "Validated" }');
  });
});

describe("Validated counts as KYC done wherever Verified does", () => {
  it("no screen or count tests for 'verified' on its own", () => {
    const files = [
      "src/app/dashboard/families/[id]/page.tsx",
      "src/app/dashboard/investors/[id]/page.tsx",
      "src/components/families/FamilyTreeVisualizer.tsx",
      "src/components/investors/FamilySnapshot.tsx",
      "src/components/investors/InvestorSidePeek.tsx",
      "src/lib/families/health.ts",
      "src/lib/opportunities/journey.ts",
    ];
    for (const f of files) {
      const src = read(f);
      expect(src, f).toContain("isKycDone(");
      expect(src, f).not.toMatch(/kyc_?[sS]tatus\s*(===|!==)\s*"verified"/);
    }
    for (const f of ["src/app/api/families/route.ts", "src/app/api/reports/data-hygiene/route.ts", "src/app/dashboard/reports/kyc-tracker/page.tsx", "src/lib/kyc/refresh.ts"]) {
      expect(read(f), f).toContain("'verified','validated'");
    }
    for (const f of ["src/lib/ai/assistant/tools.ts", "src/lib/ai/firm-snapshot.ts", "src/app/api/ai/ask/route.ts"]) {
      expect(read(f), f).not.toContain("NOT IN ('verified','registered')");
    }
  });

  it("the lead journey never rewrites a Validated client to Verified", () => {
    expect(read("src/app/api/leads/[id]/blueprint/advance/route.ts")).toContain("AND kyc_status NOT IN ('verified', 'validated')");
  });
});
