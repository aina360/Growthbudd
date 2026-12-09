import { beforeEach, describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
const mocks = vi.hoisted(() => ({ session: vi.fn(), tenant: vi.fn(), execute: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({ requireSession: mocks.session }));
vi.mock("@/db/client", () => ({ withTenant: mocks.tenant }));
vi.mock("@/lib/api/error-handler", () => ({ handleApiError: (e: any) => new Response(null, { status: e.status ?? 500 }) }));
import { GET } from "@/app/api/mobile/team-today/route";

const id = "11111111-1111-4111-8111-111111111111", branch = "22222222-2222-4222-8222-222222222222";
const sqlText = () => new PgDialect().sqlToQuery(mocks.execute.mock.calls[0][0]).sql;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.tenant.mockImplementation(async (_id, fn) => fn({ execute: mocks.execute }));
  mocks.execute.mockResolvedValue({ rows: [
    { id: "a", name: "Asha", clocked_in: "2026-12-05T04:00:00Z", calls: 3, meetings: 2, met: 1, overdue: 0, leads: 1 },
    { id: "b", name: "Ravi", clocked_in: null, calls: "0", meetings: 0, met: 0, overdue: "4", leads: 0 },
  ] });
});

describe("team today", () => {
  it("an owner sees the firm and gets totals", async () => {
    mocks.session.mockResolvedValue({ tenantId: id, userId: id, branchId: branch, roles: ["owner"] });
    const body = await (await GET()).json();
    expect(body.scope).toBe("firm");
    expect(body.totals).toMatchObject({ people: 2, clockedIn: 1, calls: 3, meetings: 2, met: 1, overdue: 4, leads: 1 });
    expect(sqlText()).not.toContain("WITH RECURSIVE");
  });
  it("a branch head sees their branch", async () => {
    mocks.session.mockResolvedValue({ tenantId: id, userId: id, branchId: branch, roles: ["branch_head"] });
    expect((await (await GET()).json()).scope).toBe("branch");
    expect(sqlText()).toContain("u.branch_id =");
  });
  it("anyone else sees only the people under them", async () => {
    mocks.session.mockResolvedValue({ tenantId: id, userId: id, branchId: branch, roles: ["rm"] });
    expect((await (await GET()).json()).scope).toBe("team");
    expect(sqlText()).toContain("WITH RECURSIVE");
  });
});
