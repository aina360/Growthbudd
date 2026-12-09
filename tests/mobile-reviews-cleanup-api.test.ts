import { beforeEach, describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { NextRequest } from "next/server";
const mocks = vi.hoisted(() => ({ session: vi.fn(), tenant: vi.fn(), execute: vi.fn(), audit: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({ requireSession: mocks.session }));
vi.mock("@/db/client", () => ({ withTenant: mocks.tenant }));
vi.mock("@/lib/audit", () => ({ recordAudit: mocks.audit }));
vi.mock("@/lib/api/error-handler", () => ({ handleApiError: (e: any) => new Response(null, { status: e.status ?? 500 }) }));
import { GET, POST } from "@/app/api/mobile/reviews-cleanup/route";

const id = "11111111-1111-4111-8111-111111111111", branch = "22222222-2222-4222-8222-222222222222";
const post = (body: unknown) => new NextRequest("https://crm.test/api/mobile/reviews-cleanup", { method: "POST", body: JSON.stringify(body) });
const sqlOf = (i = 0) => new PgDialect().sqlToQuery(mocks.execute.mock.calls[i][0]).sql;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.tenant.mockImplementation(async (_id, fn) => fn({ execute: mocks.execute }));
  mocks.execute.mockResolvedValue({ rows: [{ id, overdue: 485, new_this_week: 12, oldest: null }] });
});

describe("overdue review clean-up", () => {
  it("refuses an RM", async () => {
    mocks.session.mockResolvedValue({ tenantId: id, userId: id, roles: ["rm"] });
    expect((await GET()).status).toBe(403);
    expect((await POST(post({ weeks: 4 }))).status).toBe(403);
    expect(mocks.tenant).not.toHaveBeenCalled();
  });
  it("counts the firm's backlog and what is new this week", async () => {
    mocks.session.mockResolvedValue({ tenantId: id, userId: id, roles: ["owner"] });
    expect(await (await GET()).json()).toMatchObject({ scope: "firm", overdue: 485, newThisWeek: 12 });
  });
  it("a branch head reschedules only their branch, with one audit row", async () => {
    mocks.session.mockResolvedValue({ tenantId: id, userId: id, branchId: branch, roles: ["branch_head"] });
    mocks.execute.mockResolvedValue({ rows: [{ id }, { id }] });
    const body = await (await POST(post({ weeks: 8 }))).json();
    expect(body).toMatchObject({ rescheduled: 2, weeks: 8 });
    expect(sqlOf()).toContain("branch_id =");
    expect(sqlOf()).toContain("UPDATE investors");
    expect(mocks.audit).toHaveBeenCalledTimes(1);
  });
  it("rejects any other spread", async () => {
    mocks.session.mockResolvedValue({ tenantId: id, userId: id, roles: ["owner"] });
    expect((await POST(post({ weeks: 52 }))).status).toBe(400);
  });
});
