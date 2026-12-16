import { describe, it, expect } from "vitest";
import { platformOptions, productLabels, productOptions, slugKey, DEFAULT_PLATFORMS, type DropdownRow } from "@/lib/business/dropdowns";

const row = (key: string, label: string, sortOrder = 0, isActive = true): DropdownRow => ({ key, label, sortOrder, isActive });

describe("business entry dropdowns (Settings → Dropdown options)", () => {
  it("offers the built-in product types when a firm has no rows", () => {
    expect(productOptions([]).map((o) => o.value)[0]).toBe("mutual_fund");
    expect(productOptions([])).toHaveLength(10);
  });

  it("takes the firm's names, added types and switched-off ones", () => {
    const rows = [row("pms", "Portfolio Management", 3), row("real_estate", "Real Estate", 11), row("las", "LAS", 9, false)];
    expect(productLabels(rows).pms).toBe("Portfolio Management");
    expect(productLabels(rows).las).toBe("LAS");
    const offered = productOptions(rows).map((o) => o.value);
    expect(offered).toContain("real_estate");
    expect(offered).not.toContain("las");
    // An entry already filed under a switched-off type keeps it on offer.
    expect(productOptions(rows, "las").map((o) => o.value)).toContain("las");
  });

  it("offers the firm's platforms in order, keeping what the entry holds", () => {
    expect(platformOptions([])).toEqual(DEFAULT_PLATFORMS);
    const rows = [row("nj", "NJ", 2), row("physical", "Physical", 1), row("mfu", "MFU", 3, false)];
    expect(platformOptions(rows)).toEqual(["Physical", "NJ"]);
    expect(platformOptions(rows, "Old broker")).toEqual(["Physical", "NJ", "Old broker"]);
  });

  it("makes a key from a typed name", () => {
    expect(slugKey("BSE Star MF")).toBe("bse_star_mf");
    expect(slugKey("  Real-Estate / REIT ")).toBe("real_estate_reit");
  });
});
