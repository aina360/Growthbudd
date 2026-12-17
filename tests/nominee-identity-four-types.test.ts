/**
 * Khushi Wealth's Identity Type list (2026-12-16): four kinds, no Voter ID, on
 * the same Identity Number layout Shah Financial Services uses.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FEATURE_FLAGS } from "@/config/feature-flags";
import { NomineeSchema } from "@/lib/investors/nominee";
import { NOMINEE_FOUR_ID_TYPES_FLAG, NOMINEE_IDENTITY_FLAG, nomineeIdTypes } from "@/lib/investors/nominee-identity";

describe("nominee identity type, the four-kind list", () => {
  it("offers Khushi's four in order, and leaves the other list as it was", () => {
    expect(nomineeIdTypes(true)).toEqual(["PAN Card", "Passport", "Driving Licence", "Aadhaar Card"]);
    expect(nomineeIdTypes(false)).toEqual(["Aadhaar Card", "PAN Card", "Passport", "Voter ID", "Driving License"]);
  });

  it("saves every kind offered", () => {
    for (const idType of nomineeIdTypes(true)) expect(NomineeSchema.safeParse({ name: "A", idType }).success).toBe(true);
  });

  it("keeps the app's copy of the list the same", () => {
    const app = readFileSync(join(__dirname, "..", "mobile", "src", "features", "investors", "client-form.ts"), "utf8");
    expect(app).toContain(`"${NOMINEE_FOUR_ID_TYPES_FLAG}"`);
    expect(app).toContain(`[${nomineeIdTypes(true).map((t) => `"${t}"`).join(", ")}]`);
  });

  it("is switched on by migration for ARN-195636 alone, with the layout", () => {
    expect(FEATURE_FLAGS.some((f) => f.key === NOMINEE_FOUR_ID_TYPES_FLAG)).toBe(true);
    const sql = readFileSync(join(__dirname, "..", "drizzle", "migrations", "0368_nominee_identity_khushi.sql"), "utf8");
    expect(sql).toContain("= '195636'");
    expect(sql).toContain(`"${NOMINEE_IDENTITY_FLAG}": true`);
    expect(sql).toContain(`"${NOMINEE_FOUR_ID_TYPES_FLAG}": true`);
  });
});
