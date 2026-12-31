import { describe, expect, it } from "vitest";
import { cleanName, filterParams, hasFilters, LIST_KEY_RE, MAX_NAME } from "@/lib/saved-filters/core";
import { beyondExport, COUNT_SOURCES } from "@/lib/saved-filters/counts";
import { EXPORT_MODULES } from "@/lib/export/registry";

describe("what a saved filter keeps", () => {
  it("drops page numbers and blanks, and orders the rest so two can be compared", () => {
    expect(filterParams("status=open&page=3&q=&city=Pune&upage=2")).toBe("city=Pune&status=open");
    expect(filterParams("city=Pune&status=open")).toBe(filterParams("status=open&city=Pune&page=9"));
  });

  it("keeps every value of a repeated field, and the advanced filter", () => {
    expect(filterParams("tag=b&tag=a")).toBe("tag=a&tag=b");
    const af = JSON.stringify({ kind: "group", op: "AND", children: [] });
    expect(new URLSearchParams(filterParams(new URLSearchParams({ af }))).get("af")).toBe(af);
  });

  it("does not offer to save an unfiltered list, or one only sorted", () => {
    expect(hasFilters("")).toBe(false);
    expect(hasFilters("page=2&sort=name&dir=asc")).toBe(false);
    expect(hasFilters("sort=name&status=open")).toBe(true);
  });

  it("tidies a name", () => {
    expect(cleanName("  HNI   clients ")).toBe("HNI clients");
    expect(cleanName("x".repeat(200))).toHaveLength(MAX_NAME);
  });

  it("knows a list by its address only", () => {
    expect(LIST_KEY_RE.test("/dashboard/insurance/life")).toBe(true);
    expect(LIST_KEY_RE.test("/dashboard")).toBe(false);
    expect(LIST_KEY_RE.test("/dashboard/leads?q=1")).toBe(false);
    expect(LIST_KEY_RE.test("https://elsewhere.test/dashboard/leads")).toBe(false);
  });
});

describe("record counts", () => {
  it("gives no number for a filter the export would not read", () => {
    expect(beyondExport(["queue", "cf_*"], "status=open&queue=ours")).toBe(true);
    expect(beyondExport(["queue", "cf_*"], "cf_city=Pune")).toBe(true);
    expect(beyondExport(["queue", "cf_*"], "status=open")).toBe(false);
    expect(beyondExport(undefined, "anything=1")).toBe(false);
  });

  it("points only at export modules that exist", () => {
    for (const [list, source] of Object.entries(COUNT_SOURCES)) {
      expect(LIST_KEY_RE.test(list), list).toBe(true);
      expect(EXPORT_MODULES[source.module], `${list} → ${source.module}`).toBeDefined();
    }
  });
});
