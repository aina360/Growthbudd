/** A firm's custom fields in the Advanced filter. */
import { describe, expect, it } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { p, and } from "@/lib/filter/ast";
import { compileToSql } from "@/lib/filter/compiler";
import { customFilterField, customFilterFields } from "@/lib/filter/custom-fields";
import { astExistsCondition } from "@/lib/filter/embed";
import { compileToPredicate } from "@/lib/filter/predicate";

describe("custom fields in the Advanced filter", () => {
  const defs = [
    { key: "cf_segment", label: "Segment", type: "select", options: ["HNI", "Retail"] },
    { key: "cf_interests", label: "Interests", type: "multiselect", options: ["PMS", "AIF"] },
    { key: "cf_vip", label: "VIP", type: "checkbox" },
    { key: "cf_joined", label: "Joined club", type: "date" },
    { key: "cf_income", label: "Income", type: "currency", options: ["INR"] },
    { key: "cf_city", label: "City", type: "text" },
  ];

  it("offers each with the operators of its type, telling a namesake apart", () => {
    const fields = customFilterFields(defs, [{ label: "City" }]);
    expect(fields.map((f) => [f.key, f.type, f.label])).toEqual([
      ["cfs_cf_segment", "enum", "Segment"],
      ["cfm_cf_interests", "multi_enum", "Interests"],
      ["cfb_cf_vip", "boolean", "VIP"],
      ["cfd_cf_joined", "date", "Joined club"],
      ["cfa_cf_income", "number", "Income"],
      ["cft_cf_city", "string", "City (custom)"],
    ]);
    expect(fields[0].enumValues).toEqual(["HNI", "Retail"]);
    expect(fields[5].ops[0]).toBe("contains");
  });

  it("compiles for clients and leads, with every value a parameter", () => {
    for (const [subject, alias] of [["investor", "inv"], ["lead", "ld"]] as const) {
      const out = compileToSql(and(
        p("cfs_cf_segment", "in", ["HNI"]),
        p("cfm_cf_interests", "not_in", ["PMS"]),
        p("cft_cf_city", "contains", "x' OR 1=1 --"),
        p("cfa_cf_income", "gt", 500000),
        p("cfb_cf_vip", "is_true"),
      ), subject);
      expect(out.sql).toContain(`${alias}.custom_fields->>'cf_segment'`);
      expect(out.sql).toContain("NOT EXISTS");
      expect(out.sql).not.toContain("OR 1=1");
      expect(out.params).toContain("%x' OR 1=1 --%");
    }
  });

  it("refuses a key that is not a plain field name, and any other subject", () => {
    expect(customFilterField("inv", "cft_a'); DROP TABLE investors; --")).toBeNull();
    expect(() => compileToSql(p("cft_a'b", "eq", "1"), "investor")).toThrow(/Unknown field/);
    expect(() => compileToSql(p("cft_cf_city", "eq", "1"), "task")).toThrow(/Unknown field/);
  });

  it("picks whole tags, whatever their capitals, in SQL and in memory", () => {
    const out = compileToSql(p("tags", "in", [" NRI "]), "lead");
    expect(out.sql).toContain("jsonb_array_elements_text(CASE WHEN jsonb_typeof(ld.tags)");
    expect(out.params).toEqual(["nri"]);
    expect(compileToPredicate(p("tags", "in", ["nri"]), "lead")({ tags: ["NRI", "HNI"] })).toBe(true);
    expect(compileToPredicate(p("tags", "not_in", ["nri"]), "lead")({ tags: ["NRI"] })).toBe(false);
  });

  it("is refused where a row is matched in memory, rather than never matching", () => {
    expect(() => compileToPredicate(p("cft_cf_city", "eq", "Pune"), "investor")).toThrow(/Unknown field/);
  });

  it("reads the row's own record inside the list's EXISTS", () => {
    const q = new PgDialect().sqlToQuery(astExistsCondition(and(p("cfd_cf_joined", "is_not_null")), "investor", "investors.id" as never));
    expect(q.sql).toContain("inv_af.custom_fields->>'cf_joined'");
    expect(q.sql).not.toMatch(/\binv\./);
  });
});
