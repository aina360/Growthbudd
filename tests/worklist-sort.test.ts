import { describe, expect, it } from "vitest";
import { compareSortValues, countLabel, nextSort, sortRows } from "@/components/reports/worklist/sort";

describe("worklist sorting", () => {
  it("compares numbers as numbers and text with numeric runs", () => {
    expect(compareSortValues(2, 10)).toBeLessThan(0);
    expect(compareSortValues("Folio 9", "Folio 10")).toBeLessThan(0);
    expect(compareSortValues("abc", "ABC")).toBe(0);
  });

  it("keeps blanks last in both directions", () => {
    const rows = [{ v: 3 }, { v: null }, { v: 1 }, { v: "" }, { v: 2 }];
    expect(sortRows(rows, (r) => r.v, "asc").map((r) => r.v)).toEqual([1, 2, 3, null, ""]);
    expect(sortRows(rows, (r) => r.v, "desc").map((r) => r.v)).toEqual([3, 2, 1, null, ""]);
  });

  it("is stable and does not mutate the input", () => {
    const rows = [
      { id: "a", v: 1 },
      { id: "b", v: 1 },
      { id: "c", v: 0 },
    ];
    const copy = [...rows];
    expect(sortRows(rows, (r) => r.v, "desc").map((r) => r.id)).toEqual(["a", "b", "c"]);
    expect(sortRows(rows, (r) => r.v, "asc").map((r) => r.id)).toEqual(["c", "a", "b"]);
    expect(rows).toEqual(copy);
  });

  it("starts a new column at its first direction and flips the same one", () => {
    expect(nextSort(null, "aum", "desc")).toEqual({ key: "aum", dir: "desc" });
    expect(nextSort({ key: "aum", dir: "desc" }, "aum", "desc")).toEqual({ key: "aum", dir: "asc" });
    expect(nextSort({ key: "aum", dir: "asc" }, "name", "asc")).toEqual({ key: "name", dir: "asc" });
  });

  it("states a capped list as N of total", () => {
    expect(countLabel(2000, 3412, "client")).toBe("Showing 2,000 of 3,412 clients");
    expect(countLabel(12, 12, "client")).toBe("12 clients");
    expect(countLabel(1, 1, "SIP")).toBe("1 SIP");
  });
});
