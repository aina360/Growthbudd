import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { INTERRUPTED_MESSAGE, MAX_STORED_ROWS, STALE_AFTER_MS, failureMessage, isActive, isStale, trimResult } from "@/lib/imports/zoho/ff33/jobs-core";

describe("FF33 background load jobs — pure rules", () => {
  it("queued and running are active; done and failed are not", () => {
    expect(isActive("queued")).toBe(true);
    expect(isActive("running")).toBe(true);
    expect(isActive("done")).toBe(false);
    expect(isActive("failed")).toBe(false);
  });

  it("a running job is stale only after its heartbeat has been silent past the limit", () => {
    const now = new Date("2026-12-23T10:00:00Z");
    expect(isStale(null, now)).toBe(false);
    expect(isStale(new Date(now.getTime() - STALE_AFTER_MS + 1000), now)).toBe(false);
    expect(isStale(new Date(now.getTime() - STALE_AFTER_MS - 1000), now)).toBe(true);
  });

  it("a failure always has a message the screen can show", () => {
    expect(failureMessage(new Error("duplicate key value\nviolates constraint"))).toBe("duplicate key value violates constraint");
    expect(failureMessage("plain text")).toBe("plain text");
    expect(failureMessage(new Error(""))).toMatch(/no message/);
    expect(failureMessage(undefined)).toMatch(/no message/);
    expect(failureMessage(new Error("x".repeat(5000))).length).toBe(2000);
    expect(INTERRUPTED_MESSAGE).toMatch(/safe to run again/);
  });

  it("a stored result drops the importer's raw answer and cuts long row lists while saying so", () => {
    const rows = Array.from({ length: MAX_STORED_ROWS + 50 }, (_, i) => ({ ref: `row ${i}`, name: "n", reason: "r" }));
    const out = trimResult({ detail: { huge: true }, skippedRows: rows, warningRows: rows.slice(0, 3), notes: ["a"] });
    expect(out.detail).toBeUndefined();
    expect(out.skippedRows).toHaveLength(MAX_STORED_ROWS);
    expect(out.warningRows).toHaveLength(3);
    expect(out.truncated).toEqual([`skippedRows: first ${MAX_STORED_ROWS} of ${MAX_STORED_ROWS + 50}`]);
    expect(trimResult({ notes: [] }).truncated).toBeUndefined();
  });

  it("the load route only queues: it never calls the loader itself", () => {
    const route = readFileSync("src/app/api/imports/zoho/ff33/load/route.ts", "utf8");
    expect(route).toContain("enqueueLoad");
    expect(route).not.toMatch(/\bloadFf33\(/);
    expect(route).toContain("202");
  });

  it("the worker runs jobs through loadFf33 and keeps the error with the job", () => {
    const jobs = readFileSync("src/lib/imports/zoho/ff33/jobs.ts", "utf8");
    expect(jobs).toMatch(/loadFf33\(/);
    expect(jobs).toContain("state = 'failed', error = ${failureMessage(err)}");
    expect(jobs).toContain("FOR UPDATE SKIP LOCKED");
  });

  it("the migration has RLS on the jobs table", () => {
    const sql = readFileSync("drizzle/migrations/0400_zoho_load_jobs.sql", "utf8");
    expect(sql).toContain("ENABLE ROW LEVEL SECURITY");
    expect(sql).toContain("FORCE ROW LEVEL SECURITY");
    expect(sql).toContain("tenant_isolation");
  });
});
