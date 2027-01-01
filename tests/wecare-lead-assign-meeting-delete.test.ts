/** Firm flags leadAssign and meetingDelete (We Care Freedom Wealth, 2027-01-01): an RM hands over a lead; any meeting can be deleted. */
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql, type SQL } from "drizzle-orm";
import { mayChangeLeadOwner } from "@/lib/leads/assign-rule";
import { meetingHasRecord } from "@/lib/review-meetings/delete-rule";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const now = vi.hoisted(() => ({ session: null as any, flags: {} as Record<string, boolean> }));
vi.mock("@/lib/auth/session", async (real) => ({ ...(await real<object>()), requireSession: async () => now.session }));
vi.mock("@/lib/auth/license", async (real) => ({
  ...(await real<object>()),
  assertActiveLicense: async () => {},
  loadTenantLicense: async () => ({ featureFlags: now.flags }),
}));

describe("who may give a lead to someone else", () => {
  it("anyone who edits every lead; with the switch, whoever may edit this one", () => {
    expect(mayChangeLeadOwner({ editsAll: true, editsOwn: false, flag: false })).toBe(true);
    expect(mayChangeLeadOwner({ editsAll: false, editsOwn: true, flag: false })).toBe(false);
    expect(mayChangeLeadOwner({ editsAll: false, editsOwn: true, flag: true })).toBe(true);
    expect(mayChangeLeadOwner({ editsAll: false, editsOwn: false, flag: true })).toBe(false);
  });
});

describe("a meeting with a record of what happened", () => {
  it("is a completed one, or one with an outcome, notes or action items", () => {
    expect(meetingHasRecord({ status: "scheduled", meetingNotes: "  ", actionItems: [] })).toBe(false);
    for (const m of [{ status: "completed" }, { outcome: "won" }, { meetingNotes: "x" }, { outcomeNotes: "x" }, { actionItems: [{}] }]) expect(meetingHasRecord(m)).toBe(true);
  });
});

const TEST_DB = process.env.TEST_DATABASE_URL;
describe.skipIf(!TEST_DB)("through the routes, on a database", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let db: any, lead: typeof import("@/app/api/leads/[id]/route"), purge: typeof import("@/app/api/review-meetings/[id]/purge/route");
  const T = randomUUID(), RM = randomUUID(), MATE = randomUUID(), LEFT = randomUUID(), B1 = randomUUID(), B2 = randomUUID();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const q = async (s: SQL) => (await db.withTenant(T, (tx: any) => tx.execute(s))).rows as any[];
  const as = (userId: string, o: object = {}) => { now.session = { tenantId: T, userId, roles: ["rm"], permissions: [], branchId: B1, email: "x", name: "U", ...o }; };
  const at = (id: string) => ({ params: Promise.resolve({ id }) });
  const newLead = async (owner: string) => {
    const id = randomUUID();
    await q(sql`INSERT INTO leads (id, tenant_id, name, source, stage, owner_id, branch_id) VALUES (${id}::uuid, ${T}::uuid, 'Lead A', 'manual', 'new', ${owner}::uuid, ${B1}::uuid)`);
    return id;
  };
  const give = async (id: string, ownerId: string, more: object = {}) =>
    (await lead.PATCH(new NextRequest("http://x/api", { method: "PATCH", body: JSON.stringify({ ownerId, ...more }) }), at(id))).status;
  const ownerOf = async (id: string) => (await q(sql`SELECT owner_id, city FROM leads WHERE id = ${id}::uuid`))[0];
  const newMeeting = async (owner: string, status = "completed") => {
    const id = randomUUID(), about = await newLead(owner);
    await q(sql`INSERT INTO review_meetings (id, tenant_id, lead_id, rm_id, meeting_type, meeting_date, meeting_mode, status, meeting_notes) VALUES (${id}::uuid, ${T}::uuid, ${about}::uuid, ${owner}::uuid, 'other', now(), 'office', ${status}, 'Notes')`);
    return id;
  };
  const del = async (id: string) => (await purge.DELETE(new NextRequest("http://x/api", { method: "DELETE" }), at(id))).status;
  const there = async (id: string) => (await q(sql`SELECT 1 FROM review_meetings WHERE id = ${id}::uuid`)).length === 1;

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    db = await import("@/db/client");
    lead = await import("@/app/api/leads/[id]/route");
    purge = await import("@/app/api/review-meetings/[id]/purge/route");
    await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${T}::uuid, 'Assign test', 'Assign test', ${`ARN-${T.slice(0, 8)}`})`);
    for (const b of [B1, B2]) await q(sql`INSERT INTO branches (id, tenant_id, name, code) VALUES (${b}::uuid, ${T}::uuid, ${b}, ${b.slice(0, 8)})`);
    for (const [id, status, b] of [[RM, "active", B1], [MATE, "active", B2], [LEFT, "offboarded", B1]])
      await q(sql`INSERT INTO users (id, tenant_id, name, email, roles, status, branch_id) VALUES (${id}::uuid, ${T}::uuid, 'U', ${`${id}@example.test`}, '{rm}', ${status}, ${b}::uuid)`);
  }, 90_000);
  afterAll(async () => {
    for (const t of ["events_outbox", "notifications", "review_meetings", "leads", "users", "branches"]) await q(sql`DELETE FROM ${sql.raw(t)} WHERE tenant_id = ${T}::uuid`).catch(() => {});
    await q(sql`DELETE FROM tenants WHERE id = ${T}::uuid`).catch(() => {});
  });

  it("without the switch an RM's change of owner is ignored, the rest of the edit saved", async () => {
    now.flags = {}; as(RM);
    const id = await newLead(RM);
    expect(await give(id, MATE, { city: "Anand" })).toBe(200);
    expect(await ownerOf(id)).toEqual({ owner_id: RM, city: "Anand" });
  });

  it("with it, an RM gives their own lead to anyone active, who is told once", async () => {
    now.flags = { leadAssign: true };
    for (const mobile of [false, true]) {
      as(RM, { mobile });
      const id = await newLead(RM);
      expect(await give(id, LEFT)).toBe(400);
      expect(await give(id, randomUUID())).toBe(400);
      expect(await give(id, MATE)).toBe(200);
      expect((await ownerOf(id)).owner_id).toBe(MATE);
      expect(await q(sql`SELECT user_id, kind FROM notifications WHERE tenant_id = ${T}::uuid AND link_url = ${`/dashboard/leads/${id}`}`)).toEqual([{ user_id: MATE, kind: "lead.assigned" }]);
      // No longer theirs.
      expect(await give(id, RM)).toBe(403);
    }
  });

  it("never lets an RM take or give a colleague's lead", async () => {
    now.flags = { leadAssign: true }; as(RM);
    const id = await newLead(MATE);
    expect(await give(id, RM)).toBe(403);
    expect((await ownerOf(id)).owner_id).toBe(MATE);
  });

  it("deletes a completed meeting only with the switch, and only one's own", async () => {
    as(RM);
    const mine = await newMeeting(RM), theirs = await newMeeting(MATE);
    now.flags = {};
    expect([await del(mine), await there(mine)]).toEqual([409, true]);
    now.flags = { meetingDelete: true };
    expect([await del(theirs), await there(theirs)]).toEqual([403, true]);
    expect([await del(mine), await there(mine)]).toEqual([200, false]);
    const [a] = await q(sql`SELECT before->>'meetingNotes' AS n FROM audit_log WHERE entity_id = ${mine} AND action = 'review_meeting.delete'`);
    expect(a.n).toBe("Notes");
  });
});
