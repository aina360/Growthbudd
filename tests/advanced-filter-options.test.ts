/**
 * The Advanced filter's dropdown values (lib/filter/options.ts) must stay cheap
 * on a big book: on 2026-12-11 a per-row name lookup over We Care's 45,000
 * tasks outran the database's time limit and took their Tasks page down.
 */
import { describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { CATALOGS } from "@/lib/filter/catalog";
import { loadAdvancedFilterOptions, lookupParts } from "@/lib/filter/options";

const text = (q: any) => new PgDialect().sqlToQuery(q).sql;

describe("names are looked up once per list, never once per row", () => {
  it("splits a lookup through the row's own id", () => {
    expect(lookupParts("(SELECT b.name FROM users u JOIN branches b ON b.id = u.branch_id WHERE u.id = tk.assignee_id)", "tk")).toEqual({
      name: "b.name", from: "users u JOIN branches b ON b.id = u.branch_id", key: "u.id", host: "tk.assignee_id",
    });
    expect(lookupParts("tk.type", "tk")).toBeNull();
    expect(lookupParts("(SELECT b.name FROM branches b WHERE b.id = x.branch_id)", "tk")).toBeNull();
  });

  it("splits every branch and desk name in the catalogs", () => {
    const missed: string[] = [];
    for (const [subject, cat] of Object.entries(CATALOGS)) {
      for (const f of cat.fields) {
        if ((f.key === "branch_name" || f.key === "desk_name" || f.key === "client_branch" || f.key === "raised_by_branch")
          && /^\(SELECT/.test(f.sql) && !lookupParts(f.sql, cat.alias)) missed.push(`${subject}.${f.key}`);
      }
    }
    expect(missed).toEqual([]);
  });

  it("never looks an id up through COALESCE, which row-level security keeps off the index", () => {
    const bad = Object.entries(CATALOGS).flatMap(([s, c]) => c.fields.filter((f) => /\.id = COALESCE\(/.test(f.sql)).map((f) => `${s}.${f.key}`));
    expect(bad).toEqual([]);
  });
});

describe("a slow or failed dropdown never takes the page down", () => {
  it("rolls back to before the query and returns the fixed lists", async () => {
    const ran: string[] = [];
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const tx = {
      execute: async (q: any) => {
        const s = text(q);
        ran.push(s);
        if (/DISTINCT|GROUPING SETS/.test(s)) throw new Error("canceling statement due to statement timeout");
        return { rows: [{ v: "30s" }] };
      },
    };
    const out = await loadAdvancedFilterOptions(tx, "task", "tasks", sql`tasks.title = 'cap-test'`);
    quiet.mockRestore();
    expect(out.status.map((o) => o.value)).toContain("open");
    expect(out.branch_name).toBeUndefined();
    expect(ran.filter((s) => s.startsWith("ROLLBACK TO SAVEPOINT")).length).toBe(ran.filter((s) => s.startsWith("SAVEPOINT")).length);
  });
});

describe("one firm is never shown another firm's values", () => {
  /** A connection inside `firm`'s transaction whose book holds one RM name. */
  const book = (firm: string, rm: string) => {
    const seen = { reads: 0 };
    return {
      seen,
      execute: async (q: any) => {
        const s = text(q);
        if (/current_setting\('app\.tenant_id'/.test(s)) return { rows: [{ v: firm }] };
        if (/GROUPING SETS/.test(s)) return { rows: [] };
        if (/DISTINCT/.test(s)) {
          seen.reads++;
          return { rows: [{ f: "rm_name", v: rm, l: rm }] };
        }
        return { rows: [{ v: "30s" }] };
      },
    };
  };
  // What an owner's Clients page sent on 2026-12-26: the same words for every firm.
  const scope = sql`investors.deleted_at IS NULL AND 'per-firm-test' <> ''`;
  const names = async (tx: any) => (await loadAdvancedFilterOptions(tx, "investor", "investors", scope)).rm_name?.map((o) => o.value);

  it("keeps the lists per firm when the scope names none", async () => {
    const a = book("11111111-1111-4111-8111-111111111111", "Asha of firm A");
    const b = book("22222222-2222-4222-8222-222222222222", "Bina of firm B");
    expect(await names(a)).toEqual(["Asha of firm A"]);
    expect(await names(b)).toEqual(["Bina of firm B"]);
    const reads = a.seen.reads;
    expect(await names(a)).toEqual(["Asha of firm A"]);
    expect(a.seen.reads).toBe(reads); // the same firm is still served from memory
  });

  it("keeps nothing when the transaction names no firm", async () => {
    expect(await names(book("", "Nobody's"))).toEqual(["Nobody's"]);
    expect(await names(book("", "Someone else's"))).toEqual(["Someone else's"]);
  });
});
