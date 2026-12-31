import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ session: {} as Record<string, unknown>, client: null as unknown, draft: null as unknown }));
vi.mock("@/lib/auth/session", async (orig) => ({ ...(await orig<object>()), requireSession: async () => state.session }));
vi.mock("@/db/client", () => ({ withTenant: async (_t: string, fn: (tx: unknown) => unknown) => fn({}) }));
vi.mock("@/lib/investors/access", () => ({ loadViewableInvestor: async () => state.client }));
vi.mock("@/lib/risk-profile/drafts", () => ({ loadRiskDraft: async () => state.draft }));

import { NextRequest } from "next/server";
import { GET } from "@/app/api/risk-profiles/draft/route";

const ID = "11111111-1111-4111-8111-111111111111";
const read = (id = ID) => GET(new NextRequest(`http://x/api/risk-profiles/draft?investorId=${id}`));
const as = (...roles: string[]) => { state.session = { tenantId: "t1", userId: "u1", branchId: null, roles, permissions: [] }; };

beforeEach(() => { as("owner"); state.client = { id: ID }; state.draft = { answers: { q1: "a" }, age: 40, remarks: "", savedAt: "2026-12-28T05:00:00.000Z", savedBy: "Asha" }; });

describe("reading a saved risk draft (the mobile app)", () => {
  it("returns the draft, or null when there is none", async () => {
    expect(await (await read()).json()).toEqual({ draft: state.draft });
    state.draft = null;
    expect(await (await read()).json()).toEqual({ draft: null });
  });

  it("does not show one for a client outside the viewer's book", async () => {
    state.client = null;
    expect((await read()).status).toBe(404);
  });

  it("needs the risk profile permission, and a real client id", async () => {
    expect((await read("x")).status).toBe(400);
    as("investor");
    expect((await read()).status).toBe(403);
  });
});
