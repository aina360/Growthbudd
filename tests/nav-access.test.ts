/**
 * knownNavKeys — a saved sidebar grant may still carry hrefs of items that
 * have since been removed from the sidebar (Pipeline Board, Operations, …).
 * Saving such a user used to fail with "one or more sidebar items are not
 * recognised"; the stale keys are now dropped instead.
 */
import { describe, expect, it } from "vitest";
import { gatedNavKeyForPath, isGatableNav, knownNavKeys, tenantAccessibleNavKeys } from "@/config/nav-access";
import { shortMenuFor, withInsuranceDesk } from "@/lib/nav/short-menu";

describe("knownNavKeys", () => {
  it("drops hrefs that are no longer in the sidebar catalog", () => {
    expect(
      knownNavKeys(["/dashboard/tasks", "/dashboard/pipeline-board", "/dashboard/operations", "/dashboard/leads"])
    ).toEqual(["/dashboard/tasks", "/dashboard/leads"]);
  });

  it("keeps null (inherit) and undefined (not sent) as they are", () => {
    expect(knownNavKeys(null)).toBeNull();
    expect(knownNavKeys(undefined)).toBeUndefined();
  });

  it("returns an empty grant when every key is stale", () => {
    expect(knownNavKeys(["/dashboard/boards"])).toEqual([]);
  });
});

describe("Insurance Reports comes with Insurance", () => {
  it("opens for an insurance desk limited to its own modules", () => {
    expect(gatedNavKeyForPath("/dashboard/reports/insurance/claims")).toBe("/dashboard/insurance");
    expect(gatedNavKeyForPath("/dashboard/reports")).toBe("/dashboard/reports");
  });

  it("every page in the desk's menu is checked against its own item, Insurance or Clients", () => {
    const menu = shortMenuFor(["insurance_team"], withInsuranceDesk(null, true))!;
    expect(menu.has("/dashboard/reports/insurance")).toBe(true);
    for (const href of menu) expect([null, href, "/dashboard/insurance", "/dashboard/investors"], href).toContain(gatedNavKeyForPath(href));
  });
});

describe("Opportunities comes with Clients", () => {
  it("is gated by the Clients grant, on the module page and on one opportunity", () => {
    expect(gatedNavKeyForPath("/dashboard/opportunities")).toBe("/dashboard/investors");
    expect(gatedNavKeyForPath("/dashboard/opportunities/0b1c")).toBe("/dashboard/investors");
  });

  it("shows for a firm whose explicit list names Clients but predates Opportunities", () => {
    const keys = tenantAccessibleNavKeys({ allowedNav: ["/dashboard/investors", "/dashboard/leads"], enabledModules: [] });
    expect(keys).toContain(gatedNavKeyForPath("/dashboard/opportunities"));
  });

  it("is not a grant of its own", () => {
    expect(isGatableNav("/dashboard/opportunities")).toBe(false);
  });
});

describe("Blueprints is a Sidebar Access item", () => {
  it("is gatable, and its settings pages follow it", () => {
    expect(isGatableNav("/dashboard/settings/blueprints")).toBe(true);
    expect(gatedNavKeyForPath("/dashboard/settings/blueprints")).toBe("/dashboard/settings/blueprints");
    expect(gatedNavKeyForPath("/dashboard/settings/blueprints/0b1c")).toBe("/dashboard/settings/blueprints");
  });

  it("is hidden from a firm whose explicit list does not name it, and shown when it does", () => {
    expect(tenantAccessibleNavKeys({ allowedNav: ["/dashboard/investors"], enabledModules: [] })).not.toContain("/dashboard/settings/blueprints");
    expect(
      tenantAccessibleNavKeys({ allowedNav: ["/dashboard/investors", "/dashboard/settings/blueprints"], enabledModules: [] })
    ).toContain("/dashboard/settings/blueprints");
  });

  it("does not take the rest of Settings with it", () => {
    expect(gatedNavKeyForPath("/dashboard/settings")).toBeNull();
    expect(gatedNavKeyForPath("/dashboard/settings/firm-profile")).toBeNull();
  });
});

describe("AINA Academy is a Sidebar Access item", () => {
  it("is gatable, and its sub-pages follow it", () => {
    expect(isGatableNav("/dashboard/academy")).toBe(true);
    expect(gatedNavKeyForPath("/dashboard/academy")).toBe("/dashboard/academy");
    expect(gatedNavKeyForPath("/dashboard/academy/team")).toBe("/dashboard/academy");
    expect(gatedNavKeyForPath("/dashboard/academy/sales/intro")).toBe("/dashboard/academy");
  });

  it("is hidden from a firm whose explicit list does not name it, and shown when it does", () => {
    expect(tenantAccessibleNavKeys({ allowedNav: ["/dashboard/investors"], enabledModules: [] })).not.toContain("/dashboard/academy");
    expect(tenantAccessibleNavKeys({ allowedNav: ["/dashboard/academy"], enabledModules: [] })).toContain("/dashboard/academy");
  });
});

describe("Evaluation is a Sidebar Access item", () => {
  it("is gatable, and its page maps to its key", () => {
    expect(isGatableNav("/dashboard/evaluation")).toBe(true);
    expect(gatedNavKeyForPath("/dashboard/evaluation")).toBe("/dashboard/evaluation");
  });

  it("is hidden from a firm whose explicit list does not name it, and shown when it does", () => {
    expect(tenantAccessibleNavKeys({ allowedNav: ["/dashboard/investors"], enabledModules: [] })).not.toContain("/dashboard/evaluation");
    expect(tenantAccessibleNavKeys({ allowedNav: ["/dashboard/evaluation"], enabledModules: [] })).toContain("/dashboard/evaluation");
  });
});
