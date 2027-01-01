import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FEATURE_FLAGS } from "@/config/feature-flags";
import { SIF_REQUESTS_FLAG, requestTypesFor, withSifRequests } from "@/lib/tasks/request-types";

const keys = (l: { key: string }[]) => l.map((r) => r.key);

describe("SIF requests on the Financial list", () => {
  const usual = requestTypesFor("financial");

  it("adds SIF and SIF Redemption only with the switch", () => {
    expect(withSifRequests(usual, "financial", false)).toEqual(usual);
    expect(keys(withSifRequests(usual, "financial", true))).toEqual([...keys(usual), "fn_sif", "fn_sif_redemption"]);
  });

  it("never lists them twice, nor outside the Financial list", () => {
    const extra = requestTypesFor("financial", false, false, true);
    expect(withSifRequests(extra, "financial", true)).toEqual(extra);
    expect(withSifRequests(requestTypesFor("non_financial"), "non_financial", true)).toEqual(requestTypesFor("non_financial"));
  });

  it("is a known switch, turned on for Shah with IDCW back and Direct still out", () => {
    expect(FEATURE_FLAGS.some((f) => f.key === SIF_REQUESTS_FLAG)).toBe(true);
    const sql = readFileSync(join(__dirname, "..", "drizzle", "migrations", "0483_shah_idcw_and_sif.sql"), "utf8");
    expect(sql).toContain('{"regularGrowthSchemesOnly": false, "hideDirectSchemes": true, "taskSifRequests": true, "sifSchemes": true}');
    expect(sql).toContain("= '173086'");
  });
});
