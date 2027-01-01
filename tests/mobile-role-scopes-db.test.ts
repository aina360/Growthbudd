/**
 * Against the database: what the app's lists, calendar, search and Home show
 * each role, at a firm with one shared book (the data wall off). An RM sees
 * their own book and a branch head their branch; a calendar entry or a search
 * result is one the person can open; a Home figure is the list it opens.
 * And the lead journey from the app: a call that reaches a waiting lead, the
 * follow-up date picked in the step, and a lead reopened.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const TEST_DB = process.env.TEST_DATABASE_URL;
const state = vi.hoisted(() => ({ session: null as any }));
vi.mock("@/lib/auth/session", async (orig) => ({ ...(await orig<object>()), requireSession: async () => state.session }));
vi.mock("@/lib/auth/license", async (orig) => ({
  ...(await orig<object>()),
  loadTenantLicense: async () => ({ featureFlags: {}, allowedFields: null, allowedNav: null, restricted: false }),
  assertModuleEnabled: async () => {},
  assertActiveLicense: async () => {},
}));

describe.skipIf(!TEST_DB)("each role's app", () => {
  const tenant = crypto.randomUUID();
  const [here, there] = [1, 2].map(() => crypto.randomUUID());
  const [owner, head, rm, far, desk, promo] = [1, 2, 3, 4, 5, 6].map(() => crypto.randomUUID());
  const [mine, theirs] = [1, 2].map(() => crypto.randomUUID());
  const PEOPLE: Record<string, [string, string | null]> = {
    [owner]: ["owner", null], [head]: ["branch_head", here], [rm]: ["rm", here], [far]: ["rm", there], [desk]: ["insurance_team", here], [promo]: ["marketing", here],
  };
  let q: (t: any) => Promise<any>;
  let sql: typeof import("drizzle-orm").sql;
  const as = (id: string) => { state.session = { userId: id, tenantId: tenant, branchId: PEOPLE[id][1], roles: [PEOPLE[id][0]], permissions: null, mobile: true }; };
  const get = async (load: Promise<any>, url: string, status = 200) => {
    const res = await (await load).GET(new NextRequest(`http://localhost${url}`));
    expect([url, res.status]).toEqual([url, status]);
    return res.json();
  };
  const send = async (load: Promise<any>, id: string | null, body: unknown, method: "POST" | "PATCH" = "POST") => {
    const res = await (await load)[method](new NextRequest("http://localhost/x", { method, body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });
    return { status: res.status, body: await res.json() };
  };
  const leadRow = async (id: string) => (await q(sql`SELECT stage, next_follow_up_at AS at, lost_reason AS lost,
    (SELECT current_stage_key FROM lead_blueprint_instances b WHERE b.lead_id = leads.id) AS step FROM leads WHERE id = ${id}::uuid`)).rows[0] as { stage: string; at: string | null; lost: string | null; step: string | null };
  const lead = async (name: string, who: string, stage: string, lost: string | null = null) => {
    const id = crypto.randomUUID();
    await q(sql`INSERT INTO leads (id, tenant_id, name, phone, stage, source, owner_id, branch_id, lost_reason, next_follow_up_at)
      VALUES (${id}::uuid, ${tenant}::uuid, ${name}, '9876500000', ${stage}, 'other', ${who}::uuid, ${PEOPLE[who][1]}::uuid, ${lost}, now() - interval '2 days')`);
    return id;
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    const { withSystem } = await import("@/db/client");
    ({ sql } = await import("drizzle-orm"));
    q = (t) => withSystem((tx) => tx.execute(t));
    await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn, restrict_user_data_scope) VALUES (${tenant}::uuid, 'Roles', 'Roles', ${"ARN-RO-" + tenant.slice(0, 8)}, false)`);
    for (const [id, name] of [[here, "Here"], [there, "There"]]) await q(sql`INSERT INTO branches (id, tenant_id, name, code) VALUES (${id}::uuid, ${tenant}::uuid, ${name}, ${name})`);
    for (const [id, [role, branch]] of Object.entries(PEOPLE)) {
      await q(sql`INSERT INTO users (id, tenant_id, email, name, roles, status, branch_id) VALUES (${id}::uuid, ${tenant}::uuid, ${`${id.slice(0, 8)}@example.test`}, ${role}, ARRAY[${role}]::text[], 'active', ${branch}::uuid)`);
    }
    for (const [id, name, who] of [[mine, "Zebra Here", rm], [theirs, "Zebra There", far]]) {
      await q(sql`INSERT INTO investors (id, tenant_id, name, status, rm_id, branch_id, aum) VALUES (${id}::uuid, ${tenant}::uuid, ${name}, 'active', ${who}::uuid, ${PEOPLE[who][1]}::uuid, 100000)`);
      await q(sql`INSERT INTO sips (id, tenant_id, investor_id, scheme_name, amount, frequency, status) VALUES (gen_random_uuid(), ${tenant}::uuid, ${id}::uuid, ${`${name} SIP`}, 1000, 'monthly', 'active')`);
      await q(sql`INSERT INTO tasks (id, tenant_id, subject_type, assignee_id, title, type, priority, status, due_at) VALUES (gen_random_uuid(), ${tenant}::uuid, 'general', ${who}::uuid, ${`${name} task`}, 'follow_up', 'normal', 'open', now())`);
      await q(sql`INSERT INTO review_meetings (id, tenant_id, investor_id, rm_id, subject, meeting_type, meeting_mode, meeting_date, status) VALUES (gen_random_uuid(), ${tenant}::uuid, ${id}::uuid, ${who}::uuid, ${`${name} meeting`}, 'discovery_call', 'phone', now(), 'scheduled')`);
      await q(sql`INSERT INTO service_requests (id, tenant_id, ticket_no, type, channel, subject, description, status, investor_id) VALUES (gen_random_uuid(), ${tenant}::uuid, ${`SR-${id.slice(0, 8)}`}, 'other', 'phone', ${`${name} request`}, 'x', 'open', ${id}::uuid)`);
    }
  }, 90_000);
  afterAll(async () => {
    if (!q) return;
    for (const t of ["events_outbox", "audit_log", "activities", "lead_stage_history", "lead_blueprint_instances", "blueprint_transitions", "blueprint_stages", "blueprint_definitions", "service_requests", "review_meetings", "tasks", "sips", "leads", "investors", "users", "branches"]) await q(sql.raw(`DELETE FROM ${t} WHERE tenant_id = '${tenant}'`)).catch(() => {});
    await q(sql`DELETE FROM tenants WHERE id = ${tenant}::uuid`).catch(() => {});
  });

  /** Which of the two clients' records each screen shows this person. */
  const seen = async (id: string) => {
    as(id);
    const places = (names: Array<string | null | undefined>) => ["Here", "There"].filter((p) => names.some((n) => n?.includes(p))).join("+") || "none";
    const cal = (await get(import("@/app/api/calendar/route"), "/api/calendar")).items as Array<{ kind: string; title: string; personName?: string }>;
    const search = (await get(import("@/app/api/search/route"), "/api/search?q=zebra")) as any;
    return {
      calendarTasks: places(cal.filter((c) => c.kind === "task").map((c) => c.title)),
      calendarMeetings: places(cal.filter((c) => c.kind === "meeting").map((c) => `${c.title} ${c.personName ?? ""}`)),
      searchTasks: places((search.tasks ?? search.results?.tasks ?? []).map((t: any) => t.title)),
      searchMeetings: places((search.meetings ?? search.results?.meetings ?? []).map((m: any) => m.subject)),
      requests: places((await get(import("@/app/api/service-requests/route"), "/api/service-requests")).serviceRequests.map((r: any) => r.subject)),
    };
  };
  const all = (v: string) => ({ calendarTasks: v, calendarMeetings: v, searchTasks: v, searchMeetings: v, requests: v });

  it("calendar, search and requests: the firm, the branch, or their own", async () => {
    expect(await seen(owner)).toEqual(all("Here+There"));
    expect(await seen(head)).toEqual(all("Here"));
    expect(await seen(rm)).toEqual(all("Here"));
    expect(await seen(far)).toEqual(all("There"));
    // Marketing has no task or meeting of its own: nothing it could not open.
    expect(await seen(promo)).toMatchObject({ calendarTasks: "none", calendarMeetings: "none", searchTasks: "none", searchMeetings: "none" });
  }, 120_000);

  it("SIP tracker, risk register and Home: the clients on the person's list", async () => {
    for (const [id, n] of [[owner, 2], [head, 1], [rm, 1], [desk, 2]] as const) {
      as(id);
      const clients = await get(import("@/app/api/investors/route"), "/api/investors?status=active,redemption_risk&q=zebra");
      const sips = await get(import("@/app/api/sips/route"), "/api/sips");
      const risk = await get(import("@/app/api/risk-profiles/register/route"), "/api/risk-profiles/register?filter=all");
      const home = await get(import("@/app/api/dashboard/home/route"), "/api/dashboard/home");
      const kpi = (k: string) => home.kpis.find((x: any) => x.key === k).value;
      expect([PEOPLE[id][0], clients.total, sips.total, risk.total, kpi("clients"), kpi("sipBook")]).toEqual([PEOPLE[id][0], n, n, n, n, n * 1000]);
    }
    // Someone who may not see clients gets no figure, not zero.
    as(promo);
    const home = await get(import("@/app/api/dashboard/home/route"), "/api/dashboard/home");
    expect(home.kpis.slice(0, 3).map((k: any) => k.value)).toEqual([null, null, null]);
  }, 120_000);

  it("someone asked to a meeting opens it from their list, whatever their role", async () => {
    const id = crypto.randomUUID();
    await q(sql`INSERT INTO review_meetings (id, tenant_id, investor_id, rm_id, subject, meeting_type, meeting_mode, meeting_date, status, attendees)
      VALUES (${id}::uuid, ${tenant}::uuid, ${theirs}::uuid, ${far}::uuid, 'Joint', 'discovery_call', 'phone', now(), 'scheduled', ${JSON.stringify([{ kind: "user", refId: promo, name: "Promo" }])}::jsonb)`);
    const one = async (method: "GET" | "PATCH", body?: object) => {
      const route = await import("@/app/api/review-meetings/[id]/route");
      return (await route[method](new NextRequest("http://localhost/x", { method, ...(body ? { body: JSON.stringify(body) } : {}) }), { params: Promise.resolve({ id }) })).status;
    };
    as(promo);
    expect((await get(import("@/app/api/review-meetings/route"), "/api/review-meetings")).meetings.map((m: any) => m.subject)).toEqual(["Joint"]);
    expect([await one("GET"), await one("PATCH", { discussionNotes: "Met" })]).toEqual([200, 200]);
    as(desk); // not asked, no meeting capability
    expect([await one("GET"), await one("PATCH", { discussionNotes: "No" })]).toEqual([403, 403]);
    expect((await get(import("@/app/api/review-meetings/route"), "/api/review-meetings")).meetings).toEqual([]);
    await q(sql`DELETE FROM review_meetings WHERE id = ${id}::uuid`);
  }, 60_000);

  it("a branch head opens the onboarding of a client in the branch", async () => {
    as(head);
    const { GET } = await import("@/app/api/investors/[id]/blueprint/route");
    const open = (id: string) => GET(new NextRequest("http://localhost/x"), { params: Promise.resolve({ id }) }).then((r) => r.status);
    expect([await open(mine), await open(theirs)]).toEqual([200, 404]);
  }, 60_000);

  it("sends a form link only to someone on the sender's own lists", async () => {
    const other = await lead("Zebra Lead There", far, "new");
    as(rm);
    const link = (subjectType: string, subjectId: string) => send(import("@/app/api/client-forms/send/route"), null, { subjectType, subjectId, kind: "risk_profile", channel: "whatsapp" });
    expect((await link("lead", other)).status).toBe(404);
    expect((await link("investor", theirs)).status).toBe(404);
  }, 60_000);

  it("a call that connects ends the wait; one logged further on moves nothing back", async () => {
    as(rm);
    const { ensureInstance } = await import("@/lib/blueprints/engine");
    const { withSystem } = await import("@/db/client");
    const step = async (id: string, key: string) => {
      await withSystem((tx) => ensureInstance(tx as any, tenant, id));
      await q(sql`UPDATE lead_blueprint_instances SET current_stage_key = ${key} WHERE lead_id = ${id}::uuid`);
    };
    const call = (id: string) => send(import("@/app/api/leads/[id]/notes/route"), id, { note: "Spoke to them", activityType: "call" });
    for (const [from, to] of [["call_back_later", "call_done"], ["call_not_connected", "call_done"], ["contact_in_future", "call_done"], ["meeting_done", "meeting_done"]]) {
      const id = await lead(`Zebra ${from}`, rm, from);
      await step(id, from);
      expect((await call(id)).status).toBe(200);
      expect([from, (await leadRow(id)).step]).toEqual([from, to]);
    }
  }, 120_000);

  it("keeps the follow-up date picked in a step, and forgets why a reopened lead was lost", async () => {
    as(rm);
    const advance = (id: string, body: object) => send(import("@/app/api/leads/[id]/blueprint/advance/route"), id, body);
    const id = await lead("Zebra waiting", rm, "new");
    const { ensureInstance } = await import("@/lib/blueprints/engine");
    const { withSystem } = await import("@/db/client");
    await withSystem((tx) => ensureInstance(tx as any, tenant, id));
    await q(sql`UPDATE lead_blueprint_instances SET current_stage_key = 'new' WHERE lead_id = ${id}::uuid`);
    const at = new Date(Date.now() + 3 * 864e5);
    at.setMilliseconds(0);
    expect(await advance(id, { toStageKey: "call_back_later", callBackAt: at.toISOString() })).toMatchObject({ status: 200 });
    expect(new Date((await leadRow(id)).at!).toISOString()).toBe(at.toISOString());

    const gone = await lead("Zebra gone", rm, "not_qualified", "Not interested now");
    await withSystem((tx) => ensureInstance(tx as any, tenant, gone));
    await q(sql`UPDATE lead_blueprint_instances SET current_stage_key = 'not_qualified' WHERE lead_id = ${gone}::uuid`);
    expect((await advance(gone, { toStageKey: "call_done", force: true })).status).toBe(200);
    expect(await leadRow(gone)).toMatchObject({ step: "call_done", lost: null });
  }, 120_000);

  it("follow-ups overdue leaves out a lost lead", async () => {
    await lead("Zebra lost", rm, "not_qualified", "Not interested now");
    as(rm);
    const r = await get(import("@/app/api/leads/route"), "/api/leads?quick=followup_overdue&followup_overdue=1&limit=100");
    expect(r.leads.map((l: any) => l.name)).not.toContain("Zebra lost");
    expect(r.leads.length).toBeGreaterThan(0);
    const cal = (await get(import("@/app/api/calendar/route"), "/api/calendar")).items as Array<{ title: string }>;
    expect(cal.some((c) => c.title.includes("Zebra lost"))).toBe(false);
  }, 60_000);
});
