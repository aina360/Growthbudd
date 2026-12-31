import { beforeEach, describe, expect, it, vi } from "vitest";
import { customFieldDefs, masterValues, tenantUiLayouts, users } from "@/db/schema";

const state = vi.hoisted(() => ({
  license: {} as Record<string, unknown>,
  controls: {} as Record<string, string>,
}));
vi.mock("@/lib/auth/license", () => ({ loadTenantLicense: async () => state.license }));
vi.mock("@/lib/platform/module-controls", () => ({ loadModuleControls: async () => state.controls }));

import { loadMobileConfig } from "@/lib/mobile/config";
import { requestTypesFor } from "@/lib/tasks/request-types";

/** A stand-in for the transaction: each table answers with its rows, whatever the chain. */
function fakeTx(rows: Map<unknown, unknown[]>) {
  return {
    select: () => ({
      from: (table: unknown) => {
        const out = rows.get(table) ?? [];
        const chain: any = { where: () => chain, orderBy: () => chain, limit: () => chain, then: (res: any, rej: any) => Promise.resolve(out).then(res, rej) };
        return chain;
      },
    }),
  } as any;
}

const session = { tenantId: "t1", userId: "u1", roles: ["rm"], email: "", name: "" } as any;

beforeEach(() => {
  state.license = { featureFlags: { ownServiceList: true, sipStartDate: true }, allowedNav: null, enabledModules: [], enabledFeatures: null, allowedFields: null };
  state.controls = {};
});

