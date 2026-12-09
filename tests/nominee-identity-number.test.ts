/**
 * Nominee form for a firm on the Identity Number layout (2026-12-02, Shah
 * Financial Services): the words, the flag and the migration that switches it on.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { NOMINEE_IDENTITY_FLAG, nomineeWords } from "@/lib/investors/nominee-identity";
import { FEATURE_FLAGS } from "@/config/feature-flags";

describe("nominee identity layout", () => {
  it("renames the PAN fields only for a firm on the layout", () => {
    expect(nomineeWords(true)).toMatchObject({ idLabel: "Identity Number", docLabel: "Document Upload" });
    expect(nomineeWords(false)).toMatchObject({ idLabel: "PAN no", docLabel: "PAN document", docButton: "Upload PAN" });
  });

  it("is a registered flag", () => {
    expect(FEATURE_FLAGS.some((f) => f.key === NOMINEE_IDENTITY_FLAG)).toBe(true);
  });

  it("is switched on by migration for ARN-173086 alone", () => {
    const sql = readFileSync(join(__dirname, "..", "drizzle", "migrations", "0309_nominee_identity_number_shah.sql"), "utf8");
    expect(sql).toContain("= '173086'");
    expect(sql).toContain(`"${NOMINEE_IDENTITY_FLAG}": true`);
  });
});

describe("nominee identity type", () => {
  it("offers the five kinds and accepts only those", async () => {
    const { NOMINEE_ID_TYPES } = await import("@/lib/investors/nominee-identity");
    const { NomineeSchema } = await import("@/lib/investors/nominee");
    expect([...NOMINEE_ID_TYPES]).toEqual(["Aadhaar Card", "PAN Card", "Passport", "Voter ID", "Driving License"]);
    expect(NomineeSchema.safeParse({ name: "A", idType: "Passport" }).success).toBe(true);
    expect(NomineeSchema.safeParse({ name: "A", idType: "" }).success).toBe(true);
    expect(NomineeSchema.safeParse({ name: "A", idType: "Library Card" }).success).toBe(false);
  });
});
