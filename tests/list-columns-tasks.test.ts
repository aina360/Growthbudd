/**
 * The Tasks list's "Manage columns": the built-in columns, the fields a person
 * may add, and the loader behind them.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { taskColumns, taskPinned } from "@/lib/list-columns/task-columns";
import { taskExtraColumns, taskExtraOptions, taskFieldText } from "@/lib/list-columns/task-fields";
import type { SessionUser } from "@/lib/auth/session";
import { orderKeys } from "@/lib/list-columns/prefs";

// The fields module opens the database pool as it is imported: point it at the test database first.
vi.hoisted(() => {
  if (!process.env.TEST_DATABASE_URL) return;
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  process.env.APP_DATABASE_URL = "";
  process.env.ALLOW_SYSTEM_TX = "1";
});

describe("Tasks columns", () => {
  it("leads with the task, or with the client where the firm asks for that", () => {
    const usual = taskColumns({ clientFirst: false, showPan: true }).map((c) => c.key);
    expect(usual).toEqual(["title", "client", "pan", "due", "priority", "assignee", "source"]);
    const first = taskColumns({ clientFirst: true, showPan: false }).map((c) => c.key);
    expect(first.slice(0, 2)).toEqual(["client", "title"]);
    // A saved order never moves what is pinned.
    expect(orderKeys(first, ["due", "client"], taskPinned(true)).slice(0, 3)).toEqual(["client", "title", "due"]);
  });

  it("has a Status column only where the firm's list has a Status box", () => {
    const keys = taskColumns({ clientFirst: false, showPan: false, statusColumn: true }).map((c) => c.key);
    expect(keys.slice(keys.indexOf("due"), keys.indexOf("priority") + 1)).toEqual(["due", "status", "priority"]);
    expect(taskColumns({ clientFirst: false, showPan: false }).some((c) => c.key === "status")).toBe(false);
  });

  it("writes a value as a person reads it", () => {
    expect(taskFieldText("2026-12-31 15:05", { key: "created", kind: "datetime" })).toBe("31 Dec 2026, 3:05 PM");
    expect(taskFieldText("2026-12-31", { key: "entry", kind: "datetime" })).toBe("31 Dec 2026");
    // A due date picked without a time is stored at midnight UTC, and shows none.
    expect(taskFieldText("2026-12-31T00:00:00Z", { key: "due_date", kind: "date" })).not.toContain(":");
    expect(taskFieldText("2026-12-31T10:00:00Z", { key: "due_date", kind: "date" })).toContain(":");
    expect(taskFieldText(false, { key: "requires_approval", kind: "bool" })).toBe("No");
    expect(taskFieldText(null, { key: "description", kind: "text" })).toBe("");
  });
});

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("loadTaskExtra against the database", () => {
  const tenant = crypto.randomUUID();
  const rm = crypto.randomUUID();
  const client = crypto.randomUUID();
  const task = crypto.randomUUID();
  const session = { tenantId: tenant, userId: rm, roles: ["owner"], permissions: null, name: "Riya RM" } as unknown as SessionUser;
  let withSystem: typeof import("@/db/client").withSystem;
  let withTenant: typeof import("@/db/client").withTenant;
  let sql: typeof import("drizzle-orm").sql;
  let load: typeof import("@/lib/list-columns/task-fields").loadTaskExtra;
  const q = (t: ReturnType<typeof import("drizzle-orm").sql>) => withSystem((tx) => tx.execute(t));

  beforeAll(async () => {
    ({ withSystem, withTenant } = await import("@/db/client"));
    ({ sql } = await import("drizzle-orm"));
    ({ loadTaskExtra: load } = await import("@/lib/list-columns/task-fields"));
    await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${tenant}::uuid, 'Task Firm', 'Task Firm', ${"ARN-TK-" + tenant.slice(0, 6)})`);
    await q(sql`INSERT INTO users (id, tenant_id, email, name, roles, status) VALUES (${rm}::uuid, ${tenant}::uuid, ${"tk-" + rm.slice(0, 6) + "@t.in"}, 'Riya RM', ARRAY['owner']::text[], 'active')`);
    await q(sql`INSERT INTO investors (id, tenant_id, pan, name, email, phone, rm_id, address)
                VALUES (${client}::uuid, ${tenant}::uuid, ${"ZZZPT" + tenant.slice(0, 4).toUpperCase() + "9Z"}, 'Test Client', 'c@t.in', '9999999999', ${rm}::uuid, '{"city":"Surat"}'::jsonb)`);
    await q(sql`INSERT INTO tasks (id, tenant_id, subject_type, subject_id, related_investor_id, type, title, assignee_id, created_by_id, meta)
                VALUES (${task}::uuid, ${tenant}::uuid, 'investor', ${client}::uuid, ${client}::uuid, 'purchase', 'Buy', ${rm}::uuid, ${rm}::uuid,
                        '{"boValue": 5000, "checklist": [{"id":"a","text":"one","done":true},{"id":"b","text":"two","done":false}]}'::jsonb)`);
  }, 60_000);

  afterAll(async () => {
    if (!withSystem) return;
    await q(sql`DELETE FROM tasks WHERE tenant_id = ${tenant}::uuid`).catch(() => {});
    await q(sql`DELETE FROM investors WHERE tenant_id = ${tenant}::uuid`).catch(() => {});
    await q(sql`DELETE FROM users WHERE tenant_id = ${tenant}::uuid`).catch(() => {});
    await q(sql`DELETE FROM tenants WHERE id = ${tenant}::uuid`).catch(() => {});
  });

  it("runs EVERY field without a SQL error, and reads the ones set", async () => {
    const columns = await taskExtraColumns(session);
    const keys = taskExtraOptions(columns).map((o) => o.key);
    expect(new Set(keys).size).toBe(keys.length);
    const got = await withTenant(tenant, (tx) => load(tx, session, [task], keys, columns));
    const v = got[task];
    expect(v.sub_tasks).toBe("1 of 2");
    expect(v.req_amount).toContain("5,000");
    expect(v.client_city).toBe("Surat");
    expect(v.client_rm).toBe("Riya RM");
    expect(v.created_by).toBe("Riya RM");
  });
});