describe("GET /api/mobile/config — the CRM's settings for the app", () => {
  it("carries the firm's flags, masters, custom fields and own request list", async () => {
    const tx = fakeTx(new Map<unknown, unknown[]>([
      [users, [{ enabledModules: null }]],
      [masterValues, [
        { type: "occupation", key: "doctor", label: "Doctor" },
        { type: "client_category", key: "A", label: "" },
      ]],
      [customFieldDefs, [
        { entity: "investor", key: "pet", label: "Pet", type: "text", options: null, required: false, section: null, showInHeader: false, sortOrder: 1 },
        { entity: "lead", key: "src2", label: "Second source", type: "select", options: ["x"], required: true, section: "More", showInHeader: false, sortOrder: 2 },
      ]],
    ]));
    const c = await loadMobileConfig(tx, session);
    expect(c.flags).toMatchObject({ ownServiceList: true, sipStartDate: true });
    expect(c.masters.occupation).toEqual([{ key: "doctor", label: "Doctor" }]);
    expect(c.masters.client_category).toEqual([{ key: "A", label: "" }]);
    expect(c.customFields.investor.map((d) => d.key)).toEqual(["pet"]);
    expect(c.customFields.lead[0]).toMatchObject({ key: "src2", required: true, options: ["x"], section: "More" });
    // ownServiceList: the firm's own non-financial list, not the standard one.
    expect(c.requestTypes.non_financial.map((r) => r.key)).toEqual(requestTypesFor("non_financial", false, true).map((r) => r.key));
    expect(c.requestTypes.non_financial.map((r) => r.key)).not.toEqual(requestTypesFor("non_financial").map((r) => r.key));
    expect(c.requestTypes.financial.length).toBeGreaterThan(0);
    expect(c.version).toMatch(/^[0-9a-f]{16}$/);
  });

  it("blocks a module the firm's plan, the platform switch or the person's grant closes", async () => {
    state.license = { ...state.license, allowedNav: ["/dashboard/leads", "/dashboard/investors", "/dashboard/goals"] };
    state.controls = { "/dashboard/goals": "disabled" };
    const tx = fakeTx(new Map<unknown, unknown[]>([[users, [{ enabledModules: ["/dashboard/leads"] }]]]));
    const c = await loadMobileConfig(tx, session);
    expect(c.navBlocked).toContain("/dashboard/goals"); // platform switch
    expect(c.navBlocked).toContain("/dashboard/fixed-deposits"); // not in the firm's plan
    expect(c.navBlocked).toContain("/dashboard/investors"); // not in this person's grant
    expect(c.navBlocked).not.toContain("/dashboard/leads");
    // The owner gets the firm's whole set, whatever their own grant says.
    const own = await loadMobileConfig(tx, { ...session, roles: ["owner"] });
    expect(own.navBlocked).not.toContain("/dashboard/investors");
  });

  it("blocks the money modules for someone who may not see clients' amounts", async () => {
    const tx = fakeTx(new Map<unknown, unknown[]>([[users, [{ enabledModules: null }]]]));
    const { ALL_CAPABILITIES, can } = await import("@/lib/auth/rbac");
    const without = ALL_CAPABILITIES.filter((c) => can(["rm"], c, null) && c !== "investor.amounts.view");
    const blocked = (await loadMobileConfig(tx, { ...session, permissions: without })).navBlocked;
    for (const href of ["/dashboard/sips", "/dashboard/goals", "/dashboard/proposals", "/dashboard/fixed-deposits"]) expect(blocked).toContain(href);
    expect(blocked).not.toContain("/dashboard/investors");
    expect((await loadMobileConfig(tx, { ...session, permissions: without })).amounts).toBe(false);
    expect((await loadMobileConfig(tx, session)).amounts).toBe(true);
    expect((await loadMobileConfig(tx, session)).navBlocked).not.toContain("/dashboard/sips");
  });

  it("a team limited to its own menu gets those modules and no others", async () => {
    const tx = fakeTx(new Map<unknown, unknown[]>([[users, [{ enabledModules: null }]]]));
    const desk = { ...session, roles: ["insurance_team"] };
    expect((await loadMobileConfig(tx, desk)).navBlocked).not.toContain("/dashboard/activities");
    state.license = { ...state.license, featureFlags: { insuranceDesk: true } };
    const blocked = (await loadMobileConfig(tx, desk)).navBlocked;
    for (const href of ["/dashboard/activities", "/dashboard/sips", "/dashboard/calculators"]) expect(blocked).toContain(href);
    for (const href of ["/dashboard/leads", "/dashboard/investors", "/dashboard/review-meetings", "/dashboard/attendance", "/dashboard/insurance-claims"]) expect(blocked).not.toContain(href);
    // Someone who also holds another role keeps the full menu.
    expect((await loadMobileConfig(tx, { ...session, roles: ["insurance_team", "rm"] })).navBlocked).not.toContain("/dashboard/activities");
  });

  it("shows the journey to whoever the CRM shows it to", async () => {
    const KEY = "/dashboard/settings/blueprints";
    const tx = (enabledModules: string[] | null) => fakeTx(new Map<unknown, unknown[]>([[users, [{ enabledModules }]]]));
    expect((await loadMobileConfig(tx(null), session)).blueprint).toBe(true);
    expect((await loadMobileConfig(tx(["/dashboard/leads"]), session)).blueprint).toBe(false); // not in this person's grant
    expect((await loadMobileConfig(tx(["/dashboard/leads"]), { ...session, roles: ["owner"] })).blueprint).toBe(true);
    // A role limited to its own menu keeps the journey on the lead and client pages.
    state.license = { ...state.license, featureFlags: { insuranceDesk: true } };
    const desk = await loadMobileConfig(tx(null), { ...session, roles: ["insurance_team"] });
    expect([desk.blueprint, desk.navBlocked.includes(KEY)]).toEqual([true, true]);
    state.controls = { [KEY]: "disabled" }; // the platform switch
    expect((await loadMobileConfig(tx(null), session)).blueprint).toBe(false);
  });

  it("carries the page sections the firm hides for everyone, and nothing odd in that setting", async () => {
    const tx = fakeTx(new Map<unknown, unknown[]>([
      [users, [{ enabledModules: null }]],
      [tenantUiLayouts, [
        { moduleKey: "investors-detail", data: { order: ["notes"], hidden: ["gifts", 7, "referrals"] } },
        { moduleKey: "leads-detail", data: null },
      ]],
    ]));
    expect((await loadMobileConfig(tx, session)).hiddenSections).toEqual({ client: ["gifts", "referrals"], lead: [] });
  });

  it("changes its version when the CRM changes", async () => {
    const tx = fakeTx(new Map<unknown, unknown[]>([[users, [{ enabledModules: null }]]]));
    const a = await loadMobileConfig(tx, session);
    state.license = { ...state.license, featureFlags: { ownServiceList: false } };
    const b = await loadMobileConfig(tx, session);
    expect(a.version).not.toBe(b.version);
  });
});
