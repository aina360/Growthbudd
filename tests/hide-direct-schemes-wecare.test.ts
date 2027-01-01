/** We Care (ARN-249212) has Direct plans left out of every scheme search (2027-01-01). */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { HIDE_DIRECT_FLAG } from "@/lib/schemes/regular-growth";

describe("We Care: Direct plans left out", () => {
  it("is switched on by migration for ARN-249212 alone, without touching schemes", () => {
    const sql = readFileSync(join(__dirname, "..", "drizzle", "migrations", "0484_hide_direct_schemes_wecare.sql"), "utf8");
    expect(sql).toContain("= '249212'");
    expect(sql).toContain(`"${HIDE_DIRECT_FLAG}": true`);
    expect(sql).toContain("app.is_platform_admin");
    expect(sql).not.toMatch(/scheme_master/);
    expect(sql).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/);
  });
});
