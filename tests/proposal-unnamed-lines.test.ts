import { describe, expect, it } from "vitest";
import { unnamedLinesMessage } from "@/lib/proposals/items";

const named = { kind: "mf", schemeName: "A Flexi Cap Fund", recommendationType: "sip" };
const blankLumpsum = { kind: "mf", schemeName: "", recommendationType: "lumpsum" };

describe("unnamedLinesMessage", () => {
  it("is null when every line has a name", () => {
    expect(unnamedLinesMessage([named, { kind: "other", productName: "Bank FD" }])).toBe(null);
  });

  it("names the one blank line by its number and kind", () => {
    expect(unnamedLinesMessage([named, blankLumpsum])).toBe(
      "Line 2 (Lumpsum) has no scheme selected. Pick one from the list, or remove the line.",
    );
  });

  it("asks for the right name on a line that is not a mutual fund", () => {
    expect(unnamedLinesMessage([{ kind: "insurance", policyName: "  " }])).toBe(
      "Line 1 (Insurance) has no policy name. Type one, or remove the line.",
    );
  });

  it("lists every blank line", () => {
    expect(unnamedLinesMessage([blankLumpsum, named, { kind: "pms", strategyName: "" }])).toBe(
      "Lines 1 (Lumpsum) and 3 (PMS) have no scheme or product name. Fill them in, or remove them.",
    );
  });
});
