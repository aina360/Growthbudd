/** A person given "Business reports" sees Reports in the sidebar, whatever their role. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { can } from "@/lib/auth/rbac";

const layout = readFileSync("src/app/dashboard/layout.tsx", "utf8");

describe("Reports by permission", () => {
  it("goes by the tick, for every firm", () => {
    expect(layout).toMatch(/href: "\/dashboard\/reports"[\s\S]{0,300}orTicked: "reports\.business", orTickedFlag: "reportsOwnOnly"/);
    expect(layout).toContain("!!i.orTicked && !!session.permissions?.includes(i.orTicked);");
  });
  it("is not waiting under All modules at the firm with its own reports only", () => {
    expect(layout).toContain("!(item.orTickedFlag && license.featureFlags?.[item.orTickedFlag] === true && isTicked(item))");
  });
  it("back office has Business reports only when it is given", () => {
    expect(can(["back_office"], "reports.business")).toBe(false);
    expect(can(["back_office"], "reports.business", ["reports.business"])).toBe(true);
  });
});
