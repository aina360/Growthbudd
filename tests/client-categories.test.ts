import { describe, expect, it } from "vitest";
import { categoryCode, categoryKeys, categoryLabels, categoryOptions, categoryText } from "@/lib/investors/client-categories";
import { MASTER_SEEDS } from "@/lib/masters/seeds";

const row = (key: string, label: string, isActive = true, sortOrder = 0) => ({ key, label, isActive, sortOrder });

describe("client categories (Master settings)", () => {
  it("seeds A to D, which is what a client stores", () => {
    expect(MASTER_SEEDS.client_category.map((r) => r.key)).toEqual(["A", "B", "C", "D"]);
  });

  it("a code is upper-case letters or digits, up to six", () => {
    expect(categoryCode(" b ")).toBe("B");
    expect(categoryCode("plat")).toBe("PLAT");
    expect(categoryCode("")).toBeNull();
    expect(categoryCode("TOO-LONG")).toBeNull();
    expect(categoryCode("A B")).toBeNull();
  });

  it("shows the firm's name, else 'Category X'", () => {
    const l = categoryLabels([row("A", "Platinum"), row("B", "  ")]);
    expect(l).toEqual({ A: "Platinum", B: "Category B" });
  });

  it("a firm with no rows gets the four defaults", () => {
    expect(categoryOptions([]).map((o) => o.value)).toEqual(["A", "B", "C", "D"]);
    expect(categoryKeys(null)).toEqual(["A", "B", "C", "D"]);
    expect(categoryLabels(undefined).A).toBe("Category A");
  });

  it("the firm's own list replaces the defaults: added in, removed out", () => {
    const rows = [row("A", "Gold", true, 1), row("E", "Emerging", true, 5)];
    expect(categoryKeys(rows)).toEqual(["A", "E"]);
    expect(categoryOptions(rows).map((o) => o.value)).toEqual(["A", "E"]);
  });

  it("offers only active categories, in the firm's order", () => {
    const rows = [row("A", "Gold", true, 2), row("B", "Silver", true, 1), row("C", "Bronze", false, 3), row("D", "Other", true, 4)];
    expect(categoryOptions(rows).map((o) => o.value)).toEqual(["B", "A", "D"]);
  });

  it("keeps a switched-off category listed while a client holds it; a filter lists every one", () => {
    const rows = [row("A", "A", true, 1), row("C", "C", false, 3)];
    expect(categoryOptions(rows, "c").map((o) => o.value)).toContain("C");
    expect(categoryOptions(rows).map((o) => o.value)).not.toContain("C");
    expect(categoryOptions(rows, null, true).map((o) => o.value)).toEqual(["A", "C"]);
  });

  it("a stored value the list no longer has still reads as itself", () => {
    const rows = [row("A", "Gold", true, 1)];
    expect(categoryOptions(rows, "z").map((o) => o.value)).toEqual(["A", "Z"]);
    const l = categoryLabels(rows);
    expect(categoryText("a", l)).toBe("Gold");
    expect(categoryText("Z", l)).toBe("Z");
    expect(categoryText(null, l)).toBe("—");
  });
});
