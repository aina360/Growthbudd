/**
 * The daily task report against a real database: which tasks belong to a day, what is still
 * pending, and the claim that keeps the morning email to once a day.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";

const TEST_DB = process.env.TEST_DATABASE_URL;

const mails: Array<{ to: string; attachments?: Array<{ filename: string }> }> = [];
const flags = vi.hoisted(() => ({ dailyTaskReport: true, dailyAttendanceReport: false }));
vi.mock("@/lib/auth/license", () => ({
  loadTenantLicense: async () => ({ featureFlags: { ...flags }, isRestricted: false }),
}));
vi.mock("@/lib/comms/system-email", () => ({
  sendSystemEmail: async (m: { to: string }) => {
    mails.push(m);
    return { sent: true };
  },
}));

describe.skipIf(!TEST_DB)("daily task report — database", () => {
  const tenant = randomUUID();
  const other = randomUUID();
  const asha = randomUUID();
  const DAY = "2026-12-16";
  let withSystem: typeof import("@/db/client").withSystem;
  let withTenant: typeof import("@/db/client").withTenant;
  let sql: typeof import("drizzle-orm").sql;
  const q = async (t: ReturnType<typeof import("drizzle-orm").sql>) => withSystem(async (tx) => (await tx.execute(t)).rows);

  const addTask = (title: string, o: { tenant?: string; entry: string; due?: string | null; status?: string; completed?: string | null }) =>
    q(sql`
      INSERT INTO tasks (tenant_id, subject_type, type, title, status, assignee_id, created_by_id, entry_date, due_at, completed_at)
      VALUES (${o.tenant ?? tenant}::uuid, 'internal', 'custom', ${title}, ${o.status ?? "open"},
              ${o.tenant ? null : asha}::uuid, ${o.tenant ? null : asha}::uuid, ${o.entry}::date,
              ${o.due ?? null}::timestamptz, ${o.completed ?? null}::timestamptz)
    `);

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    ({ withSystem, withTenant } = await import("@/db/client"));
    ({ sql } = await import("drizzle-orm"));
    for (const [id, name] of [[tenant, "Daily"], [other, "Other"]]) {
      await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${id}::uuid, ${name}, ${name}, ${"ARN-DR-" + id.slice(0, 6)})`);
    }
    await q(sql`INSERT INTO users (id, tenant_id, email, name, roles, status) VALUES (${asha}::uuid, ${tenant}::uuid, ${"dr-" + asha.slice(0, 8) + "@t.in"}, 'Asha', ARRAY['owner']::text[], 'active')`);

    await addTask("given that day", { entry: DAY });
    await addTask("due that day", { entry: "2026-12-01", due: `${DAY}T00:00:00Z` });
    await addTask("done that day", { entry: "2026-12-01", status: "completed", completed: `${DAY}T12:00:00+05:30` });
    await addTask("old and untouched", { entry: "2026-12-01", due: "2026-12-02T00:00:00Z" });
    await addTask("given afterwards", { entry: "2026-12-17", due: `${DAY}T00:00:00Z` });
    await addTask("cancelled", { entry: DAY, status: "cancelled" });
    await addTask("another firm's", { tenant: other, entry: DAY });
  });

  afterAll(async () => {
    if (!withSystem) return;
    for (const id of [tenant, other]) {
      for (const t of ["task_history", "tasks", "audit_log", "dashboard_settings", "users"]) {
        await q(sql`DELETE FROM ${sql.raw(t)} WHERE tenant_id = ${id}::uuid`).catch(() => {});
      }
      await q(sql`DELETE FROM tenants WHERE id = ${id}::uuid`).catch(() => {});
    }
  });

  it("takes the day's tasks of one firm, and counts everything still open", async () => {
    const { loadDailyReport } = await import("@/lib/tasks/daily-report/load");
    const { report } = await withTenant(tenant, (tx) => loadDailyReport(tx, tenant, DAY));
    expect(report.sections.flatMap((s) => s.lines.map((l) => l.title)).sort()).toEqual(["done that day", "due that day", "given that day"]);
    expect(report.pendingTotal.pending).toBe(4);
    expect(report.summaryTotal).toMatchObject({ assignedTo: 3, completed: 1, pending: 2 });
  });

  it("emails the address on the firm's setting once for a day", async () => {
    const { firmsWithDailyReport, sendMorningReport } = await import("@/lib/tasks/daily-report/morning");
    const morning = new Date("2026-12-17T02:45:00Z");
    expect(await sendMorningReport(tenant, morning)).toBe("no_recipient");
    await q(sql`INSERT INTO dashboard_settings (tenant_id, settings) VALUES (${tenant}::uuid, '{"dailyTaskReport": {"to": "a@t.in"}}'::jsonb)`);
    expect(await sendMorningReport(tenant, morning)).toBe("sent");
    expect(await sendMorningReport(tenant, morning)).toBe("already_sent");
    expect(mails.map((m) => m.to)).toEqual(["a@t.in"]);
    expect(Array.isArray(await firmsWithDailyReport())).toBe(true);
  });

  it("sends a one-time request to that address alone, once, at any hour", async () => {
    const { sendRequestedReport } = await import("@/lib/tasks/daily-report/morning");
    const evening = new Date("2026-12-17T12:00:00Z");
    const ask = (date: string) =>
      q(sql`UPDATE dashboard_settings SET settings = jsonb_set(settings, '{dailyTaskReport,sendOnce}', ${JSON.stringify({ to: "b@t.in", date })}::jsonb) WHERE tenant_id = ${tenant}::uuid`);
    mails.length = 0;
    expect(await sendRequestedReport(tenant, evening)).toBe("none");
    await ask(DAY);
    expect(await sendRequestedReport(tenant, evening)).toBe("sent");
    expect(await sendRequestedReport(tenant, evening)).toBe("none");
    await ask("2026-12-10");
    expect(await sendRequestedReport(tenant, evening)).toBe("expired");
    expect(mails.map((m) => m.to)).toEqual(["b@t.in"]);
    expect(mails[0].attachments?.map((a) => a.filename)).toEqual([`daily-task-report-${DAY}.pdf`]);

    // A firm with the attendance report too gets it on the same mail.
    flags.dailyAttendanceReport = true;
    mails.length = 0;
    await ask(DAY);
    expect(await sendRequestedReport(tenant, evening)).toBe("sent");
    expect(mails[0].attachments?.map((a) => a.filename)).toEqual([
      `daily-task-report-${DAY}.pdf`,
      `daily-attendance-report-${DAY}.pdf`,
    ]);
    flags.dailyAttendanceReport = false;
  });
});
