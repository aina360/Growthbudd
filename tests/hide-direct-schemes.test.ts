/**
 * Direct plans left out of one firm's Scheme Master (2026-12-11, Ahpal Financial
 * Services): the rule, the way the two firm rules combine, the flag and the
 * migration that switches it on.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { FEATURE_FLAGS } from "@/config/feature-flags";
import {
  HIDE_DIRECT_FLAG, HIDE_DIRECT_REFUSAL, isDirectScheme, schemeRulesMasterSql, schemeRulesRefusal,
} from "@/lib/schemes/regular-growth";

const text = (q: ReturnType<typeof schemeRulesMasterSql>) => (q ? new PgDialect().sqlToQuery(q).sql : "");

describe("what counts as a Direct plan", () => {
  it("a stored plan wins, else the name", () => {
    expect(isDirectScheme({ schemeName: "HDFC Flexi Cap Fund - Direct Plan - Growth" })).toBe(true);
    expect(isDirectScheme({ schemeName: "Quant Small Cap Fund - Growth", plan: "direct" })).toBe(true);
    expect(isDirectScheme({ schemeName: "Quant Small Cap Fund - Direct", plan: "regular" })).toBe(false);
    expect(isDirectScheme({ schemeName: "SBI Bluechip Fund - Regular Plan - IDCW" })).toBe(false);
    expect(isDirectScheme({ schemeName: "SBI Gold ETF" })).toBe(false);
  });
});

describe("the firm's rules", () => {
  it("add nothing when both are off", () => {
    expect(schemeRulesMasterSql({ regularGrowth: false, hideDirect: false })).toBeUndefined();
    expect(schemeRulesRefusal({ regularGrowth: false, hideDirect: false }, { schemeName: "X - Direct" })).toBeNull();
  });

  it("hide-direct alone filters on the plan and the name, not on IDCW or ETFs", () => {
    const q = text(schemeRulesMasterSql({ regularGrowth: false, hideDirect: true }, "s"));
    expect(q).toContain("s.plan");
    expect(q).not.toMatch(/idcw|etf/i);
  });

  it("both on = both conditions", () => {
    const q = text(schemeRulesMasterSql({ regularGrowth: true, hideDirect: true }, "s"));
    expect(q).toContain(" AND ");
  });

  it("refuses a Direct scheme only when the firm hides them", () => {
    const direct = { schemeName: "Fund - Direct Plan - Growth" };
    expect(schemeRulesRefusal({ regularGrowth: false, hideDirect: true }, direct)).toBe(HIDE_DIRECT_REFUSAL);
    expect(schemeRulesRefusal({ regularGrowth: false, hideDirect: true }, { schemeName: "Fund - Regular - IDCW" })).toBeNull();
  });
});

describe("the firm switch", () => {
  it("is a registered flag", () => {
    expect(FEATURE_FLAGS.some((f) => f.key === HIDE_DIRECT_FLAG)).toBe(true);
  });

  it("is switched on by migration for ARN-320014 alone, without touching schemes", () => {
    const sql = readFileSync(join(__dirname, "..", "drizzle", "migrations", "0343_hide_direct_schemes_ahpal.sql"), "utf8");
    expect(sql).toContain("= '320014'");
    expect(sql).toContain(`"${HIDE_DIRECT_FLAG}": true`);
    expect(sql).toContain("app.is_platform_admin");
    expect(sql).not.toMatch(/scheme_master/);
  });
});
