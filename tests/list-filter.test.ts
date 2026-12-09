import { describe, expect, it } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { advancedFilterSql, countConditions, decodeAdv, encodeAdv } from "@/lib/filter/list-filter";
import { and, p } from "@/lib/filter/ast";

describe("advanced list filter", () => {
  const ast = and(p("name", "contains", "shah"));

  it("round-trips through the URL", () => {
    const raw = encodeAdv(ast);
    expect(raw).not.toMatch(/[+/=]/);
    expect(decodeAdv(raw)).toEqual(ast);
    expect(countConditions(decodeAdv(raw))).toBe(1);
  });

  it("ignores junk", () => {
    expect(decodeAdv("not-base64!!")).toBeNull();
    expect(decodeAdv(encodeAdv({ type: "nope" } as any))).toBeNull();
    expect(advancedFilterSql(undefined, "investor", "t", sql`x`)).toBeNull();
    expect(advancedFilterSql(encodeAdv(and()), "investor", "t", sql`x`)).toBeNull();
  });

  it("binds every value as a parameter, tenant included", () => {
    const q = advancedFilterSql(encodeAdv(ast), "investor", "3a23335d-b507-4504-a215-b949785500c6", sql`i.id`)!;
    const built = new PgDialect().sqlToQuery(q);
    expect(built.sql).toContain("i.id IN (SELECT inv.id FROM investors inv WHERE inv.tenant_id = ");
    expect(built.sql).not.toContain("shah");
    expect(built.params).toContain("3a23335d-b507-4504-a215-b949785500c6");
  });
});
