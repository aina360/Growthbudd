/** Teams links on real meeting rows, with Microsoft faked (migration 0436, flag teamsMeetings). */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("Teams links — database", () => {
  const [on, off, pkg, rm, client] = Array.from({ length: 5 }, () => randomUUID());
  let db: typeof import("@/db/client");
  let sql: typeof import("drizzle-orm").sql;
  let links: typeof import("@/lib/integrations/teams/links");
  const q = (t: ReturnType<typeof import("drizzle-orm").sql>) => db.withSystem((tx) => tx.execute(t));

  /** What Microsoft was asked, and whether it answers. */
  let calls: Array<{ method: string; path: string; body: any }> = [];
  let graphDown = false, signInEnded = false;
  const realFetch = globalThis.fetch;

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    db = await import("@/db/client");
    ({ sql } = await import("drizzle-orm"));
    links = await import("@/lib/integrations/teams/links");
    const { saveTeamsConfig } = await import("@/lib/integrations/teams/connection");
    await q(sql`INSERT INTO packages (id, key, name) VALUES (${pkg}::uuid, ${"tm-" + pkg.slice(0, 6)}, 'Tm')`);
    for (const t of [on, off]) {
      await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${t}::uuid, 'Tm', 'Tm', ${"ARN-TM-" + t.slice(0, 6)})`);
      await q(sql`INSERT INTO subscriptions (tenant_id, package_id, package_key, status, feature_flags_override)
                  VALUES (${t}::uuid, ${pkg}::uuid, 'tm', 'active', ${JSON.stringify(t === on ? { teamsMeetings: true } : {})}::jsonb)`);
      await db.withTenant(t, (tx) => saveTeamsConfig(tx, t, { directoryId: "firm.in", clientId: randomUUID(), clientSecret: "secret", refreshToken: "r1", account: "info@firm.in" }));
    }
    await q(sql`INSERT INTO users (id, tenant_id, email, name, roles, status) VALUES (${rm}::uuid, ${on}::uuid, ${`tm-${rm.slice(0, 6)}@firm.in`}, 'Rm', ARRAY['rm']::text[], 'active')`);
    await q(sql`INSERT INTO investors (id, tenant_id, name, pan, rm_id) VALUES (${client}::uuid, ${on}::uuid, 'Client', ${"TM" + client.slice(0, 8)}, ${rm}::uuid)`);
  }, 60_000);

  beforeEach(() => {
    calls = []; graphDown = false; signInEnded = false;
    vi.stubGlobal("fetch", async (url: string, init: any) => {
      const u = new URL(url);
      const json = (status: number, b: unknown) => new Response(status === 204 ? null : JSON.stringify(b), { status });
      if (u.host === "login.microsoftonline.com") return signInEnded ? json(400, { error: "invalid_grant" }) : json(200, { access_token: "a", refresh_token: "r2", expires_in: 1 });
      if (u.host !== "graph.microsoft.com") return realFetch(url, init);
      if (graphDown) return json(503, {});
      calls.push({ method: init.method, path: u.pathname, body: init.body ? JSON.parse(init.body) : null });
      if (init.method === "POST") return json(201, { id: `t${calls.length}`, joinWebUrl: `https://teams.microsoft.com/l/${randomUUID()}` });
      return init.method === "DELETE" ? json(204, null) : json(200, {});
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  afterAll(async () => {
    if (!db) return;
    for (const t of [on, off]) {
      for (const table of ["review_meetings", "investors", "tenant_integrations", "users", "subscriptions"]) {
        await q(sql`DELETE FROM ${sql.raw(table)} WHERE tenant_id = ${t}::uuid`).catch(() => {});
      }
      await q(sql`DELETE FROM tenants WHERE id = ${t}::uuid`).catch(() => {});
    }
    await q(sql`DELETE FROM packages WHERE id = ${pkg}::uuid`).catch(() => {});
  }, 60_000);

  const tomorrow = () => new Date(Date.now() + 86_400_000).toISOString();
  const make = async (v: { mode?: string; link?: string | null; teams?: string | null } = {}) => {
    const id = randomUUID();
    await q(sql`INSERT INTO review_meetings (id, tenant_id, investor_id, rm_id, meeting_type, meeting_date, duration_minutes, meeting_mode, location_or_link, teams_meeting_id, status)
                VALUES (${id}::uuid, ${on}::uuid, ${client}::uuid, ${rm}::uuid, 'portfolio_review', ${tomorrow()}::timestamptz, '45', ${v.mode ?? "online"}, ${v.link ?? null}, ${v.teams ?? null}, 'scheduled')`);
    return id;
  };
  const row = async (id: string) => (await q(sql`SELECT location_or_link AS link, teams_meeting_id AS teams FROM review_meetings WHERE id = ${id}::uuid`)).rows[0] as { link: string | null; teams: string | null };

  it("prepares a link for a new meeting, with the client's RM as co-organiser and no client name", async () => {
    const m = { meetingMode: "online", status: "scheduled", meetingDate: tomorrow(), durationMinutes: 30, meetingType: "portfolio_review", investorId: client };
    const r = await links.prepareTeamsLink(on, randomUUID(), m);
    expect(r.link?.url).toMatch(/^https:\/\/teams\.microsoft\.com\//);
    expect(calls[0].body.participants.attendees).toEqual([{ upn: `tm-${rm.slice(0, 6)}@firm.in`, role: "coorganizer" }]);
    expect(JSON.stringify(calls[0].body)).not.toContain("Client");
    expect(await links.prepareTeamsLink(on, rm, { ...m, meetingMode: "office" })).toEqual({});
    expect(await links.prepareTeamsLink(on, rm, { ...m, locationOrLink: "https://zoom.us/j/1" })).toEqual({});
    // Another firm, connected but without the switch, never reaches Microsoft.
    expect(await links.prepareTeamsLink(off, rm, { ...m, investorId: null })).toEqual({});
    expect(calls).toHaveLength(1);
  });

  it("follows a meeting: made online, moved, called off", async () => {
    const id = await make();
    const made = await links.syncTeamsMeeting(on, id, false);
    expect(await row(id)).toEqual({ link: made.link, teams: "t1" });
    await links.syncTeamsMeeting(on, id, true);
    expect(calls[1]).toMatchObject({ method: "PATCH", path: "/v1.0/me/onlineMeetings/t1" });
    expect(new Date(calls[1].body.endDateTime).getTime() - new Date(calls[1].body.startDateTime).getTime()).toBe(45 * 60_000);
    await q(sql`UPDATE review_meetings SET status = 'cancelled' WHERE id = ${id}::uuid`);
    await links.syncTeamsMeetings(on, [id], false);
    expect(calls[2].method).toBe("DELETE");
    expect(await row(id)).toEqual({ link: null, teams: null });
  });

  it("keeps an address typed over the link when the meeting moves to the office", async () => {
    const id = await make({ mode: "office", link: "2nd floor", teams: "t9" });
    expect(await links.syncTeamsMeeting(on, id, true)).toEqual({ link: "2nd floor" });
    expect(await row(id)).toEqual({ link: "2nd floor", teams: null });
  });

  it("a failure never throws, and an ended sign-in is remembered", async () => {
    const id = await make();
    graphDown = true;
    expect((await links.syncTeamsMeeting(on, id, false)).error).toBe("Teams did not answer");
    signInEnded = true;
    expect((await links.syncTeamsMeeting(on, id, false)).error).toMatch(/expired/);
    signInEnded = false; graphDown = false;
    expect(await links.syncTeamsMeeting(on, id, false)).toEqual({});
    expect(await row(id)).toEqual({ link: null, teams: null });
  });
});
