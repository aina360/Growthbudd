/** Akshar Invest (ARN-110756) has Direct plans left out of its Scheme Master (2026-12-18). */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { HIDE_DIRECT_FLAG } from "@/lib/schemes/regular-growth";

describe("Akshar Invest: Direct plans left out", () => {
  it("is switched on by migration for ARN-110756 alone, without touching schemes", () => {
    const sql = readFileSync(join(__dirname, "..", "drizzle", "migrations", "0384_hide_direct_schemes_akshar.sql"), "utf8");
    expect(sql).toContain("= '110756'");
    expect(sql).toContain(`"${HIDE_DIRECT_FLAG}": true`);
    expect(sql).toContain("app.is_platform_admin");
    expect(sql).not.toMatch(/scheme_master/);
    expect(sql).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/);
  });
});
