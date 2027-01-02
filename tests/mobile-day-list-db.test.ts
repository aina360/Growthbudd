/**
 * Against the database: each "My day" tile in the app counts exactly the rows
 * its list opens (?my_day=<tile>:<date>), for the India day: the viewer's own, and
 * for meetings the ones their Meetings list shows.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { DAY_TILES, parseDayTile } from "@/lib/mobile/day-list";

const TEST_DB = process.env.TEST_DATABASE_URL;
const state = vi.hoisted(() => ({ session: null as any }));
vi.mock("@/lib/auth/session", async (orig) => ({ ...(await orig<object>()), requireSession: async () => state.session }));
vi.mock("@/lib/auth/license", async (orig) => ({
  ...(await orig<object>()),
  loadTenantLicense: async () => ({ featureFlags: {}, allowedFields: null, allowedNav: null, restricted: false }),
  assertModuleEnabled: async () => {},
}));

it("reads a tile only for its own module's list", () => {
  expect(parseDayTile("leads_followups:2026-12-31", "leads")).toEqual({ tile: "leads_followups", date: "2026-12-31" });
  for (const bad of [null, "", "leads_followups", "leads_followups:31-12-2026", "leads_all:2026-12-31", "tasks_pending:2026-12-31"]) expect(parseDayTile(bad, "leads")).toBeNull();
});

describe.skipIf(!TEST_DB)("My day tiles and their lists", () => {
  const tenant = crypto.randomUUID();
  const [me, other] = [1, 2].map(() => crypto.randomUUID());
  const DAY = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
  const day = (offset: number) => new Date(Date.parse(DAY) + offset * 864e5).toISOString().slice(0, 10);
  /** A time on an India day. */
  const at = (time: string, offset = 0) => `${day(offset)}T${time}:00+05:30`;
  let q: (t: any) => Promise<any>;
  let sql: typeof import("drizzle-orm").sql;

  const summary = async (date = DAY) => {
    const { GET } = await import("@/app/api/mobile/day-summary/route");
    const r = await (await GET(new NextRequest(`http://localhost/api/mobile/day-summary?date=${date}`))).json();
    return {
      tasks_completed: r.tasks.completed, tasks_pending: r.tasks.pending, tasks_overdue: r.tasks.overdue,
      meetings_scheduled: r.meetings.scheduled, meetings_completed: r.meetings.completed, meetings_due: r.meetings.due, meetings_overdue: r.meetings.overdue,
      leads_new: r.leads.new, leads_followups: r.leads.followups, calls_logged: r.calls.logged,
    } as Record<string, number | null>;
  };
  const LISTS: Record<string, [string, () => Promise<any>, string]> = {
    leads: ["leads", () => import("@/app/api/leads/route"), "name"],
    tasks: ["tasks", () => import("@/app/api/tasks/route"), "title"],
    meetings: ["meetings", () => import("@/app/api/review-meetings/route"), "subject"],
    calls: ["activities", () => import("@/app/api/activities/route"), "subject"],
  };
  const list = async (tile: string, date = DAY): Promise<string[]> => {
    const [key, load, name] = LISTS[tile.split("_")[0]];
    const status = tile === "tasks_completed" ? "&status=completed" : tile.startsWith("tasks_") ? "&status=open,in_progress,blocked" : "";
    const { GET } = await load();
    const res = await GET(new NextRequest(`http://localhost/api/${key}?my_day=${tile}:${date}${status}`));
    expect(res.status).toBe(200);
    return (await res.json())[key].map((r: any) => r[name]).sort();
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    const { withSystem } = await import("@/db/client");
    ({ sql } = await import("drizzle-orm"));
    q = (t) => withSystem((tx) => tx.execute(t));
    await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${tenant}::uuid, 'Day', 'Day', ${"ARN-DY-" + tenant.slice(0, 8)})`);
    for (const [id, name, role] of [[me, "Me", "owner"], [other, "Other", "rm"]]) {
      await q(sql`INSERT INTO users (id, tenant_id, email, name, roles, status) VALUES (${id}::uuid, ${tenant}::uuid, ${`${id.slice(0, 8)}@example.test`}, ${name}, ARRAY[${role}]::text[], 'active')`);
    }
    const lead = (name: string, who: string, stage: string, created: string, followUp: string | null) => q(sql`
      INSERT INTO leads (id, tenant_id, name, phone, stage, source, owner_id, created_at, next_follow_up_at)
      VALUES (gen_random_uuid(), ${tenant}::uuid, ${name}, '9876500000', ${stage}, 'other', ${who}::uuid, ${created}::timestamptz, ${followUp}::timestamptz)`);
    await lead("Early today", me, "contacted", at("10:00", -5), at("00:30"));
    await lead("Late today", me, "contacted", at("10:00", -5), at("23:30"));
    await lead("Tomorrow", me, "contacted", at("10:00", -5), at("00:30", 1));
    await lead("Lost today", me, "lost", at("10:00", -5), at("11:00"));
    await lead("Colleague today", other, "contacted", at("10:00"), at("11:00"));
    await lead("New today", me, "new", at("02:00"), null);
    const task = (title: string, who: string, status: string, due: string, done: string | null = null) => q(sql`
      INSERT INTO tasks (id, tenant_id, subject_type, title, type, status, assignee_id, created_by_id, due_at, completed_at)
      VALUES (gen_random_uuid(), ${tenant}::uuid, 'internal', ${title}, 'other', ${status}, ${who}::uuid, ${me}::uuid, ${due}::timestamptz, ${done}::timestamptz)`);
    await task("Due today", me, "open", at("01:00"));
    await task("Blocked today", me, "blocked", at("18:00"));
    await task("Overdue", me, "open", at("18:00", -1));
    await task("Done today", me, "completed", at("18:00", -3), at("03:00"));
    await task("Done yesterday", me, "completed", at("18:00"), at("23:00", -1));
    await task("Colleague's", other, "open", at("12:00"));
    const meeting = (subject: string, who: string, status: string, when: string, attendees: unknown[] = []) => q(sql`
      INSERT INTO review_meetings (id, tenant_id, with_name, subject, rm_id, meeting_type, meeting_mode, meeting_date, status, attendees)
      VALUES (gen_random_uuid(), ${tenant}::uuid, 'Someone', ${subject}, ${who}::uuid, 'discovery_call', 'phone', ${when}::timestamptz, ${status}, ${JSON.stringify(attendees)}::jsonb)`);
    await meeting("Mine", me, "scheduled", at("23:59"));
    await meeting("Attending", other, "confirmed", at("23:59"), [{ kind: "user", refId: me, name: "Me" }]);
    await meeting("Missed this morning", me, "scheduled", at("00:00"));
    await meeting("Missed last week", me, "in_progress", at("11:00", -7));
    await meeting("Colleague missed", other, "scheduled", at("11:00", -1));
    await meeting("Did not come", me, "no_show", at("00:00"));
    await meeting("Held", me, "completed", at("09:00"));
    await meeting("Cancelled", me, "cancelled", at("09:00"));
    await meeting("Not mine", other, "scheduled", at("23:59"));
    await meeting("Next day", me, "scheduled", at("15:00", 1));
    const activity = (subject: string, who: string, kind: string, when: string) => q(sql`
      INSERT INTO activities (id, tenant_id, subject_type, subject_id, subject_name, kind, subject, occurred_at, owner_user_id)
      VALUES (gen_random_uuid(), ${tenant}::uuid, 'lead', gen_random_uuid(), 'Someone', ${kind}, ${subject}, ${when}::timestamptz, ${who}::uuid)`);
    await activity("My call", me, "call", at("00:10"));
    await activity("My visit", me, "visit", at("12:00"));
    await activity("Their call", other, "call", at("12:00"));
    await activity("Old call", me, "call", at("12:00", -1));
  }, 60_000);
  afterAll(async () => {
    if (!q) return;
    for (const t of ["activities", "review_meetings", "tasks", "leads", "users"]) await q(sql.raw(`DELETE FROM ${t} WHERE tenant_id = '${tenant}'`)).catch(() => {});
    await q(sql`DELETE FROM tenants WHERE id = ${tenant}::uuid`).catch(() => {});
  });

  it("opens exactly what it counted, whether the person sees the firm or only their own", async () => {
    const want: Record<string, string[]> = {
      tasks_completed: ["Done today"], tasks_pending: ["Blocked today", "Due today"], tasks_overdue: ["Overdue"],
      meetings_scheduled: ["Attending", "Did not come", "Held", "Mine", "Missed this morning"], meetings_completed: ["Held"], meetings_due: ["Attending", "Mine"],
      meetings_overdue: ["Missed last week", "Missed this morning"],
      leads_new: ["New today"], leads_followups: ["Early today", "Late today"], calls_logged: ["My call"],
    };
    // The owner's Meetings list is the firm's.
    const firm: Record<string, string[]> = { meetings_scheduled: ["Not mine"], meetings_due: ["Not mine"], meetings_overdue: ["Colleague missed"] };
    for (const role of ["owner", "rm"]) {
      state.session = { userId: me, tenantId: tenant, branchId: null, roles: [role], permissions: null, mobile: true };
      const counts = await summary();
      for (const tile of DAY_TILES) {
        const rows = [...want[tile], ...(role === "owner" ? firm[tile] ?? [] : [])].sort();
        expect([role, tile, await list(tile)]).toEqual([role, tile, rows]);
        expect([role, tile, counts[tile]]).toEqual([role, tile, rows.length]);
      }
    }
  }, 90_000);

  it("says what yesterday left open, and the overdue figure is the Meetings list's own", async () => {
    for (const [role, left, late] of [["owner", ["Colleague missed"], 3], ["rm", [], 2]] as const) {
      state.session = { userId: me, tenantId: tenant, branchId: null, roles: [role], permissions: null, mobile: true };
      expect(await list("meetings_due", day(-1))).toEqual(left);
      expect((await summary(day(-1)))).toMatchObject({ meetings_due: left.length, meetings_overdue: null });
      const { GET } = await import("@/app/api/review-meetings/route");
      const all = await (await GET(new NextRequest("http://localhost/api/review-meetings"))).json();
      expect([all.stats.overdue, (await summary()).meetings_overdue]).toEqual([late, late]);
    }
  }, 60_000);

  it("counts a day with no follow-ups as 0 and opens an empty list, not every lead", async () => {
    state.session = { userId: me, tenantId: tenant, branchId: null, roles: ["owner"], permissions: null, mobile: true };
    expect((await summary(day(9))).leads_followups).toBe(0);
    expect(await list("leads_followups", day(9))).toEqual([]);
    expect(await list("leads_followups", day(1))).toEqual(["Tomorrow"]);
  }, 60_000);
});
