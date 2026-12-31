import { describe, expect, it } from "vitest";
import { REQUEST_TYPE_BY_KEY, requestTypesFor, TRIMMED_FINANCIAL_KEYS } from "@/lib/tasks/request-types";

const labels = (trimmed: boolean) => requestTypesFor("financial", false, false, true, trimmed).map((r) => r.label);

describe("the shorter financial request list", () => {
  it("leaves out exactly the seven the firm named", () => {
    expect(TRIMMED_FINANCIAL_KEYS.map((k) => REQUEST_TYPE_BY_KEY[k]?.label)).toEqual([
      "Purchase (lumpsum)", "Additional purchase", "Redemption", "SIP modification",
      "New mandate", "Mandate renewal", "SIP rejection follow-up",
    ]);
    const gone = labels(false).filter((l) => !labels(true).includes(l));
    expect(gone).toHaveLength(7);
  });

  it("keeps the rest, the firm's own included", () => {
    expect(labels(true)).toEqual(expect.arrayContaining(["Switch", "SIP registration", "SIP stop", "STP", "SWP", "Equity Purchase", "Equity Redemption"]));
    expect(labels(false)).toContain("Redemption");
  });
});
