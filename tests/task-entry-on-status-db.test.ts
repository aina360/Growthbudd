/** Flag taskEntryOnStatus: a Financial row is in Business Entries only once its Status is Business Entry. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { requestMark, rowMark, storedLines } from "@/lib/tasks/request-edit";

const flags: Record<string, boolean> = { taskEntryOnStatus: true, taskRowWorkStatuses: true };
const TEST_DB = process.env.TEST_DATABASE_URL;
const session = { userId: "", tenantId: "", branchId: null as string | null, roles: ["owner"], permissions: null as string[] | null };
vi.mock("@/lib/auth/session", async (orig) => ({ ...(await orig<object>()), requireSession: async () => ({ ...session }) }));
vi.mock("@/lib/auth/license", async (orig) => ({
  ...(await orig<object>()),
  assertActiveLicense: async () => {},
  loadTenantLicense: async () => ({ featureFlags: flags, isRestricted: false }),
}));

type Row = Record<string, unknown>;
describe.skipIf(!TEST_DB)("the Business Entry status books the entry — database", () => {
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

  const mark = async (id: string, i: number, status: string) => {
    const t = await task(id);
    const l = storedLines(t.type, t.meta, { id: client, name: "" })[i];
    return send("PATCH", `/${id}`, { rowStatus: { row: i, status, mark: rowMark(l) } });
  };
  const all = async (id: string) => (await q(sql`SELECT e.id, e.status, e.total_amount::float AS total FROM business_entries e JOIN audit_log a ON a.entity_id = e.id AND a.action = 'business_entry.create' WHERE a.after->>'fromTaskId' = ${id} ORDER BY e.created_at`)) as Array<{ id: string; status: string; total: number }>;
  const remove = async (id: string) => {
    const { POST } = await import("@/app/api/business-entries/bulk/route");
    return (await POST(new NextRequest("http://t.in/x", { method: "POST", body: JSON.stringify({ ids: [id], action: "delete" }) }))).json();
  };

  it("a new task books nothing until a row is set to Business Entry", async () => {
    const id = await create([row("Fund A", 1000), row("Fund B", 2000)]);
    expect(await all(id)).toEqual([]);
    for (const s of ["started", "link_sent", "link_approved", "completed"]) expect((await mark(id, 0, s)).status).toBe(200);
    expect(await all(id)).toEqual([]);

    const r = await mark(id, 0, "business_entry");
    expect(r.body.requestNote).toBe("Added to Business Entries as a draft.");
    expect(await entries(id)).toMatchObject([{ status: "draft", lines: ["Fund A 1000 lumpsum"] }]);
    // The second row joins the same draft; marking one again changes nothing.
    await mark(id, 1, "business_entry");
    await mark(id, 1, "business_entry");
    expect(await entries(id)).toMatchObject([{ status: "draft", total: 3000, lines: ["Fund A 1000 lumpsum", "Fund B 2000 lumpsum"] }]);
    // Completed keeps it, an earlier step or Rejected takes it out.
    await mark(id, 0, "completed");
    expect((await entries(id))[0].lines).toHaveLength(2);
    await mark(id, 1, "rejected");
    expect((await entries(id))[0].lines).toEqual(["Fund A 1000 lumpsum"]);
    expect((await mark(id, 0, "link_sent")).body.requestNote).toBe("Taken out of Business Entries.");
    expect(await entries(id)).toEqual([]);
    expect((await all(id)).map((e) => e.status)).toEqual(["cancelled"]);
    await mark(id, 0, "completed");
    expect(await entries(id)).toEqual([]);
  });

  it("completing the task confirms it; a row set on a completed task is confirmed at once, never twice", async () => {
    const id = await create([row("Fund A", 1000), row("Fund B", 2000)]);
    await mark(id, 0, "business_entry");
    await send("PATCH", `/${id}`, { status: "completed" });
    expect(await entries(id)).toMatchObject([{ status: "confirmed", total: 1000 }]);
    expect((await mark(id, 1, "business_entry")).body.requestNote).toBe("Added to Business Entries.");
    expect(await entries(id)).toMatchObject([{ status: "confirmed", total: 1000 }, { status: "confirmed", total: 2000 }]);
    // A confirmed entry is not undone from the task, and going back and forth does not book it again.
    expect((await mark(id, 1, "link_sent")).body.requestWarn).toBe(true);
    await mark(id, 1, "business_entry");
    expect(await all(id)).toHaveLength(2);
  });

  it("completing with no row set books nothing", async () => {
    const id = await create([row("Fund A", 1000)]);
    await send("PATCH", `/${id}`, { status: "completed" });
    expect(await all(id)).toEqual([]);
  });

  it("the status can be set on a new task and in Edit requests, and edited rows keep their place", async () => {
    const id = await create([row("Fund A", 1000, { txnStatus: "business_entry" }), row("Fund B", 2000)]);
    expect(await entries(id)).toMatchObject([{ status: "draft", lines: ["Fund A 1000 lumpsum"] }]);
    const held = storedLines("purchase", (await task(id)).meta, { id: client, name: "" }) as unknown as Row[];
    await edit(id, [{ ...held[0], amount: 1500 }, { ...held[1], txnStatus: "business_entry" }]);
    expect(await entries(id)).toMatchObject([{ status: "draft", lines: ["Fund A 1500 lumpsum", "Fund B 2000 lumpsum"] }]);
    expect(await all(id)).toHaveLength(1);
  });

  it("a deleted entry is let go of by its task and can be booked again", async () => {
    const id = await create([row("Fund A", 1000), row("Fund B", 2000)]);
    await mark(id, 0, "business_entry");
    const [e] = await entries(id);
    expect(await remove(e.id)).toMatchObject({ ok: true, count: 1 });
    expect((await task(id)).meta).not.toHaveProperty("businessEntryId");
    expect((await task(id)).meta).not.toHaveProperty("businessEntryIds");
    // Another row's step, or an edit, does not bring the deleted one back.
    await mark(id, 1, "link_sent");
    await edit(id, storedLines("purchase", (await task(id)).meta, { id: client, name: "" }).map((l, i) => (i ? { ...l, amount: 2100 } : l)) as unknown as Row[]);
    expect(await all(id)).toEqual([]);
    await mark(id, 1, "business_entry");
    expect(await entries(id)).toMatchObject([{ status: "draft", lines: ["Fund B 2100 lumpsum"] }]);
    await mark(id, 0, "started");
    await mark(id, 0, "business_entry");
    expect(await entries(id)).toMatchObject([{ status: "draft", total: 3100 }]);
  });

  it("refuses it where there is nothing to book, on a cancelled task, for a role that may not, and with the switch off", async () => {
    const id = await create([row("Fund A", 1000)]);
    session.roles = ["insurance_team"]; session.permissions = ["task.edit.all", "task.view.all", "investor.view.all"];
    expect((await mark(id, 0, "business_entry")).status).toBe(403);
    session.roles = ["owner"]; session.permissions = null;
    await send("PATCH", `/${id}`, { status: "cancelled" });
    expect((await mark(id, 0, "business_entry")).status).toBe(400);
    const m = await create([row("Fund A", 1000, { requestKey: "mandate_new" })]).catch(() => null);
    if (m) expect((await mark(m, 0, "business_entry")).status).toBe(400);
    expect(await all(id)).toEqual([]);
    flags.taskEntryOnStatus = false;
    const off = await create([row("Fund A", 1000)]);
    expect(await entries(off)).toMatchObject([{ status: "draft" }]);
    expect((await mark(off, 0, "business_entry")).status).toBe(400);
    // Booked when it was created: switching on later leaves it as it was.
    flags.taskEntryOnStatus = true;
    for (const s of ["link_sent", "business_entry", "started"]) expect((await mark(off, 0, s)).status).toBe(200);
    expect(await all(off)).toMatchObject([{ status: "draft", total: 1000 }]);
  });
});
