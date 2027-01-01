/** We Care (2027-01-01): a person given "Business reports" sees Reports in the sidebar, whatever their role. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { can } from "@/lib/auth/rbac";

const layout = readFileSync("src/app/dashboard/layout.tsx", "utf8");

describe("Reports by permission", () => {
  it("goes by the tick, for the firm with its own reports only", () => {
    expect(layout).toMatch(/href: "\/dashboard\/reports"[\s\S]{0,300}orTicked: "reports\.business", orTickedFlag: "reportsOwnOnly"/);
    expect(layout).toContain("(!i.orTickedFlag || license.featureFlags?.[i.orTickedFlag] === true)");
  });
  it("is not waiting under All modules for them", () => {
    expect(layout).toContain("!shortSet.has(item.href) && !(item.orTickedFlag && isTicked(item))");
  });
  it("back office has Business reports only when it is given", () => {
    expect(can(["back_office"], "reports.business")).toBe(false);
    expect(can(["back_office"], "reports.business", ["reports.business"])).toBe(true);
  });
});
