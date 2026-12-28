/**
 * Editing a saved task's requests through the real routes and database: a task
 * is created with one scheme, then schemes are added, changed and removed, and
 * its draft Business entry must hold exactly the same rows each time.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { requestMark, rowMark } from "@/lib/tasks/request-edit";

const TEST_DB = process.env.TEST_DATABASE_URL;
const session = { userId: "", tenantId: "", branchId: null as string | null, roles: ["owner"], permissions: null as string[] | null };
vi.mock("@/lib/auth/session", async (orig) => ({ ...(await orig<object>()), requireSession: async () => ({ ...session }) }));
vi.mock("@/lib/auth/license", async (orig) => ({
  ...(await orig<object>()),
  assertActiveLicense: async () => {},
  loadTenantLicense: async () => ({ featureFlags: {}, isRestricted: false }),
}));

type Row = Record<string, unknown>;
describe.skipIf(!TEST_DB)("editing a task's requests — database", () => {
  const tenant = randomUUID();
  const owner = randomUUID();
  const rm = randomUUID();
  const outsider = randomUUID();
  const [client, wife, stranger] = [randomUUID(), randomUUID(), randomUUID()];
  let withSystem: typeof import("@/db/client").withSystem;
  let sql: typeof import("drizzle-orm").sql;
  const q = async (t: ReturnType<typeof import("drizzle-orm").sql>) => withSystem(async (tx) => (await tx.execute(t)).rows as Row[]);

  const row = (schemeName: string, amount: number, o: Row = {}) => ({ investorId: client, investorName: "x", requestKey: "purchase", schemeName, amount, ...o });
  const send = async (method: "POST" | "PATCH", path: string, body: unknown) => {
    const req = new NextRequest(`http://t.in/api/tasks${path}`, { method, body: JSON.stringify(body), headers: { "content-type": "application/json" } });
    const res = method === "POST"
      ? await (await import("@/app/api/tasks/route")).POST(req)
      : await (await import("@/app/api/tasks/[id]/route")).PATCH(req, { params: Promise.resolve({ id: path.slice(1) }) });
    return { status: res.status, body: (await res.json()) as Row };
  };
  const task = async (id: string) => (await q(sql`SELECT type, status, meta FROM tasks WHERE id = ${id}::uuid`))[0] as { type: string; status: string; meta: Row };
  const edit = async (id: string, lines: Row[], extra: Row = {}) => {
    const t = await task(id);
    return send("PATCH", `/${id}`, { ...extra, requestEdit: { lines, mark: requestMark(t.type, t.meta) } });
  };
  const create = async (lines: Row[]) => {
    const r = await send("POST", "", { title: "Purchase", type: "purchase", assigneeId: rm, relatedInvestorId: client, request: { lines } });
    expect(r.status).toBe(201);
    return r.body.id as string;
  };
  const entries = async (id: string) => {
    const ids = ((await task(id)).meta.businessEntryIds as string[] | undefined) ?? [];
    const out: Array<{ id: string; status: string; total: number; investor: string; lines: string[] }> = [];
    for (const e of ids) {
      const [h] = await q(sql`SELECT status, total_amount::float AS total, investor_id FROM business_entries WHERE id = ${e}::uuid`);
      const l = await q(sql`SELECT scheme_name || ' ' || amount::float || ' ' || txn_type AS s FROM business_entry_lines WHERE entry_id = ${e}::uuid ORDER BY sort_order`);
      out.push({ id: e, status: String(h.status), total: Number(h.total), investor: String(h.investor_id), lines: l.map((x) => String(x.s)) });
    }
    return out;
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    ({ withSystem } = await import("@/db/client"));
    ({ sql } = await import("drizzle-orm"));
    Object.assign(session, { userId: owner, tenantId: tenant });
    await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${tenant}::uuid, 'Req', 'Req', ${"ARN-RQ-" + tenant.slice(0, 6)})`);
    for (const [id, role] of [[owner, "owner"], [rm, "rm"], [outsider, "rm"]]) {
      await q(sql`INSERT INTO users (id, tenant_id, email, name, roles, status) VALUES (${id}::uuid, ${tenant}::uuid, ${"rq-" + id.slice(0, 8) + "@t.in"}, ${role}, ARRAY[${role}]::text[], 'active')`);
    }
    const fam = randomUUID();
    await q(sql`INSERT INTO investors (id, tenant_id, name, rm_id) VALUES (${client}::uuid, ${tenant}::uuid, 'Asha Patel', ${rm}::uuid), (${wife}::uuid, ${tenant}::uuid, 'Rina Patel', ${rm}::uuid), (${stranger}::uuid, ${tenant}::uuid, 'Someone Else', ${rm}::uuid)`);
    await q(sql`INSERT INTO families (id, tenant_id, family_name, head_name, primary_investor_id) VALUES (${fam}::uuid, ${tenant}::uuid, 'Patel', 'Asha Patel', ${client}::uuid)`);
    await q(sql`UPDATE investors SET family_id = ${fam}::uuid WHERE id IN (${client}::uuid, ${wife}::uuid)`);
  });

  afterAll(async () => {
    if (!withSystem) return;
    await q(sql`UPDATE investors SET family_id = NULL WHERE tenant_id = ${tenant}::uuid`).catch(() => {});
    for (const t of ["events_outbox", "task_history", "tasks", "sips", "business_entry_lines", "business_entries", "notifications", "audit_log", "client_history", "families", "investors", "users"]) {
      await q(sql`DELETE FROM ${sql.raw(t)} WHERE tenant_id = ${tenant}::uuid`).catch(() => {});
    }
    await q(sql`DELETE FROM tenants WHERE id = ${tenant}::uuid`).catch(() => {});
  });

  it("adds, changes and removes schemes, and the draft entry follows each time", async () => {
    const id = await create([row("Fund A", 1000)]);
    const [first] = await entries(id);
    expect(first).toMatchObject({ status: "draft", total: 1000, lines: ["Fund A 1000 lumpsum"] });

    // add
    const added = await edit(id, [row("Fund A", 1000), row("Fund B", 2500), row("Fund C", 100, { requestKey: "sip_registration", sipDay: "5", frequency: "monthly" })]);
    expect(added.status).toBe(200);
    expect(added.body.requestNote).toMatch(/updated to match/);
    expect(await task(id)).toMatchObject({ type: "multi_financial", meta: { boValue: 3600 } });
    expect(await entries(id)).toEqual([{ ...first, total: 3600, lines: ["Fund A 1000 lumpsum", "Fund B 2500 lumpsum", "Fund C 100 sip"] }]);

    // change one and remove two
    expect((await edit(id, [row("Fund B", 3000)])).status).toBe(200);
    expect(await task(id)).toMatchObject({ type: "purchase", meta: { boValue: 3000 } });
    expect(await entries(id)).toEqual([{ ...first, total: 3000, lines: ["Fund B 3000 lumpsum"] }]);

    // completing confirms the entry it holds now
    expect((await send("PATCH", `/${id}`, { status: "completed" })).status).toBe(200);
    expect((await entries(id))[0]).toMatchObject({ status: "confirmed", total: 3000 });

    // a closed task's entry is never rewritten
    const late = await edit(id, [row("Fund B", 9999)]);
    expect(late.body.requestNote).toMatch(/not changed/);
    expect((await entries(id))[0]).toMatchObject({ status: "confirmed", total: 3000 });
  });

  it("leaves a rejected row out of the draft entry, and books it again if taken back", async () => {
    const id = await create([row("Fund A", 1000), row("Fund B", 2500)]);
    const mark = async (i: number, status: string) => {
      const { lines } = (await task(id)).meta.request as { lines: Parameters<typeof rowMark>[0][] };
      return send("PATCH", `/${id}`, { rowStatus: { row: i, status, mark: rowMark(lines[i]) } });
    };
    expect((await mark(1, "rejected")).status).toBe(200);
    expect((await entries(id))[0].lines).toEqual(["Fund A 1000 lumpsum"]);
    expect((await mark(1, "completed")).status).toBe(200);
    expect((await entries(id))[0].lines).toEqual(["Fund A 1000 lumpsum", "Fund B 2500 lumpsum"]);
    await mark(0, "rejected");
    await mark(1, "rejected");
    expect(await entries(id)).toEqual([]);
    await mark(0, "pending");
    expect((await entries(id))[0].lines).toEqual(["Fund A 1000 lumpsum"]);
  });

  it("books a family member's rows apart, and lets the entry go with the last row", async () => {
    const id = await create([row("Fund A", 1000)]);
    await edit(id, [row("Fund A", 1000), row("Fund W", 700, { investorId: wife })]);
    const two = await entries(id);
    expect(two.map((e) => [e.investor, e.total])).toEqual([[client, 1000], [wife, 700]]);
    expect(((await task(id)).meta.request as { lines: Row[] }).lines[1].investorName).toBe("Rina Patel"); // from the record

    await edit(id, [row("Fund A", 1000)]);
    expect((await entries(id)).map((e) => e.id)).toEqual([two[0].id]);
    expect((await q(sql`SELECT status FROM business_entries WHERE id = ${two[1].id}::uuid`))[0].status).toBe("cancelled");

    // cancelling and reopening the task never brings the dropped one back
    await send("PATCH", `/${id}`, { status: "cancelled" });
    await send("PATCH", `/${id}`, { status: "open" });
    expect((await q(sql`SELECT status FROM business_entries WHERE id = ${two[1].id}::uuid`))[0].status).toBe("cancelled");
  });

  it("leaves an entry somebody edited by hand, and says so", async () => {
    const id = await create([row("Fund A", 1000)]);
    const [e] = await entries(id);
    await q(sql`UPDATE business_entry_lines SET amount = 1234 WHERE entry_id = ${e.id}::uuid`);
    const r = await edit(id, [row("Fund A", 1000), row("Fund B", 1)]);
    expect(r.status).toBe(200);
    expect(r.body.requestNote).toMatch(/not changed/);
    expect((await entries(id))[0].lines).toEqual(["Fund A 1234 lumpsum"]);
  });

  it("confirms a newly added client's entry when the same save completes the task", async () => {
    const id = await create([row("Fund A", 1000)]);
    await edit(id, [row("Fund A", 1000), row("Fund W", 700, { investorId: wife })], { status: "completed" });
    expect((await entries(id)).map((e) => e.status)).toEqual(["confirmed", "confirmed"]);
  });

  it("edits an older task's rows", async () => {
    const r = await send("POST", "", { title: "Old", type: "purchase", relatedInvestorId: client, boValue: 500, request: { rows: [{ schemeName: "Fund O", amount: 500 }] } });
    const id = r.body.id as string;
    const old = (await task(id)).meta.businessEntryId as string;
    expect((await edit(id, [row("Fund O", 500), row("Fund P", 250)])).status).toBe(200);
    expect(await entries(id)).toMatchObject([{ id: old, total: 750, lines: ["Fund O 500 lumpsum", "Fund P 250 lumpsum"] }]);
  });

  it("refuses a stale editor, an outsider, another family's client and another kind of request", async () => {
    const id = await create([row("Fund A", 1000)]);
    const t = await task(id);
    const stale = requestMark(t.type, t.meta);
    await edit(id, [row("Fund A", 2000)]);
    expect((await send("PATCH", `/${id}`, { requestEdit: { lines: [row("Fund A", 1)], mark: stale } })).status).toBe(409);
    expect((await edit(id, [row("Fund A", 1, { investorId: stranger })])).status).toBe(400);
    expect((await edit(id, [row("", 1)])).status).toBe(400);
    expect((await edit(id, [{ investorId: client, investorName: "x", requestKey: "nominee_update" }])).status).toBe(400);
    Object.assign(session, { userId: outsider, roles: ["rm"] });
    try {
      expect([403, 404]).toContain((await edit(id, [row("Fund A", 1)])).status);
      Object.assign(session, { userId: rm });
      expect((await edit(id, [row("Fund A", 2000), row("Fund R", 5)])).status).toBe(200); // the assignee
    } finally {
      Object.assign(session, { userId: owner, roles: ["owner"] });
    }
    expect((await task(id)).meta.boValue).toBe(2005);
  });

  it("lets a collaborator edit the rows, and only while they are one", async () => {
    const id = await create([row("Fund A", 1000)]);
    await q(sql`UPDATE tasks SET collaborator_ids = ${JSON.stringify([outsider])}::jsonb WHERE id = ${id}::uuid`);
    Object.assign(session, { userId: outsider, roles: ["rm"] });
    try {
      expect((await edit(id, [row("Fund A", 1000), row("Fund B", 200)])).status).toBe(200);
      await q(sql`UPDATE tasks SET collaborator_ids = '[]'::jsonb WHERE id = ${id}::uuid`);
      expect([403, 404]).toContain((await edit(id, [row("Fund A", 1)])).status);
    } finally {
      Object.assign(session, { userId: owner, roles: ["owner"] });
    }
    expect((await task(id)).meta.boValue).toBe(1200);
  });
});
