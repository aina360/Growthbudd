/**
 * A firm whose schemes are Regular Plan, Growth option only (2026-12-04, Shah
 * Financial Services): the rule on AMFI-style names, its SQL twin, the flag and
 * the migration that switches it on.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import pg from "pg";
import { describe, expect, it } from "vitest";
import { isRegularGrowth, regularGrowthMasterSql, REGULAR_GROWTH_FLAG, type SchemeFacts } from "@/lib/schemes/regular-growth";
import { FEATURE_FLAGS } from "@/config/feature-flags";

const KEPT: SchemeFacts[] = [
  { schemeName: "HDFC Flexi Cap Fund - Growth Plan" },
  { schemeName: "SBI Bluechip Fund-REGULAR PLAN-GROWTH" },
  { schemeName: "Aditya Birla Sun Life Frontline Equity Fund -Growth Option - Regular Plan", plan: "regular", option: "growth" },
  { schemeName: "ICICI Prudential Savings Fund - Cumulative" },
  { schemeName: "Kotak Liquid Fund - Reg - Gr" },
  // The sync once stored these as IDCW because of the word "Dividend".
  { schemeName: "ICICI Prudential Dividend Yield Equity Fund - Growth", plan: "regular", option: "idcw_payout" },
  // A fund of funds that holds an ETF is an ordinary scheme.
  { schemeName: "Nippon India Gold ETF Fund of Fund - Growth", category: "Other Scheme - FoF Domestic" },
  // Added by hand: the name says nothing, the Plan and Option do.
  { schemeName: "Bespoke Debt Series 4", plan: "regular", option: "growth" },
];

const LEFT_OUT: SchemeFacts[] = [
  { schemeName: "HDFC Flexi Cap Fund - Growth Option - Direct Plan" },
  { schemeName: "Quant Small Cap Fund - Growth", plan: "direct", option: "growth" },
  { schemeName: "HDFC Flexi Cap Fund - IDCW Plan" },
  { schemeName: "SBI Bluechip Fund - Regular Plan - Dividend Reinvestment" },
  { schemeName: "Franklin India Growth Fund - IDCW Payout", plan: "regular" },
  { schemeName: "Axis Liquid Fund - Regular Plan - Monthly Income Distribution cum Capital Withdrawal" },
  { schemeName: "ICICI Prudential Dividend Yield Equity Fund - IDCW", plan: "regular", option: "idcw_payout" },
  { schemeName: "Some Tax Saver - Regular Plan - Bonus Option" },
  { schemeName: "Old Fund - Regular - Growth", option: "idcw_reinvest" },
  { schemeName: "Nippon India ETF Nifty 50 BeES", category: "Other Scheme - Other ETFs" },
  { schemeName: "SBI Gold ETF - Growth" },
  { schemeName: "Parag Parikh Flexi Cap Fund - Regular Plan" },
];

describe("regular growth rule", () => {
  it("keeps Regular Plan, Growth option schemes", () => {
    expect(KEPT.filter((s) => !isRegularGrowth(s)).map((s) => s.schemeName)).toEqual([]);
  });

  it("leaves out Direct plans, IDCW / dividend / bonus options and listed ETFs", () => {
    expect(LEFT_OUT.filter(isRegularGrowth).map((s) => s.schemeName)).toEqual([]);
  });

  it("writes the word boundaries the way Postgres reads them", () => {
    const { params } = new PgDialect().sqlToQuery(regularGrowthMasterSql("s"));
    expect(params).toContain(String.raw`\m(direct|dir)\M`);
    expect(params).toContain(String.raw`growth|cumulative|\mgr\M`);
    expect(params.some((p) => String(p).includes(String.raw`\b`))).toBe(false);
  });

  it("is a registered flag, switched on by migration for ARN-173086 alone", () => {
    expect(FEATURE_FLAGS.some((f) => f.key === REGULAR_GROWTH_FLAG)).toBe(true);
    const migration = readFileSync(join(__dirname, "..", "drizzle", "migrations", "0311_regular_growth_schemes_shah.sql"), "utf8");
    expect(migration).toContain("= '173086'");
    expect(migration).toContain(`"${REGULAR_GROWTH_FLAG}": true`);
    expect(migration).not.toMatch(/\bDELETE\b/);
  });
});

// The same cases through Postgres, over a VALUES list: no table is read.
describe.skipIf(!process.env.TEST_DATABASE_URL)("regular growth rule in SQL", () => {
  it("agrees with the JS rule on every case", async () => {
    const all = [...KEPT, ...LEFT_OUT];
    const values = sql.join(
      all.map((s) => sql`(${s.schemeName}::text, ${s.plan ?? null}::text, ${s.option ?? null}::text, ${s.category ?? null}::text, NULL::text)`),
      sql`, `,
    );
    const query = new PgDialect().sqlToQuery(sql`
      SELECT s.scheme_name, ${regularGrowthMasterSql("s")} AS kept
        FROM (VALUES ${values}) AS s(scheme_name, plan, "option", category, sub_category)`);

    const client = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
    await client.connect();
    try {
      const { rows } = await client.query(query.sql, query.params as unknown[]);
      expect(rows.map((r) => [r.scheme_name, r.kept])).toEqual(all.map((s) => [s.schemeName, isRegularGrowth(s)]));
    } finally {
      await client.end();
    }
  });
});
