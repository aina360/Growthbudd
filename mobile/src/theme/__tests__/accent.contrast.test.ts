import { accentTokens, firmPrimary } from "../accent";
import { contrast } from "../color";

describe("firm accent is always readable under white text (light mode)", () => {
  it.each(["#FFEB3B", "#CDDC39", "#00BCD4", "#FFC107", "#8B5A2B", "#A0522D", "#F5F5DC", "#FFFFFF", "#7FFF00"])("%s", (hex) => {
    const { brand } = accentTokens(firmPrimary(hex), "light");
    expect(contrast(brand, "#FFFFFF")).toBeGreaterThanOrEqual(4.5);
  });
  it("accepts the CSS #rgb shorthand", () => {
    expect(firmPrimary("#a52")).toBe("#aa5522");
    expect(firmPrimary("fff")).toBe("#ffffff");
  });
});
