/**
 * Task owner (We Care, flag taskOwnerPicker): who a task may be said to be from.
 */
import { describe, expect, it, vi } from "vitest";

const flags: Record<string, boolean> = {};
vi.mock("@/lib/auth/license", () => ({ loadTenantLicense: async () => ({ featureFlags: flags }) }));

const { resolveTaskOwner } = await import("@/lib/tasks/owner-server");

const session = { tenantId: "t1", userId: "me" };
const tx = (row: { id: string; status: string } | undefined) => ({
  select: () => ({ from: () => ({ where: () => ({ limit: async () => (row ? [row] : []) }) }) }),
});

describe("the task owner", () => {
  it("is the person entering the task when none is chosen", async () => {
    await expect(resolveTaskOwner(tx(undefined), session, undefined)).resolves.toBe("me");
    await expect(resolveTaskOwner(tx(undefined), session, "me")).resolves.toBe("me");
  });
  it("cannot be someone else unless the firm's switch is on", async () => {
    flags.taskOwnerPicker = false;
    await expect(resolveTaskOwner(tx({ id: "u2", status: "active" }), session, "u2")).rejects.toMatchObject({ status: 403 });
  });
  it("is an active team member of this firm", async () => {
    flags.taskOwnerPicker = true;
    await expect(resolveTaskOwner(tx({ id: "u2", status: "active" }), session, "u2")).resolves.toBe("u2");
    await expect(resolveTaskOwner(tx({ id: "u3", status: "offboarded" }), session, "u3")).rejects.toMatchObject({ status: 400 });
    await expect(resolveTaskOwner(tx(undefined), session, "u4")).rejects.toMatchObject({ status: 400 });
  });
});
