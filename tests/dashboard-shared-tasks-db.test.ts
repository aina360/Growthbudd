/** The desk's task queries run against the database with and without shared tasks. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";

const TEST_DB = process.env.TEST_DATABASE_URL;
type Row = Record<string, unknown>;

describe.skipIf(!TEST_DB)("desk tasks shared with the viewer — database", () => {
  const tenant = randomUUID();
  const me = randomUUID();
  const other = randomUUID();
  let withSystem: typeof import("@/db/client").withSystem;
  let withTenant: typeof import("@/db/client").withTenant;
  let sql: typeof import("drizzle-orm").sql;
  const q = async (t: ReturnType<typeof import("drizzle-orm").sql>) => withSystem(async (tx) => (await tx.execute(t)).rows as Row[]);

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    ({ withSystem, withTenant } = await import("@/db/client"));
    ({ sql } = await import("drizzle-orm"));
    await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${tenant}::uuid, 'Sh', 'Sh', ${"ARN-SH-" + tenant.slice(0, 6)})`);
    for (const [id, name] of [[me, "Me"], [other, "Other"]]) {
      await q(sql`INSERT INTO users (id, tenant_id, email, name, roles, status) VALUES (${id}::uuid, ${tenant}::uuid, ${"sh-" + id.slice(0, 8) + "@t.in"}, ${name}, ARRAY['owner']::text[], 'active')`);
    }
    for (const [title, assignee, shared] of [["My own", me, []], ["Shared with me", other, [me]], ["Not mine", other, []]] as const) {
      await q(sql`INSERT INTO tasks (tenant_id, subject_type, type, title, status, assignee_id, collaborator_ids, due_at)
                  VALUES (${tenant}::uuid, 'internal', 'follow_up', ${title}, 'open', ${assignee}::uuid, ${JSON.stringify(shared)}::jsonb, now())`);
    }
  });

  afterAll(async () => {
    if (!withSystem) return;
    for (const t of ["events_outbox", "task_history", "tasks", "users"]) {
      await q(sql`DELETE FROM ${sql.raw(t)} WHERE tenant_id = ${tenant}::uuid`).catch(() => {});
    }
    await q(sql`DELETE FROM tenants WHERE id = ${tenant}::uuid`).catch(() => {});
  });

  it("runs every task query, and counts the shared task only when asked", async () => {
    const { buildBookWindow } = await import("@/lib/dashboard/my/build-window");
    const desk = await import("@/lib/dashboard/my/desk");
    const { loadMyTasks } = await import("@/lib/dashboard/my/pipeline");
    const { loadActionCentre } = await import("@/lib/dashboard/my/actions");
    const { getDashboardThresholds } = await import("@/lib/dashboard/thresholds");
    const book = buildBookWindow({ scope: { kind: "rm", userId: me }, staff: [me], possessive: "My", period: "mtd", now: new Date() }).w;
    const t = getDashboardThresholds();

    for (const sharedTasks of [false, true]) {
      const w = { ...book, sharedTasks };
      const titles = await withTenant(tenant, async (tx) => {
        await desk.loadMyDay(tx, w, t, w.today);
        await desk.loadOverdue(tx, w, t);
        await desk.loadWorklist(tx, w, t, w.today);
        await desk.loadUpcoming(tx, w);
        await desk.loadTodayProgress(tx, w);
        await loadActionCentre(tx, w);
        return (await loadMyTasks(tx, w)).openRows.map((r) => r.title).sort();
      });
      expect(titles).toEqual(sharedTasks ? ["My own", "Shared with me"] : ["My own"]);
    }
  });
});
