import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ session: {} as Record<string, unknown>, training: null as Record<string, unknown> | null }));
vi.mock("@/lib/auth/session", async (orig) => ({ ...(await orig<object>()), requireSession: async () => state.session }));
vi.mock("@/db/client", () => ({ withTenant: async (_t: string, fn: (tx: unknown) => unknown) => fn({}) }));
vi.mock("@/lib/trainings/service", () => ({
  getTraining: async () => state.training,
  trainingPeople: async () => [{ userId: "u1", name: "Asha" }],
  trainingFiles: async () => [
    { id: "f1", fileName: "deck.pdf", userId: null, uploadedBy: "boss", storageKey: "secret/key" },
    { id: "f2", fileName: "cert.pdf", userId: "u1", uploadedBy: "u1", storageKey: "secret/key2" },
  ],
  createTraining: vi.fn(), listTrainings: async () => ({ rows: [{ id: "t", createdBy: "boss" }], total: 1 }),
  teamOptions: async () => [{ id: "u1", name: "Asha", branch: null }], trainingStats: async () => ({}),
  updateTraining: vi.fn(), deleteTraining: vi.fn(),
}));

import { NextRequest } from "next/server";
import { GET as list } from "@/app/api/trainings/route";
import { GET as one } from "@/app/api/trainings/[id]/route";

const ID = "11111111-1111-4111-8111-111111111111";
const open = (id = ID) => one(new NextRequest(`http://x/api/trainings/${id}`), { params: Promise.resolve({ id }) });
const as = (roles: string[], userId = "u1") => { state.session = { tenantId: "t1", userId, branchId: null, roles, permissions: [] }; };

beforeEach(() => { state.training = { id: ID, createdBy: "boss", status: "completed", startsAt: "2026-12-01T05:00:00Z" }; });

describe("reading trainings from the mobile app", () => {
  it("never sends a file's storage key, and lets a teammate remove only their own file", async () => {
    as(["rm"]);
    const res = await open();
    const text = await res.text();
    expect(text).not.toContain("secret/key");
    const body = JSON.parse(text);
    expect(body).toMatchObject({ canManage: false, canEdit: false, canMark: false });
    expect(body.files.map((f: { canRemove: boolean }) => f.canRemove)).toEqual([false, true]);
  });

  it("the owner may edit and mark attendance, but not on a cancelled training", async () => {
    as(["owner"], "boss");
    expect(await (await open()).json()).toMatchObject({ canManage: true, canEdit: true, canMark: true });
    state.training = { ...state.training!, status: "cancelled" };
    expect((await (await open()).json()).canMark).toBe(false);
  });

  it("answers 404 for one the viewer cannot see, or an id that is not one", async () => {
    as(["rm"]);
    expect((await open("new")).status).toBe(404);
    state.training = null;
    expect((await open()).status).toBe(404);
  });

  it("gives the team list to managers only", async () => {
    const get = async () => (await list(new NextRequest("http://x/api/trainings?team=1"))).json();
    as(["rm"]);
    expect((await get()).team).toBeUndefined();
    as(["owner"], "boss");
    expect((await get()).team).toHaveLength(1);
  });
});
