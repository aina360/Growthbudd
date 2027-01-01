/** Firm flags taskLeadRequests and taskServiceRowStatus (We Care Freedom Wealth, 2027-01-01): a lead's request task, and a status on Non-financial rows. */
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql, type SQL } from "drizzle-orm";
import { requestLeadId } from "@/lib/tasks/lead-requests";
import { emptyLine, tableLinesOf } from "@/lib/tasks/line-values";
import { requestMark, rowMark } from "@/lib/tasks/request-edit";
import { hasTxnStatus } from "@/lib/tasks/request-table-rules";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const now = vi.hoisted(() => ({ session: null as any, flags: {} as Record<string, boolean> }));
vi.mock("@/lib/auth/session", async (real) => ({ ...(await real<object>()), requireSession: async () => now.session }));
vi.mock("@/lib/auth/license", async (real) => ({
  ...(await real<object>()),
  assertActiveLicense: async () => {},
  loadTenantLicense: async () => ({ featureFlags: now.flags }),
}));

const ON = { taskLeadRequests: true, taskServiceRowStatus: true };
const sip = { ...emptyLine("", "purchase"), schemeName: "Fund A", amount: "5000" };

describe("a lead's requests", () => {
  it("are the lead's only where the task has no client", () => {
    expect(requestLeadId({ relatedLeadId: "L" })).toBe("L");
    expect(requestLeadId({ subjectType: "lead", subjectId: "L" })).toBe("L");
    expect(requestLeadId({ relatedLeadId: "L", relatedInvestorId: "C" })).toBeNull();
    expect(requestLeadId({ relatedLeadId: "L", subjectType: "investor", subjectId: "C" })).toBeNull();
  });
  it("carry the lead's name and no client id", () => {
    const t = tableLinesOf([sip], { clientId: "", clientName: "Asha", lead: true, members: [] });
    expect("lines" in t && t.lines[0]).toMatchObject({ investorId: "", investorName: "Asha", schemeName: "Fund A", amount: 5000 });
    expect(tableLinesOf([sip], { clientId: "", clientName: "", members: [] })).toEqual({ error: "Pick the client these requests are for." });
  });
  it("become the client's once there is one", () => {
    const t = tableLinesOf([sip], { clientId: "C", clientName: "Asha", members: [] });
    expect("lines" in t && t.lines[0].investorId).toBe("C");
  });
});

describe("a row's status", () => {
  it("is on Financial rows, and on Non-financial ones with the switch", () => {
    expect([hasTxnStatus("purchase", "financial"), hasTxnStatus("bank_change", "non_financial"), hasTxnStatus("bank_change", "non_financial", true), hasTxnStatus(undefined, "insurance", true)]).toEqual([true, false, true, false]);
  });
});

