/** Who a task may be given to: own branch, or the whole firm with the taskAssignAnyBranch switch. */
import { describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";

const flags: Record<string, boolean> = {};
vi.mock("@/lib/auth/license", () => ({ loadTenantLicense: async () => ({ featureFlags: flags }) }));
vi.mock("@/db/client", () => ({ withTenant: vi.fn() }));

const { assertAssigneeInBranch } = await import("@/lib/mobile/record-access");

const session = {
  userId: "11111111-1111-4111-8111-111111111111", tenantId: "22222222-2222-4222-8222-222222222222",
  branchId: "33333333-3333-4333-8333-333333333333", roles: ["rm", "branch_head"], email: "t@example.test", name: "T",
};
const other = "44444444-4444-4444-8444-444444444444";
const run = async (found: boolean) => {
  const execute = vi.fn().mockResolvedValue({ rows: found ? [{ id: other }] : [] });
  const err = await assertAssigneeInBranch({ execute } as never, session as never, other).then(() => null, (e: Error) => e);
  return { err, query: new PgDialect().sqlToQuery(execute.mock.calls[0][0]) };
};

describe("who a task may be given to", () => {
  it("is the person's own branch without the switch", async () => {
    flags.taskAssignAnyBranch = false;
    const { query, err } = await run(false);
    expect(query.params).toContain(session.branchId);
    expect(err).toMatchObject({ status: 403, message: expect.stringContaining("your branch") });
  });
  it("is any active team member of the same firm with it", async () => {
    flags.taskAssignAnyBranch = true;
    const { query, err } = await run(true);
    expect(err).toBeNull();
    expect(query.params).not.toContain(session.branchId);
    expect(query.params).toContain(session.tenantId);
    expect(query.sql).toContain("status = 'active'");
    expect((await run(false)).err).toMatchObject({ status: 403 });
  });
});
