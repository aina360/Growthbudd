/** A repeating task: its next date, and one next occurrence however often it is completed. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { advanceDue, spawnNextOccurrence } from "@/lib/tasks/recurrence";

const ist = (day: string, time = "10:00") => new Date(`${day}T${time}:00+05:30`);
const next = (day: string, freq: string, time?: string) => new Date(advanceDue(ist(day, time), freq).getTime() + 5.5 * 3600_000).toISOString().slice(0, 16);

describe("the next date", () => {
  it("keeps the day, or the month's last one", () => {
    expect(next("2027-01-31", "monthly")).toBe("2027-02-28T10:00");
    expect(next("2027-01-15", "monthly")).toBe("2027-02-15T10:00");
    expect(next("2026-11-30", "quarterly")).toBe("2027-02-28T10:00");
    expect(next("2028-02-29", "yearly")).toBe("2029-02-28T10:00");
    expect(next("2026-12-31", "daily")).toBe("2027-01-01T10:00");
    expect(next("2026-12-28", "weekly")).toBe("2027-01-04T10:00");
  });
  it("counts India's day for a task due at midnight", () => {
    expect(next("2027-01-31", "monthly", "00:00")).toBe("2027-02-28T00:00");
    expect(next("2027-02-01", "monthly", "00:00")).toBe("2027-03-01T00:00");
  });
});

const TEST_DB = process.env.TEST_DATABASE_URL;
describe.skipIf(!TEST_DB)("the next occurrence", () => {
  const tenant = crypto.randomUUID();
  const [me, buddy] = [1, 2].map(() => crypto.randomUUID());
  const first = crypto.randomUUID();
  let sys: typeof import("@/db/client").withSystem;
  let sql: typeof import("drizzle-orm").sql;
  const q = (t: any) => sys((tx) => tx.execute(t));
  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    ({ withSystem: sys } = await import("@/db/client"));
    ({ sql } = await import("drizzle-orm"));
    await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${tenant}::uuid, 'Repeat', 'Repeat', ${"ARN-RE-" + tenant.slice(0, 8)})`);
    for (const id of [me, buddy]) await q(sql`INSERT INTO users (id, tenant_id, email, name, roles, status) VALUES (${id}::uuid, ${tenant}::uuid, ${`${id.slice(0, 8)}@example.test`}, 'U', ARRAY['rm']::text[], 'active')`);
    await q(sql`INSERT INTO tasks (id, tenant_id, subject_type, assignee_id, title, type, priority, status, due_at, recurrence, meta)
      VALUES (${first}::uuid, ${tenant}::uuid, 'general', ${me}::uuid, 'Monthly MIS', 'follow_up', 'normal', 'completed', '2027-01-07T10:00:00+05:30', 'weekly',
        ${JSON.stringify({ checklist: [{ id: "a", text: "Collect", done: true, status: "completed", doneAt: "2027-01-07" }, { id: "b", text: "Send", done: false, assigneeId: buddy, assigneeName: "U", movedToTaskId: "x" }] })}::jsonb)`);
  }, 60_000);
  afterAll(async () => {
    if (!sys) return;
    for (const t of ["audit_log", "tasks", "users"]) await q(sql.raw(`DELETE FROM ${t} WHERE tenant_id = '${tenant}'`)).catch(() => {});
    await q(sql`DELETE FROM tenants WHERE id = ${tenant}::uuid`).catch(() => {});
  });
  const complete = async (id: string) => sys(async (tx) => {
    const { tasks } = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const [t] = await tx.select().from(tasks).where(eq(tasks.id, id));
    return spawnNextOccurrence(tx as any, t, me);
  });

  it("comes once, with the sub-tasks still to do, also when the task is reopened and completed again", async () => {
    const second = await complete(first);
    expect(second).toBeTruthy();
    const row = (await q(sql`SELECT due_at, recurrence_parent_id AS parent, meta FROM tasks WHERE id = ${second}::uuid`)).rows[0] as any;
    expect(new Date(row.due_at).toISOString()).toBe(ist("2027-01-14").toISOString());
    expect(row.parent).toBe(first);
    expect(row.meta.checklist.map((c: any) => [c.text, c.done, c.status, c.assigneeId ?? null, "movedToTaskId" in c])).toEqual([["Collect", false, "not_started", null, false], ["Send", false, "not_started", buddy, false]]);
    expect(await complete(first)).toBeNull(); // completed again
    const third = await complete(second!);
    expect(third).toBeTruthy();
    expect(await complete(first)).toBeNull(); // the series has moved on
    // The next one was deleted: completing again brings it back.
    await q(sql`UPDATE tasks SET deleted_at = now() WHERE id = ${third}::uuid`);
    expect(await complete(second!)).toBeTruthy();
  }, 60_000);
});
