/**
 * SIF strategies in the Scheme Master (2026-12-18, Akshar Invest): AMFI's SIF_NAVAll.txt is
 * read into the firm's own Scheme Master, never the shared NAV list.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isSifCode, parseSifFeed, sifForRules, SIF_SCHEMES_FLAG } from "@/lib/schemes/sif";
import { parseNavAll } from "@/lib/finance/nav-feed";
import { FEATURE_FLAGS } from "@/config/feature-flags";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

// The shape of AMFI's file on 17 Dec 2026 (CRLF, a blank-ish line between blocks).
const FEED = [
  "Scheme Code;ISIN Div Payout/ ISIN Growth;ISIN Div Reinvestment;Scheme Name;Plan;Option;Net Asset Value;Date",
  " ",
  "Open Ended Schemes(Equity Oriented Investment Strategies - Equity Ex-Top 100 Long-Short Fund)",
  " ",
  "Altiva SIF",
  " ",
  "SIF-120;INF754K30094;-;Altiva Equity Ex- Top 100 Long - Short Fund;Direct Plan;Growth;10.9020;17-Dec-2026",
  "SIF-121;INF754K30102;INF754K30110;Altiva Equity Ex- Top 100 Long - Short Fund;Direct Plan;IDCW;10.9022;17-Dec-2026",
  "SIF-122;INF754K30136;-;Altiva Equity Ex- Top 100 Long - Short Fund;Regular Plan;Growth;10.8144;17-Dec-2026",
  "SIF-123;INF754K30144;-;Altiva Equity Ex- Top 100 Long - Short Fund;Regular Plan;IDCW;10.8144;17-Dec-2026",
  " ",
  "iSIF SIF",
  " ",
  "SIF-33;INF109K30042;-;iSIF Equity Ex-Top 100 Long-Short Fund;;;10.36;17-Dec-2026",
  " ",
  "Open Ended Schemes(Equity Oriented Investment Strategies - Equity Long-Short Fund)",
  " ",
  "Magnum SIF",
  " ",
  "SIF-157;INF200K30072;-;Magnum Equity Long Short Fund;Regular Plan;Growth;10.1694;17-Dec-2026",
].join("\r\n");

describe("reading AMFI's SIF list", () => {
  const recs = parseSifFeed(FEED);

  it("reads every strategy with its AMC, category, NAV and date", () => {
    expect(recs).toHaveLength(6);
    const a = recs[0];
    expect(a.schemeCode).toBe("SIF-120");
    expect(a.amcName).toBe("Altiva SIF");
    expect(a.schemeType).toBe("Open Ended");
    expect(a.schemeCategory).toBe("Equity Oriented Investment Strategies - Equity Ex-Top 100 Long-Short Fund");
    expect(a.nav).toBeCloseTo(10.902, 4);
    expect(a.navDate).toBe("2026-12-17");
    expect(recs[5].schemeCategory).toBe("Equity Oriented Investment Strategies - Equity Long-Short Fund");
  });

  it("names a row with its plan and option, and copes with blank ones", () => {
    expect(recs[2].schemeName).toBe("Altiva Equity Ex- Top 100 Long - Short Fund - Regular Plan - Growth");
    expect(recs[4].schemeName).toBe("iSIF Equity Ex-Top 100 Long-Short Fund");
  });

  it("knows a SIF code from a mutual fund's", () => {
    expect(isSifCode("SIF-120")).toBe(true);
    expect(isSifCode("119551")).toBe(false);
    expect(isSifCode("SIF-")).toBe(false);
  });

  it("leaves the ordinary AMFI list as it was", () => {
    const plain = ["Scheme Code;ISIN Div Payout/ ISIN Growth;ISIN Div Reinvestment;Scheme Name;Net Asset Value;Date", "Open Ended Schemes(Equity Scheme - Flexi Cap Fund)", "Some Mutual Fund",
      "119551;INF209K01YM2;INF209K01YN0;Some Flexi Cap Fund - Growth;1834.56;30-May-2026"].join("\n");
    const out = parseNavAll(plain);
    expect(out).toHaveLength(1);
    expect(out[0].schemeCode).toBe("119551");
    expect(parseSifFeed(plain)).toHaveLength(0);
  });

  it("applies the firm's scheme rules: Direct plans out when the firm leaves them out", () => {
    const kept = sifForRules(recs, { regularGrowth: false, hideDirect: true });
    expect(kept.map((r) => r.schemeCode)).toEqual(["SIF-122", "SIF-123", "SIF-33", "SIF-157"]);
    expect(sifForRules(recs, { regularGrowth: false, hideDirect: false })).toHaveLength(6);
  });
});

describe("the firm switch", () => {
  it("is a registered flag, read by the sync only for a firm that has it", () => {
    expect(FEATURE_FLAGS.some((f) => f.key === SIF_SCHEMES_FLAG)).toBe(true);
    const route = read("src/app/api/schemes/sync/route.ts");
    expect(route).toContain("await sifSchemesOn(session)");
    // The shared NAV list is never written with SIF rows.
    expect(read("src/lib/schemes/sif.ts")).not.toMatch(/INSERT INTO scheme_nav/);
  });

  it("is switched on by migration for ARN-110756 alone, writing no schemes", () => {
    const sql = read("drizzle/migrations/0383_sif_schemes_akshar.sql");
    expect(sql).toContain("= '110756'");
    expect(sql).toContain(`"${SIF_SCHEMES_FLAG}": true`);
    expect(sql).toContain("app.is_platform_admin");
    expect(sql).not.toMatch(/INSERT INTO|scheme_master/);
  });
});
