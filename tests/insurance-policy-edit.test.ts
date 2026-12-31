/** Saving the policy edit form (PATCH /api/insurance/[id]) with what the form really sends. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const CLIENT = "11111111-1111-4111-8111-111111111111", OTHER = "22222222-2222-4222-8222-222222222222", ID = "33333333-3333-4333-8333-333333333333";
const state = vi.hoisted(() => ({ set: null as Record<string, unknown> | null, audit: null as Record<string, any> | null }));

vi.mock("@/lib/auth/session", () => ({ requireSession: async () => ({ tenantId: "t", userId: "u", roles: ["owner"], permissions: undefined }) }));
vi.mock("@/lib/auth/license", () => ({ loadTenantLicense: async () => ({ featureFlags: {} }), assertActiveLicense: async () => {} }));
vi.mock("@/lib/insurance/register-access", () => ({
  registerSeesAll: () => true,
  loadViewablePolicy: async () => ({ id: ID, investorId: CLIENT, status: "active", planName: "Old", documents: [], details: {} }),
}));
vi.mock("@/lib/insurance/commission/service", () => ({ policySaved: async () => {} }));
vi.mock("@/lib/audit", () => ({ recordAudit: async (_tx: unknown, row: Record<string, any>) => { state.audit = row; }, clientMetaFromHeaders: () => ({}) }));
vi.mock("@/db/client", () => ({
  withTenant: async (_t: string, fn: (tx: unknown) => unknown) => fn({
    update: () => ({ set: (v: Record<string, unknown>) => { state.set = v; return { where: () => ({ returning: async () => [{ id: ID, ...v }] }) }; } }),
  }),
}));

import { NextRequest } from "next/server";
import { PATCH } from "@/app/api/insurance/[id]/route";

const save = async (body: Record<string, unknown>) => {
  const res = await PATCH(new NextRequest(`http://localhost/api/insurance/${ID}`, { method: "PATCH", body: JSON.stringify(body) }), { params: Promise.resolve({ id: ID }) });
  return { status: res.status, body: await res.json() };
};
/** The form's payload on an edit (app/dashboard/insurance/new/page.tsx). */
const form = {
  investorId: CLIENT, policyNumber: "P-1", insurer: "Star Health", planName: "Family Optima", policyType: "health", livesCovered: 1, sumAssured: 500000, annualPremium: 11800,
  premiumFrequency: "annual", policyTermYears: 1, policyStartDate: "2026-12-27", maturityDate: "2027-12-26", nomineeShare: 100, status: "active", details: { businessType: "renewal" },
};

describe("editing a policy", () => {
  beforeEach(() => { state.set = null; state.audit = null; });
  it("saves the form as it is sent", async () => {
    expect((await save(form)).status).toBe(200);
    expect(state.set).toMatchObject({ planName: "Family Optima", sumAssured: "500000" });
    expect(state.set).not.toHaveProperty("investorId");
    expect(state.audit?.after).not.toHaveProperty("investorId");
  });
  it("takes a whole-life term and an imported policy's long remarks", async () => {
    expect((await save({ ...form, policyTermYears: 100, remarks: "x".repeat(5000) })).status).toBe(200);
  });
  it("does not move the policy to another client", async () => {
    const r = await save({ ...form, investorId: OTHER });
    expect([r.status, state.set]).toEqual([400, null]);
    expect(r.body.error).toMatch(/stays with its client/);
  });
});
