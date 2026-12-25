/**
 * Completing a task through the real routes and database: at a firm with the
 * switch, each open, assigned sub-task becomes that person's task, only once;
 * at a firm without it nothing is made.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";

const TEST_DB = process.env.TEST_DATABASE_URL;
const session = { userId: "", tenantId: "", name: "Owner", branchId: null as string | null, roles: ["owner"], permissions: null as string[] | null };
const flags: Record<string, boolean> = {};
vi.mock("@/lib/auth/session", async (orig) => ({ ...(await orig<object>()), requireSession: async () => ({ ...session }) }));
vi.mock("@/lib/auth/license", async (orig) => ({
  ...(await orig<object>()),
  assertActiveLicense: async () => {},
  loadTenantLicense: async () => ({ featureFlags: { ...flags }, isRestricted: false }),
}));

type Row = Record<string, unknown>;
describe.skipIf(!TEST_DB)("open sub-tasks become tasks — database", () => {
  const tenant = randomUUID();
  const owner = randomUUID();
  const member = randomUUID();
  let withSystem: typeof import("@/db/client").withSystem;
  let sql: typeof import("drizzle-orm").sql;
  const q = async (t: ReturnType<typeof import("drizzle-orm").sql>) => withSystem(async (tx) => (await tx.execute(t)).rows as Row[]);

  const checklist = () => [
    { id: "a", text: "Collect the signed form", done: false, status: "assigned_to_other", assigneeId: member },
    { id: "b", text: "Already done", done: true, status: "completed", assigneeId: member },
    { id: "c", text: "Nobody's", done: false, status: "not_started", assigneeId: null },
  ];

  const newTask = async () => {
    const id = randomUUID();
    await q(sql`INSERT INTO tasks (id, tenant_id, subject_type, type, title, priority, status, assignee_id, created_by_id, meta)
                VALUES (${id}::uuid, ${tenant}::uuid, 'internal', 'follow_up', 'Main work', 'high', 'open', ${owner}::uuid, ${owner}::uuid,
                        ${JSON.stringify({ checklist: checklist() })}::jsonb)`);
    return id;
  };
  const patch = async (id: string, body: Row) => {
    const { PATCH } = await import("@/app/api/tasks/[id]/route");
    const res = await PATCH(
      new NextRequest(`http://t.in/api/tasks/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
      { params: Promise.resolve({ id }) },
    );
    return res.status;
  };
  const carried = (from: string) =>
    q(sql`SELECT title, assignee_id::text AS assignee_id, created_by_id::text AS created_by_id, status, priority
            FROM tasks WHERE tenant_id = ${tenant}::uuid AND meta -> 'fromSubTask' ->> 'taskId' = ${from}`);

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    ({ withSystem } = await import("@/db/client"));
    ({ sql } = await import("drizzle-orm"));
    Object.assign(session, { userId: owner, tenantId: tenant });
    await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${tenant}::uuid, 'St', 'St', ${"ARN-ST-" + tenant.slice(0, 6)})`);
    for (const [id, name] of [[owner, "Owner"], [member, "Member"]]) {
      await q(sql`INSERT INTO users (id, tenant_id, email, name, roles, status) VALUES (${id}::uuid, ${tenant}::uuid, ${"st-" + id.slice(0, 8) + "@t.in"}, ${name}, ARRAY['owner']::text[], 'active')`);
    }
  });

  afterAll(async () => {
    if (!withSystem) return;
    for (const t of ["events_outbox", "task_history", "tasks", "notifications", "audit_log", "users"]) {
      await q(sql`DELETE FROM ${sql.raw(t)} WHERE tenant_id = ${tenant}::uuid`).catch(() => {});
    }
    await q(sql`DELETE FROM tenants WHERE id = ${tenant}::uuid`).catch(() => {});
  });

  it("makes nothing at a firm without the switch", async () => {
    delete flags.subTasksBecomeTasks;
    const id = await newTask();
    expect(await patch(id, { status: "completed" })).toBe(200);
    expect(await carried(id)).toHaveLength(0);
  });

  it("opens the open, assigned sub-task as that person's task, once", async () => {
    flags.subTasksBecomeTasks = true;
    const id = await newTask();
    expect(await patch(id, { status: "completed" })).toBe(200);
    expect(await carried(id)).toEqual([
      { title: "Collect the signed form", assignee_id: member, created_by_id: owner, status: "open", priority: "high" },
    ]);
    const [main] = await q(sql`SELECT meta FROM tasks WHERE id = ${id}::uuid`);
    const items = (main.meta as { checklist: Array<{ id: string; movedToTaskId?: string }> }).checklist;
    expect(items.filter((c) => c.movedToTaskId).map((c) => c.id)).toEqual(["a"]);

    // Reopened and completed again, then saved without the mark: still one task.
    expect(await patch(id, { status: "open" })).toBe(200);
    expect(await patch(id, { status: "completed" })).toBe(200);
    expect(await patch(id, { checklist: checklist() })).toBe(200);
    expect(await carried(id)).toHaveLength(1);
  });

  it("does the same from the bulk bar", async () => {
    flags.subTasksBecomeTasks = true;
    const id = await newTask();
    const { POST } = await import("@/app/api/tasks/bulk/route");
    const res = await POST(new NextRequest("http://t.in/api/tasks/bulk", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "status", ids: [id], value: "completed" }),
    }));
    expect(res.status).toBe(200);
    expect(await carried(id)).toHaveLength(1);
  });
});
