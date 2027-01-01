/**
 * A task's Status and its rows' follow each other through the real routes and database
 * (We Care, flag taskRowStatusSync), and the Business entry follows both.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { requestMark, rowMark } from "@/lib/tasks/request-edit";

const TEST_DB = process.env.TEST_DATABASE_URL;
const flags: Record<string, boolean> = vi.hoisted(() => ({ taskRowStatusSync: true, taskRowWorkStatuses: true, taskServiceRowStatus: true, taskFinancialWorkStatus: true, taskAllWorkStatus: true }));
const session = { userId: "", tenantId: "", branchId: null as string | null, roles: ["owner"], permissions: null as string[] | null };
vi.mock("@/lib/auth/session", async (orig) => ({ ...(await orig<object>()), requireSession: async () => ({ ...session }) }));
vi.mock("@/lib/auth/license", async (orig) => ({
  ...(await orig<object>()),
  assertActiveLicense: async () => {},
  loadTenantLicense: async () => ({ featureFlags: flags, isRestricted: false }),
}));

type Row = Record<string, unknown>;
describe.skipIf(!TEST_DB)("task status and row status — database", () => {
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

  const rows = async (id: string) => {
    const t = await task(id);
    return ((t.meta.request as { lines: { txnStatus?: string }[] }).lines).map((l) => l.txnStatus ?? null);
  };
  const state = async (id: string) => {
    const t = await task(id);
    return [t.status, (t.meta.workStatus as string | undefined) || null, await rows(id)];
  };
  const mark = async (id: string, row: number, status: string, extra: Row = {}) => {
    const t = await task(id);
    const r = await send("PATCH", `/${id}`, { ...extra, rowStatus: { row, status, mark: rowMark((t.meta.request as { lines: never[] }).lines[row]) } });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body;
  };
  const outside = async (id: string, body: Row) => {
    const r = await send("PATCH", `/${id}`, body);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body;
  };
  const bank = { investorId: client, investorName: "x", requestKey: "nf_bank_details" };
  const createBank = async (o: Row = {}) => {
    const r = await send("POST", "", { title: "Bank", type: "nf_bank_details", assigneeId: rm, relatedInvestorId: client, request: { lines: [{ ...bank, ...o }] } });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.id as string;
  };

  it("Non-financial: outside goes in, inside goes out", async () => {
    const id = await createBank();
    await outside(id, { workStatus: "link_sent" });
    expect(await state(id)).toEqual(["in_progress", "link_sent", ["link_sent"]]);
    await outside(id, { status: "completed", workStatus: null });
    expect(await state(id)).toEqual(["completed", null, ["completed"]]);
    const back = await mark(id, 0, "in_process");
    expect(back.status).toBe("in_progress");
    expect(await state(id)).toEqual(["in_progress", "in_process", ["in_process"]]);
    await mark(id, 0, "completed");
    expect(await state(id)).toEqual(["completed", null, ["completed"]]);
    const r = await mark(id, 0, "not_solved", { workStatusReason: "Client away" });
    expect(r.remarks).toContain("Not Solved: Client away");
    expect(await state(id)).toEqual(["cancelled", "not_solved", ["not_solved"]]);
    await outside(id, { status: "in_progress" }); // the board
    expect(await state(id)).toEqual(["in_progress", "not_solved", ["in_process"]]);
  });

  it("Financial: the same, and its draft entry follows", async () => {
    const id = await create([row("Fund A", 1000)]);
    expect(await entries(id)).toMatchObject([{ status: "draft", total: 1000 }]);
    await outside(id, { workStatus: "rejected", workStatusReason: "No funds" });
    expect(await state(id)).toEqual(["cancelled", "rejected", ["rejected"]]);
    expect(await entries(id)).toEqual([]);
    await mark(id, 0, "started");
    expect(await state(id)).toEqual(["open", "started", ["started"]]);
    expect(await entries(id)).toMatchObject([{ status: "draft", total: 1000 }]);
    await mark(id, 0, "completed");
    expect(await state(id)).toEqual(["completed", null, ["completed"]]);
    expect(await entries(id)).toMatchObject([{ status: "confirmed", total: 1000 }]);
    // Rejected after it was confirmed: cancelled with the task, back with it, never a second one.
    await mark(id, 0, "rejected");
    expect(await entries(id)).toMatchObject([{ status: "cancelled" }]);
    await outside(id, { workStatus: "in_process" });
    expect(await state(id)).toEqual(["in_progress", "in_process", ["in_process"]]);
    expect(await entries(id)).toMatchObject([{ status: "draft", total: 1000 }]);
    expect((await q(sql`SELECT count(*)::int AS n FROM business_entries WHERE tenant_id = ${tenant}::uuid AND status <> 'cancelled' AND id = ANY(ARRAY(SELECT jsonb_array_elements_text(meta->'businessEntryIds')::uuid FROM tasks WHERE id = ${id}::uuid))`))[0].n).toBe(1);
  });

  it("several rows: the task waits for all of them, and a finished row keeps its own", async () => {
    const id = await create([row("Fund A", 1000), row("Fund B", 2000)]);
    await mark(id, 0, "completed");
    expect(await state(id)).toEqual(["in_progress", "in_process", ["completed", "started"]]);
    await outside(id, { workStatus: "link_sent" });
    expect(await state(id)).toEqual(["in_progress", "link_sent", ["completed", "link_sent"]]);
    await mark(id, 1, "rejected");
    expect(await state(id)).toEqual(["completed", null, ["completed", "rejected"]]);
    expect(await entries(id)).toMatchObject([{ status: "confirmed", total: 1000 }]);
  });

  it("editing the rows moves the task only when a status changed", async () => {
    const id = await create([row("Fund A", 1000)]);
    await outside(id, { workStatus: "link_sent" });
    await edit(id, [row("Fund A", 1500, { txnStatus: "link_sent" }), row("Fund B", 500)]);
    expect((await task(id)).meta.workStatus).toBe("link_sent");
    await edit(id, [row("Fund A", 1500, { txnStatus: "completed" }), row("Fund B", 500)]);
    expect(await state(id)).toEqual(["in_progress", "in_process", ["completed", "link_sent"]]);
  });

  it("a status marked on a new task is the task's", async () => {
    expect(await state(await createBank({ txnStatus: "link_sent" }))).toEqual(["in_progress", "link_sent", ["link_sent"]]);
    expect((await task(await createBank())).status).toBe("open");
  });

  it("bulk: each task's rows take the status", async () => {
    const [a, b] = [await createBank(), await create([row("Fund C", 700)])];
    const { POST } = await import("@/app/api/tasks/bulk/route");
    const bulk = async (value: string) => {
      const res = await POST(new NextRequest("http://t.in/api/tasks/bulk", { method: "POST", body: JSON.stringify({ ids: [a, b], action: "status", value }), headers: { "content-type": "application/json" } }));
      expect(res.status).toBe(200);
    };
    await bulk("completed");
    expect([await rows(a), await rows(b)]).toEqual([["completed"], ["completed"]]);
    expect(await entries(b)).toMatchObject([{ status: "confirmed", total: 700 }]);
    await bulk("in_progress");
    expect([await rows(a), await rows(b)]).toEqual([["in_process"], ["in_process"]]);
  });

  it("a task that needs sign-off: sent for approval by its row, and open again when sent back", async () => {
    const id = await createBank();
    await q(sql`UPDATE tasks SET requires_approval = true WHERE id = ${id}::uuid`);
    Object.assign(session, { userId: rm, roles: ["rm"] });
    await mark(id, 0, "completed");
    Object.assign(session, { userId: owner, roles: ["owner"] });
    expect((await task(id)).status).toBe("open");
    expect(await rows(id)).toEqual(["completed"]);
    await outside(id, { approvalAction: "reject", approvalNote: "Missing proof" });
    expect(await rows(id)).toEqual(["in_process"]);
    await outside(id, { approvalAction: "approve" });
    expect([(await task(id)).status, await rows(id)]).toEqual(["completed", ["completed"]]);
  });

  it("with the Business Entry status: a booked row reads In Process outside and is kept on Completed", async () => {
    flags.taskEntryOnStatus = true;
    try {
      const id = await create([row("Fund D", 900)]);
      expect(await entries(id)).toEqual([]);
      await mark(id, 0, "business_entry");
      expect(await state(id)).toEqual(["in_progress", "in_process", ["business_entry"]]);
      expect(await entries(id)).toMatchObject([{ status: "draft", total: 900 }]);
      await outside(id, { workStatus: "link_approved" });
      expect(await rows(id)).toEqual(["completed"]);
      expect(await entries(id)).toMatchObject([{ status: "confirmed", total: 900 }]);

      // Reopened from outside: back at Business Entry, its entry still there.
      await outside(id, { workStatus: "started" });
      expect(await rows(id)).toEqual(["business_entry"]);
      expect((await entries(id)).map((e) => e.total)).toEqual([900]);

      const two = await create([row("Fund E", 800)]);
      await mark(two, 0, "business_entry");
      await outside(two, { workStatus: "rejected", workStatusReason: "No" });
      expect([await rows(two), await entries(two)]).toEqual([["rejected"], []]);
      await mark(two, 0, "business_entry"); // reopens it
      expect(await state(two)).toEqual(["in_progress", "in_process", ["business_entry"]]);
      expect(await entries(two)).toMatchObject([{ status: "draft", total: 800 }]);
      // Only its own Status takes it back.
      await outside(two, { workStatus: "link_sent" });
      expect([await rows(two), (await entries(two)).map((e) => e.total)]).toEqual([["business_entry"], [800]]);
      await mark(two, 0, "started");
      expect([await rows(two), await entries(two)]).toEqual([["started"], []]);

      const many = await create([row("Fund F", 100), row("Fund G", 200)]);
      await mark(many, 0, "business_entry");
      await outside(many, { workStatus: "link_sent" });
      expect([await rows(many), (await entries(many)).map((e) => e.total)]).toEqual([["business_entry", "link_sent"], [100]]);
    } finally {
      delete flags.taskEntryOnStatus;
    }
  });

  it("switched off: each keeps its own", async () => {
    flags.taskRowStatusSync = false;
    try {
      const id = await createBank();
      await mark(id, 0, "completed");
      expect(await state(id)).toEqual(["open", null, ["completed"]]);
      await outside(id, { status: "in_progress" });
      expect(await state(id)).toEqual(["in_progress", null, ["completed"]]);
    } finally {
      flags.taskRowStatusSync = true;
    }
  });
});
