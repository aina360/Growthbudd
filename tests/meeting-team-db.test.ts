/** The branch head's Team dropdown on Meetings, against a real database. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";

const TEST_DB = process.env.TEST_DATABASE_URL;

vi.mock("@/lib/auth/license", async (orig) => ({
  ...(await orig<object>()),
  loadTenantLicense: async () => ({ featureFlags: { meetingTeamFilter: true }, isRestricted: false }),
}));

describe.skipIf(!TEST_DB)("meetings by team member — database", () => {
  const tenant = randomUUID(), branch = randomUUID(), other = randomUUID();
  const head = randomUUID(), member = randomUUID(), outsider = randomUUID();
  let withSystem: typeof import("@/db/client").withSystem;
  let withTenant: typeof import("@/db/client").withTenant;
  let sql: typeof import("drizzle-orm").sql;
  const q = async (t: ReturnType<typeof import("drizzle-orm").sql>) => withSystem(async (tx) => (await tx.execute(t)).rows);
  const session = () => ({ userId: head, tenantId: tenant, branchId: branch, roles: ["branch_head"], permissions: null }) as any;

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    ({ withSystem, withTenant } = await import("@/db/client"));
    ({ sql } = await import("drizzle-orm"));
    await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${tenant}::uuid, 'Team', 'Team', ${"ARN-MT-" + tenant.slice(0, 6)})`);
    for (const [id, name] of [[branch, "Here"], [other, "Away"]]) {
      await q(sql`INSERT INTO branches (id, tenant_id, name, code) VALUES (${id}::uuid, ${tenant}::uuid, ${name}, ${name!.toUpperCase()})`);
    }
    for (const [id, name, at] of [[head, "Head", branch], [member, "Member", branch], [outsider, "Outsider", other]]) {
      await q(sql`INSERT INTO users (id, tenant_id, email, name, roles, status, branch_id)
                  VALUES (${id}::uuid, ${tenant}::uuid, ${id + "@example.com"}, ${name}, ARRAY['rm']::text[], 'active', ${at}::uuid)`);
    }
    const meet = (who: string, rm: string, status: string, attends?: string) =>
      q(sql`INSERT INTO review_meetings (id, tenant_id, with_name, rm_id, meeting_type, meeting_mode, meeting_date, status, attendees)
            VALUES (${randomUUID()}::uuid, ${tenant}::uuid, ${who}, ${rm}::uuid, 'portfolio_review', 'office', now() + interval '1 day', ${status},
                    ${JSON.stringify(attends ? [{ name: "x", kind: "user", refId: attends }] : [])}::jsonb)`);
    await meet("Head's own", head, "scheduled");
    await meet("Member's", member, "confirmed");
    await meet("Member's done", member, "completed");
    await meet("Outsider with member", outsider, "scheduled", member);
    await meet("Outsider's", outsider, "scheduled");
  });

  afterAll(async () => {
    if (!withSystem) return;
    for (const t of ["meeting_history", "review_meetings", "users", "desks", "branches"]) await q(sql`DELETE FROM ${sql.raw(t)} WHERE tenant_id = ${tenant}::uuid`).catch(() => {});
    await q(sql`DELETE FROM tenants WHERE id = ${tenant}::uuid`).catch(() => {});
  });

  it("counts each member's scheduled meetings and shows the ones picked", async () => {
    const { meetingTeam, meetingTeamOptions } = await import("@/lib/review-meetings/team");
    const shown = (picked: string | null) => withTenant(tenant, async (tx) => {
      const team = (await meetingTeam(tx, session(), picked))!;
      const r = await tx.execute(sql`SELECT m.with_name AS who FROM review_meetings m WHERE m.tenant_id = ${tenant}::uuid AND ${team.cond} ORDER BY 1`);
      return (r.rows as Array<{ who: string }>).map((x) => x.who);
    });
    expect(await shown(null)).toEqual(["Head's own", "Member's", "Member's done", "Outsider with member"]);
    expect(await shown(member)).toEqual(["Member's", "Member's done", "Outsider with member"]);
    // Someone of another branch in the address reads as All.
    expect(await shown(outsider)).toHaveLength(4);

    const options = await withTenant(tenant, async (tx) =>
      meetingTeamOptions(tx, session(), (await meetingTeam(tx, session(), null))!, sql`TRUE`));
    expect(options.total).toBe(3);
    expect(options.members.map((p) => [p.name, p.count])).toEqual([["Member", 2], ["Head", 1]]);
  });

  it("a head on a desk sees that desk alone", async () => {
    const { meetingTeam } = await import("@/lib/review-meetings/team");
    const own = randomUUID(), next = randomUUID();
    for (const [id, name] of [[own, "Anand 2"], [next, "Anand 1"]]) {
      await q(sql`INSERT INTO desks (id, tenant_id, branch_id, name) VALUES (${id}::uuid, ${tenant}::uuid, ${branch}::uuid, ${name})`);
    }
    await q(sql`UPDATE users SET desk_id = ${own}::uuid WHERE id = ${head}::uuid`);
    await q(sql`UPDATE users SET desk_id = ${next}::uuid WHERE id = ${member}::uuid`);
    const people = async () => withTenant(tenant, async (tx) => {
      const team = (await meetingTeam(tx, session(), member))!;
      return { ids: team.people.map((p) => p.id).sort(), selected: team.selected };
    });
    // A colleague on another desk of the same branch is not in the list, nor pickable.
    expect(await people()).toEqual({ ids: [head], selected: null });
    await q(sql`UPDATE users SET desk_id = ${own}::uuid WHERE id = ${member}::uuid`);
    expect(await people()).toEqual({ ids: [head, member].sort(), selected: member });
  });

  it("is a branch head's alone", async () => {
    const { meetingTeam } = await import("@/lib/review-meetings/team");
    expect(await withTenant(tenant, (tx) => meetingTeam(tx, { ...session(), roles: ["rm"] }, null))).toBeNull();
    expect(await withTenant(tenant, (tx) => meetingTeam(tx, { ...session(), roles: ["owner", "branch_head"] }, null))).toBeNull();
  });
});
