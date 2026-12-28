/**
 * Settings → Company master — the rules and the seeded list. Nothing here needs
 * a database (tests/product-companies-db.test.ts does).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MASTER_SEEDS } from "@/lib/masters/seeds";
import { CompanyBody, GENERAL_COMPANIES, sectionsForType } from "@/lib/product-companies/entry";

describe("a company", () => {
  it("needs a name and a section, and tidies the spaces", () => {
    expect(CompanyBody.parse({ name: "  Star   Health ", section: "general" })).toEqual({ name: "Star Health", section: "general" });
    expect(CompanyBody.safeParse({ name: "   ", section: "life" }).success).toBe(false);
    expect(CompanyBody.safeParse({ name: "LIC", section: "" }).success).toBe(false);
  });

  it("is offered by the Type of Company chosen", () => {
    expect(sectionsForType("life")).toEqual(["life"]);
    expect(sectionsForType("general")).toEqual(["general"]);
    expect(sectionsForType("fixed_deposits")).toEqual(["fixed_deposits"]);
    expect(sectionsForType("both")).toEqual(["life", "general"]);
    expect(sectionsForType("")).toEqual([]);
  });
});

describe("the General Insurance list", () => {
  it("is given to new firms, and the same to firms already here", () => {
    const seeds = MASTER_SEEDS.company_general;
    expect(seeds.map((s) => s.label)).toEqual(GENERAL_COMPANIES);
    expect(new Set(seeds.map((s) => s.key)).size).toBe(GENERAL_COMPANIES.length);

    const migration = readFileSync("drizzle/migrations/0426_company_master_general_insurers.sql", "utf8");
    for (const s of seeds) expect(migration).toContain(`('${s.key}', '${s.label}',`);
    expect(migration.match(/^ {3}\('/gm)).toHaveLength(seeds.length);
  });
});
