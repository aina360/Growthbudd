import { describe, expect, it } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { decodeAdvancedFilter, countPredicates, legacyFilterHref } from "@/lib/filter/url-ast";
import { astExistsCondition } from "@/lib/filter/embed";
import { CATALOGS } from "@/lib/filter/catalog";

const pred = (path: string, op: string, value?: unknown, duration?: unknown) => ({
  type: "predicate", field: { kind: "attr", path }, op, ...(value !== undefined ? { value } : {}), ...(duration ? { duration } : {}),
});
const af = (children: unknown[]) => JSON.stringify({ type: "group", op: "AND", children });

describe("advanced filter URL param", () => {
  it("drops unfinished conditions and keeps finished ones", () => {
    const g = decodeAdvancedFilter(af([
      pred("name", "contains", ""),
      pred("aum_total", "gte"),
      pred("segment_tag", "in", []),
      pred("aum_total", "between", [1, ""]),
      pred("segment_tag", "in", ["HNI"]),
      pred("name", "is_empty"),
    ]));
    expect(g && countPredicates(g)).toBe(2);
  });

  it("opens a link saved with the older builder (?adv=), keeping the rest of the URL", () => {
    const old = Buffer.from(af([pred("aum_total", "gte", 100000)])).toString("base64url");
    const href = legacyFilterHref("/dashboard/investors", { adv: old, q: "shah", page: undefined })!;
    const next = new URL(href, "http://x").searchParams;
    expect(next.get("q")).toBe("shah");
    expect(next.get("adv")).toBeNull();
    expect(decodeAdvancedFilter(next.get("af"))?.children).toHaveLength(1);
    expect(legacyFilterHref("/dashboard/investors", { adv: "rubbish" })).toBe("/dashboard/investors");
    expect(legacyFilterHref("/dashboard/investors", { q: "shah" })).toBeNull();
  });

  it("is no filter at all when nothing is finished", () => {
    expect(decodeAdvancedFilter(af([pred("name", "contains", "  ")]))).toBeNull();
    expect(decodeAdvancedFilter("not json")).toBeNull();
    expect(decodeAdvancedFilter(undefined)).toBeNull();
  });

  it("reads an untouched 'in the last…' as the 7 days the builder shows", () => {
    const g = decodeAdvancedFilter(af([pred("created_at", "date_in_last")]));
    expect(g?.children[0]).toMatchObject({ duration: { amount: 7, unit: "day" } });
    expect(decodeAdvancedFilter(af([pred("created_at", "date_in_last", undefined, { amount: 0, unit: "day" })]))).toBeNull();
  });

  it("turns a condition the catalog does not know into no rows, not an error", () => {
    const g = decodeAdvancedFilter(af([pred("no_such_field", "eq", "x")]))!;
    const q = new PgDialect().sqlToQuery(astExistsCondition(g, "investor", sql`investors.id`));
    expect(q.sql).toBe("FALSE");
  });

  it("every catalog's fields compile under the renamed alias", () => {
    for (const [subject, cat] of Object.entries(CATALOGS)) {
      for (const f of cat.fields) {
        const op = f.ops.includes("is_null") ? "is_null" : f.ops.includes("is_empty") ? "is_empty" : null;
        if (!op) continue;
        const g = decodeAdvancedFilter(af([pred(f.key, op)]))!;
        const q = new PgDialect().sqlToQuery(astExistsCondition(g, subject, sql`host.id`)).sql;
        expect(q, `${subject}.${f.key}`).toContain(`${cat.alias}_af.id = host.id`);
        expect(q, `${subject}.${f.key}`).not.toMatch(new RegExp(`\b${cat.alias}\.`));
      }
    }
  });
});
