import { beforeEach, describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
const mocks = vi.hoisted(() => ({ session: vi.fn(), tenant: vi.fn(), execute: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({ requireSession: mocks.session }));
vi.mock("@/db/client", () => ({ withTenant: mocks.tenant }));
vi.mock("@/lib/api/error-handler", () => ({ handleApiError: (e: any) => new Response(null, { status: e.status ?? 500 }) }));
import { GET } from "@/app/api/mobile/approvals/route";

const id = "11111111-1111-4111-8111-111111111111";
const queries = () => mocks.execute.mock.calls.map(([q]) => new PgDialect().sqlToQuery(q));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.tenant.mockImplementation(async (_id, fn) => fn({ execute: mocks.execute }));
  mocks.execute.mockResolvedValue({ rows: [{ id, title: "x" }] });
});

describe("approvals inbox", () => {
  it("an RM sees only what their reports and their own tasks wait on", async () => {
    mocks.session.mockResolvedValue({ tenantId: id, userId: id, roles: ["rm"], permissions: [] });
    const res = await GET();
    expect(res.status).toBe(200);
    expect((await res.json()).total).toBe(3);
    const [tasks, leave, claims] = queries();
    expect(tasks.sql).toContain("created_by_id");
    expect(leave.sql).toContain("reporting_manager_id");
    expect(leave.sql).toContain("employee_user_id <>");
    expect(claims.sql).toContain("reporting_manager_id");
    expect(claims.sql).toContain("user_id <>");
  });
  it("an owner sees every pending item but never their own claim", async () => {
    mocks.session.mockResolvedValue({ tenantId: id, userId: id, roles: ["owner"], permissions: [] });
    await GET();
    const [tasks, leave, claims] = queries();
    expect(tasks.sql).not.toContain("created_by_id");
    expect(leave.sql).not.toContain("reporting_manager_id");
    expect(leave.sql).not.toContain("employee_user_id <>");
    expect(claims.sql).toContain("user_id <>");
  });
  it("a failed list reads empty instead of failing the inbox", async () => {
    mocks.session.mockResolvedValue({ tenantId: id, userId: id, roles: ["rm"], permissions: [] });
    mocks.execute.mockRejectedValueOnce(new Error("no table")).mockResolvedValue({ rows: [] });
    const body = await (await GET()).json();
    expect(body.total).toBe(0);
  });
});
