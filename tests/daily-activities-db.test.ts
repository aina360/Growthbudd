/**
 * Daily Activities against the database: record, search, filters, edit, delete,
 * whose days a viewer reaches, that one firm never sees another's, and that
 * migration 0371 switches it on for Khushi Wealth's ARN alone.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ensureStarterPackage } from "./helpers/starter-package";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("daily activities against the database", () => {
  const tenant = crypto.randomUUID();
  const other = crypto.randomUUID();
  const owner = crypto.randomUUID();
  const rm = crypto.randomUUID();
  const gone = crypto.randomUUID();
  const outsider = crypto.randomUUID();
  let withSystem: typeof import("@/db/client").withSystem;
  let withTenant: typeof import("@/db/client").withTenant;
  let sql: typeof import("drizzle-orm").sql;
  let svc: typeof import("@/lib/daily-activities/service");
  let entry: typeof import("@/lib/daily-activities/entry");

  const q = (t: ReturnType<typeof import("drizzle-orm").sql>) => withSystem((tx) => tx.execute(t));
  const everyone = { tenantId: tenant, userId: owner, seesAll: true };
  const mine = { tenantId: tenant, userId: rm, seesAll: false };
  const run = <T>(fn: (tx: Parameters<Parameters<typeof withTenant>[1]>[0]) => Promise<T>) => withTenant(tenant, fn, { userId: owner });
  const list = (params: Record<string, string> = {}, viewer = everyone) =>
    run((tx) => svc.listActivities(tx, viewer, entry.parseActivityFilter(params)));
  const add = (userId: string, activityDate: string, tasks: [string, string][], viewer = everyone) =>
    run((tx) => svc.createActivity(tx, viewer, entry.ActivityCreateBody.parse({
      userId, activityDate, tasks: tasks.map(([task, status]) => ({ task, status })),
    })));

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    ({ withSystem, withTenant } = await import("@/db/client"));
    ({ sql } = await import("drizzle-orm"));
    svc = await import("@/lib/daily-activities/service");
    entry = await import("@/lib/daily-activities/entry");
    for (const t of [tenant, other]) {
      await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${t}::uuid, 'Activity Firm', 'Activity Firm', ${"ARN-DA-" + t.slice(0, 8)})`);
    }
    const people: [string, string, string, string][] = [
      [owner, tenant, "Owner", "active"],
      [rm, tenant, "Kiran Patel", "active"],
      [gone, tenant, "Left Already", "offboarded"],
      [outsider, other, "Other Firm Person", "active"],
    ];
    for (const [id, t, name, status] of people) {
      await q(sql`INSERT INTO users (id, tenant_id, email, name, roles, status) VALUES (${id}::uuid, ${t}::uuid, ${"da-" + id.slice(0, 8) + "@t.in"}, ${name}, ARRAY['owner']::text[], ${status})`);
    }
  }, 60_000);

  afterAll(async () => {
    if (!withSystem) return;
    for (const t of [tenant, other]) {
      for (const table of ["daily_activities", "audit_log", "subscriptions", "users"]) {
        await q(sql.raw(`DELETE FROM ${table} WHERE tenant_id = '${t}'`)).catch(() => {});
      }
      await q(sql`DELETE FROM tenants WHERE id = ${t}::uuid`).catch(() => {});
    }
  });

  it("records a day with its tasks and lists it newest first", async () => {
    const created = await add(rm, "2026-12-16", [["KYC papers for Meera 100%", "completed"], ["Call Rohan", "pending"]]);
    expect(created).toMatchObject({
      userId: rm, userName: "Kiran Patel", activityDate: "2026-12-16", createdByName: "Owner",
      tasks: [{ task: "KYC papers for Meera 100%", status: "completed" }, { task: "Call Rohan", status: "pending" }],
    });
    await add(owner, "2026-12-17", [["Branch meeting", "in_progress"]]);
    expect((await list()).rows.map((r) => r.userName)).toEqual(["Owner", "Kiran Patel"]);
  });

  it("searches the task and the name, taking % literally, and filters by date, member and status", async () => {
    const names = async (params: Record<string, string>) => (await list(params)).rows.map((r) => r.userName);
    expect(await names({ q: "rohan" })).toEqual(["Kiran Patel"]);
    expect(await names({ q: "kiran" })).toEqual(["Kiran Patel"]);
    expect(await names({ q: "%" })).toEqual(["Kiran Patel"]);
    expect(await names({ q: "_" })).toEqual([]);
    // The word "status" is in the stored JSON but in no task.
    expect(await names({ q: "status" })).toEqual([]);
    expect(await names({ activity_from: "2026-12-17" })).toEqual(["Owner"]);
    expect(await names({ activity_to: "2026-12-16" })).toEqual(["Kiran Patel"]);
    expect(await names({ member: rm })).toEqual(["Kiran Patel"]);
    expect(await names({ status: "pending" })).toEqual(["Kiran Patel"]);
    expect(await names({ status: "pending,in_progress" })).toEqual(["Owner", "Kiran Patel"]);
    expect(await names({ status: "completed", member: owner })).toEqual([]);
    expect((await list({ q: "nobody" })).hasAny).toBe(true);
  });

  it("someone without the firm view reaches only their own days", async () => {
    const own = await list({}, mine);
    expect(own.rows.map((r) => r.userName)).toEqual(["Kiran Patel"]);
    expect((await list({ member: owner }, mine)).total).toBe(0);
    const [theirs] = (await list({ member: owner })).rows;
    expect(await run((tx) => svc.getActivity(tx, mine, theirs.id))).toBeNull();
    await expect(run((tx) => svc.updateActivity(tx, mine, theirs.id, { activityDate: "2026-12-01" }))).rejects.toMatchObject({ status: 404 });
    await expect(run((tx) => svc.deleteActivity(tx, mine, theirs.id))).rejects.toMatchObject({ status: 404 });
    await expect(add(owner, "2026-12-17", [["x", "pending"]], mine)).rejects.toMatchObject({ status: 403 });
    const [ownEntry] = own.rows;
    await expect(run((tx) => svc.updateActivity(tx, mine, ownEntry.id, { userId: owner }))).rejects.toMatchObject({ status: 403 });
    expect((await run((tx) => svc.listActivityMembers(tx, mine))).map((u) => u.name)).toEqual(["Kiran Patel"]);
    expect(await run((tx) => svc.listActivityFilterMembers(tx, mine))).toEqual([]);
  });

  it("records only an active team member of the same firm", async () => {
    for (const who of [outsider, gone, crypto.randomUUID()]) {
      await expect(add(who, "2026-12-17", [["x", "pending"]])).rejects.toMatchObject({ status: 400 });
    }
    expect((await run((tx) => svc.listActivityMembers(tx, everyone))).map((u) => u.name)).toEqual(["Kiran Patel", "Owner"]);
  });

  it("edits the lines, keeps a colleague who has left, and deletes softly", async () => {
    const [kiran] = (await list({ member: rm })).rows;
    await q(sql`UPDATE users SET status = 'offboarded' WHERE id = ${rm}::uuid`);
    const edited = await run((tx) => svc.updateActivity(tx, everyone, kiran.id, { userId: rm, tasks: [{ task: "Done it all", status: "completed" }] }));
    expect(edited).toMatchObject({ userName: "Kiran Patel", activityDate: "2026-12-16", tasks: [{ task: "Done it all", status: "completed" }] });
    expect((await run((tx) => svc.listActivityFilterMembers(tx, everyone))).map((u) => u.name)).toEqual(["Kiran Patel", "Owner"]);

    await run((tx) => svc.deleteActivity(tx, everyone, kiran.id));
    expect((await list({ member: rm })).total).toBe(0);
    const kept = await q(sql`SELECT deleted_at FROM daily_activities WHERE id = ${kiran.id}::uuid`);
    expect((kept.rows[0] as { deleted_at: unknown }).deleted_at).toBeTruthy();
  });

  it("another firm cannot read it", async () => {
    const [first] = (await list()).rows;
    const theirs = { tenantId: other, userId: outsider, seesAll: true };
    await withTenant(other, async (tx) => {
      expect(await svc.getActivity(tx, theirs, first.id)).toBeNull();
      expect((await svc.listActivities(tx, theirs, entry.parseActivityFilter({}))).total).toBe(0);
      // Row-level security alone, without the tenant condition the service adds.
      const raw = await tx.execute(sql`SELECT id FROM daily_activities WHERE id = ${first.id}::uuid`);
      const bypass = await tx.execute(sql`SELECT rolsuper OR rolbypassrls AS yes FROM pg_roles WHERE rolname = current_user`);
      if (!(bypass.rows[0] as { yes: boolean }).yes) expect(raw.rows).toHaveLength(0);
    });
  });

  it("migration 0371 switches it on for ARN 195636 only, keeping the firm's other flags", async () => {
    await ensureStarterPackage(q, sql);
    const khushi = crypto.randomUUID();
    const longer = crypto.randomUUID(); // an ARN that merely contains the digits
    const firms: [string, string][] = [[khushi, "ARN-195636"], [longer, "ARN-1956361"]];
    try {
      for (const [id, arn] of firms) {
        await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${id}::uuid, 'Switch T', 'Switch T', ${arn})`);
        await q(sql`INSERT INTO subscriptions (tenant_id, package_id, package_key, status, feature_flags_override)
          SELECT ${id}::uuid, p.id, p.key, 'active', '{"zohoImport": true}'::jsonb FROM packages p WHERE p.key = 'starter'`);
      }
      const file = readFileSync(join(__dirname, "../drizzle/migrations/0371_daily_activities.sql"), "utf8");
      // The switch-on only: the table above it is already there.
      const switchOn = file.slice(file.indexOf("SELECT set_config('app.is_platform_admin'"));
      for (let pass = 0; pass < 2; pass++) await withSystem((tx) => tx.execute(sql.raw(switchOn)));

      const flags = await q(sql`SELECT tenant_id, feature_flags_override AS f FROM subscriptions WHERE tenant_id IN (${khushi}::uuid, ${longer}::uuid)`);
      const of = (id: string) => (flags.rows as { tenant_id: string; f: unknown }[]).find((r) => r.tenant_id === id)?.f;
      expect(of(khushi)).toEqual({ zohoImport: true, dailyActivities: true });
      expect(of(longer)).toEqual({ zohoImport: true });
    } finally {
      for (const [id] of firms) {
        await q(sql`DELETE FROM subscriptions WHERE tenant_id = ${id}::uuid`).catch(() => {});
        await q(sql`DELETE FROM tenants WHERE id = ${id}::uuid`).catch(() => {});
      }
    }
  });
});
