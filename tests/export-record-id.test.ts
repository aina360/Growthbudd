/**
 * Every Excel and CSV export starts with the record's id ("Record ID"), whatever
 * fields were picked. The DB part runs each module's id over its own FROM.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";

vi.hoisted(() => {
  if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
});

describe("Record ID in exports", () => {
  it("every module says where its record's id is", async () => {
    const { EXPORT_MODULES } = await import("@/lib/export/registry");
    for (const mod of Object.values(EXPORT_MODULES)) expect(mod.recordId, mod.key).toBeDefined();
  });

  it("is put first in the file, and left off the PDF report", () => {
    const run = readFileSync(join(__dirname, "..", "src/lib/export/run.ts"), "utf8");
    expect(run).toContain('pdf ? picked : [{ key: "record_id", label: "Record ID", sql: mod.recordId }, ...picked]');
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL)("Record ID against the database", () => {
  it("is a real column in every module", async () => {
    const { EXPORT_MODULES } = await import("@/lib/export/registry");
    const { db } = await import("@/db/client");
    for (const mod of Object.values(EXPORT_MODULES)) {
      await expect(db.execute(sql`SELECT ${mod.recordId} AS id FROM ${mod.from} WHERE FALSE`), mod.key).resolves.toBeDefined();
    }
  });
});