const TEST_DB = process.env.TEST_DATABASE_URL;
describe.skipIf(!TEST_DB)("through the routes, on a database", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let db: any, list: typeof import("@/app/api/tasks/route"), one: typeof import("@/app/api/tasks/[id]/route");
  const T = randomUUID(), RM = randomUUID(), MATE = randomUUID(), LEAD = randomUUID(), THEIRS = randomUUID(), CLIENT = randomUUID();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const q = async (s: SQL) => (await db.withTenant(T, (tx: any) => tx.execute(s))).rows as any[];
  const line = (o: object = {}) => ({ investorId: "", investorName: "typed", requestKey: "purchase", schemeName: "Fund A", amount: 5000, ...o });
  const make = async (o: object) => {
    const r = await list.POST(new NextRequest("http://x/api/tasks", { method: "POST", body: JSON.stringify({ title: "Test task", type: "purchase", ...o }) }));
    return { status: r.status, body: await r.json() };
  };
  const change = async (id: string, o: object) => {
    const r = await one.PATCH(new NextRequest("http://x/api/tasks", { method: "PATCH", body: JSON.stringify(o) }), { params: Promise.resolve({ id }) });
    return { status: r.status, body: await r.json() };
  };
  const taskOf = async (id: string) => (await q(sql`SELECT type, meta, subject_type, related_lead_id FROM tasks WHERE id = ${id}::uuid`))[0];
  const entries = async () => (await q(sql`SELECT count(*)::int AS n FROM business_entries WHERE tenant_id = ${T}::uuid`))[0].n;

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    db = await import("@/db/client");
    list = await import("@/app/api/tasks/route");
    one = await import("@/app/api/tasks/[id]/route");
    await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${T}::uuid, 'Lead req', 'Lead req', ${`ARN-${T.slice(0, 8)}`})`);
    for (const id of [RM, MATE]) await q(sql`INSERT INTO users (id, tenant_id, name, email, roles, status) VALUES (${id}::uuid, ${T}::uuid, 'U', ${`${id}@example.test`}, '{rm}', 'active')`);
    for (const [id, o] of [[LEAD, RM], [THEIRS, MATE]]) await q(sql`INSERT INTO leads (id, tenant_id, name, source, stage, owner_id) VALUES (${id}::uuid, ${T}::uuid, 'Asha Lead', 'manual', 'new', ${o}::uuid)`);
    await q(sql`INSERT INTO investors (id, tenant_id, name, rm_id, status) VALUES (${CLIENT}::uuid, ${T}::uuid, 'Asha Client', ${RM}::uuid, 'active')`);
    now.session = { tenantId: T, userId: RM, roles: ["rm"], permissions: [], branchId: null, email: "x", name: "U" };
  }, 90_000);
  afterAll(async () => {
    for (const t of ["events_outbox", "notifications", "tasks", "business_entry_lines", "business_entries", "investors", "leads", "users"]) await q(sql`DELETE FROM ${sql.raw(t)} WHERE tenant_id = ${T}::uuid`).catch(() => {});
    await q(sql`DELETE FROM tenants WHERE id = ${T}::uuid`).catch(() => {});
  });

  it("refuses a lead's rows without the switch", async () => {
    now.flags = {};
    expect((await make({ relatedLeadId: LEAD, request: { lines: [line()] } })).status).toBe(400);
  });

  it("saves a Financial task for a lead, under the lead's own name, and books nothing", async () => {
    now.flags = ON;
    const r = await make({ relatedLeadId: LEAD, request: { lines: [line()] } });
    expect(r.status).toBe(201);
    const t = await taskOf(r.body.id);
    expect([t.type, t.subject_type, t.related_lead_id, t.meta.request.lines[0].investorName, t.meta.request.lines[0].investorId]).toEqual(["purchase", "lead", LEAD, "Asha Lead", ""]);
    expect(await entries()).toBe(0);
    // Its rows can be changed too.
    const mark = requestMark(t.type, t.meta);
    expect((await change(r.body.id, { requestEdit: { lines: [line({ amount: 9000 })], mark } })).status).toBe(200);
    expect((await taskOf(r.body.id)).meta.request.lines[0].amount).toBe(9000);
    expect(await entries()).toBe(0);
  });

  it("keeps to leads the person can open, and never mixes a client in", async () => {
    now.flags = ON;
    expect((await make({ relatedLeadId: THEIRS, request: { lines: [line()] } })).status).toBeGreaterThanOrEqual(400);
    expect((await make({ relatedLeadId: LEAD, request: { lines: [line({ investorId: CLIENT })] } })).status).toBe(400);
    // A client's task still needs a client on each row.
    expect((await make({ relatedInvestorId: CLIENT, request: { lines: [line()] } })).status).toBe(400);
  });

  it("books the entry when the lead has become a client and the rows are saved for them", async () => {
    now.flags = ON;
    const { body } = await make({ relatedLeadId: LEAD, request: { lines: [line()] } });
    await q(sql`UPDATE tasks SET related_investor_id = ${CLIENT}::uuid WHERE id = ${body.id}::uuid`);
    const t = await taskOf(body.id);
    const r = await change(body.id, { requestEdit: { lines: [line({ investorId: CLIENT })], mark: requestMark(t.type, t.meta) } });
    expect(r.status).toBe(200);
    expect(await entries()).toBe(1);
  });

  it("marks a Non-financial row Link Sent and Link Approved only with the switch", async () => {
    now.flags = ON;
    const { body } = await make({ type: "bank_change", relatedInvestorId: CLIENT, request: { lines: [{ investorId: CLIENT, investorName: "", requestKey: "bank_change" }] } });
    const mark = rowMark((await taskOf(body.id)).meta.request.lines[0]);
    for (const status of ["link_sent", "link_approved"]) {
      expect((await change(body.id, { rowStatus: { row: 0, status, mark } })).status).toBe(200);
      expect((await taskOf(body.id)).meta.request.lines[0].txnStatus).toBe(status);
    }
    now.flags = {};
    expect((await change(body.id, { rowStatus: { row: 0, status: "link_sent", mark } })).status).toBe(400);
  });
});
