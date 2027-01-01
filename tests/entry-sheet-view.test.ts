/**
 * Business Entries: "Manage columns" and the Sheet view. A sheet save is the entry's own PATCH,
 * and an added column never shows a client the viewer may not see.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { canUseSheet } from "@/lib/sheet/page-data";
import { SheetModel } from "@/lib/sheet/model";
import { saveRow } from "@/lib/sheet/save";
import { entryCells, entryRequests, entrySheetColumns, type EntryLike } from "@/lib/sheet/entries";
import type { SheetRow } from "@/lib/sheet/core";
import { ENTRY_EXTRA_FIELDS, entryColumns, entryExtraOptions } from "@/lib/list-columns/entry-fields";

const TEST_DB = process.env.TEST_DATABASE_URL;
const session = { userId: "", tenantId: "", branchId: null as string | null, roles: ["owner"], permissions: null as string[] | null };
vi.mock("@/lib/auth/session", async (orig) => ({ ...(await orig<object>()), requireSession: async () => ({ ...session }) }));
vi.mock("@/lib/auth/license", async (orig) => ({
  ...(await orig<object>()),
  assertActiveLicense: async () => {},
  loadTenantLicense: async () => ({ featureFlags: {}, isRestricted: false }),
}));

const RM = "11111111-1111-4111-8111-111111111111";
const entry = (o: Partial<EntryLike> = {}): EntryLike => ({ businessDate: "2027-01-01", status: "draft", rmId: RM, platform: "Physical", chequeNo: "12", ...o });
const cols = (o: Partial<Parameters<typeof entrySheetColumns>[0]> = {}) => entrySheetColumns({
  rows: [], people: [{ id: RM, name: "Neha Shah" }], personName: () => "Left", statuses: ["draft", "confirmed", "cancelled"],
  platforms: ["Physical", "NSE"], associates: ["Asha"], transactionType: true, cheque: true, ...o,
});
const sheet = (e = entry()) => new SheetModel(cols(), [{ id: "e1", href: "/x", cells: { ...entryCells(e), name: "A Client", product: "Mutual Fund", amount: "5000" } } satisfies SheetRow], "p1");
const set = (m: SheetModel, key: string, text: string) => m.set([{ row: m.rows[0], col: m.cols.find((c) => c.key === key)!, text }]);

describe("the sheet", () => {
  it("locks what belongs to the schemes, the client and the registrar", () => {
    const m = sheet();
    for (const key of ["name", "product", "schemes", "amount", "rta"]) expect(m.lockOf(m.rows[0], m.cols.find((c) => c.key === key)!), key).not.toBe("");
    for (const key of ["businessDate", "status", "rmId", "platform", "notes"]) expect(m.lockOf(m.rows[0], m.cols.find((c) => c.key === key)!), key).toBe("");
  });
  it("asks only what the firm's form asks", () => {
    const keys = cols({ associates: null, transactionType: false, cheque: false }).map((c) => c.key);
    for (const k of ["associateName", "transactionType", "chequeNo", "chequeDate"]) expect(keys).not.toContain(k);
  });
  it("keeps a value no longer offered readable, without offering it", () => {
    const status = cols({ rows: [{ id: "e", href: "/", cells: { status: "rejected" } }] }).find((c) => c.key === "status")!;
    expect(status.options!.find((o) => o.value === "rejected")).toMatchObject({ label: "Reject", retired: true });
  });
  it("refuses an empty date and a status that is not offered", () => {
    const m = sheet();
    set(m, "businessDate", "");
    set(m, "status", "Sent");
    expect(m.errorOf(m.rows[0], m.cols.find((c) => c.key === "businessDate")!)).toContain("needed");
    expect(m.canSave(m.rows[0])).toBe(false);
  });
  it("saves through the entry's PATCH with what the cells showed", async () => {
    const m = sheet();
    set(m, "status", "Confirmed");
    set(m, "businessDate", "31 Dec 2026");
    const send = vi.fn(async () => new Response("{}", { status: 200 }));
    expect(await saveRow(m, "entries", m.rows[0], send as never)).toBe("saved");
    const [url, init] = send.mock.calls[0] as unknown as [string, RequestInit];
    expect([url, init.method]).toEqual(["/api/business-entries/e1", "PATCH"]);
    expect(JSON.parse(String(init.body))).toEqual({ status: "confirmed", businessDate: "2026-12-31", expected: { status: "draft", businessDate: "2027-01-01" } });
  });
  it("takes the cheque off an entry moved from Physical, and blanks go as null", () => {
    expect(entryRequests("e1", { platform: "NSE", notes: "" }, entryCells(entry({ notes: "x" })))[0].body).toEqual({
      platform: "NSE", notes: null, chequeNo: null, expected: { platform: "Physical", notes: "x", chequeNo: "12" },
    });
  });
  it("needs the Sheet view permission and a role that manages entries", () => {
    const s = (roles: string[], permissions: string[] | null = null) => ({ ...session, roles, permissions }) as never;
    expect(canUseSheet(s(["owner"]), "entries")).toBe(true);
    expect(canUseSheet(s(["back_office"], ["investor.view.all"]), "entries")).toBe(false);
    expect(canUseSheet(s(["back_office"], ["data.sheet"]), "entries")).toBe(true);
    expect(canUseSheet(s(["marketing"], ["data.sheet"]), "entries")).toBe(false);
  });
});

describe("the columns", () => {
  it("unique keys, none shared between the table's own and the added ones' labels", () => {
    const keys = ENTRY_EXTRA_FIELDS.map((f) => f.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(entryColumns({ hideRm: true }).map((c) => c.key)).not.toContain("rm");
  });
  it("withholds what the licence hides and what the firm's form does not ask", () => {
    const keys = (flags: Record<string, unknown>, ok = true) => entryExtraOptions((f) => ok || f !== "phone", flags).map((o) => o.key);
    expect(keys({})).not.toContain("associate");
    expect(keys({ entryAssociateName: true })).toContain("associate");
    expect(keys({}, false)).not.toContain("phone");
  });
});

describe.skipIf(!TEST_DB)("against the database", () => {
  const [tenant, owner, rm, mine, other, e1, e2] = Array.from({ length: 7 }, () => randomUUID());
  let db: typeof import("@/db/client");
  let sql: typeof import("drizzle-orm").sql;
  const q = async (t: ReturnType<typeof import("drizzle-orm").sql>) => db.withSystem(async (tx) => (await tx.execute(t)).rows as Array<Record<string, unknown>>);
  const patch = async (id: string, body: unknown) => {
    const { PATCH } = await import("@/app/api/business-entries/[id]/route");
    const res = await PATCH(new NextRequest("http://t.in/x", { method: "PATCH", body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    db = await import("@/db/client");
    ({ sql } = await import("drizzle-orm"));
    Object.assign(session, { userId: owner, tenantId: tenant });
    await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn, restrict_user_data_scope) VALUES (${tenant}::uuid, 'Ent', 'Ent', ${"ARN-EN-" + tenant.slice(0, 6)}, true)`);
    for (const [id, role] of [[owner, "owner"], [rm, "rm"]]) {
      await q(sql`INSERT INTO users (id, tenant_id, email, name, roles, status) VALUES (${id}::uuid, ${tenant}::uuid, ${"en-" + id.slice(0, 8) + "@t.in"}, ${role}, ARRAY[${role}]::text[], 'active')`);
    }
    await q(sql`INSERT INTO investors (id, tenant_id, name, rm_id, phone) VALUES (${mine}::uuid, ${tenant}::uuid, 'Mine', ${rm}::uuid, '9000000001'), (${other}::uuid, ${tenant}::uuid, 'Other', ${owner}::uuid, '9000000002')`);
    for (const [id, client] of [[e1, mine], [e2, other]]) {
      await q(sql`INSERT INTO business_entries (id, tenant_id, investor_id, client_name, business_date, rm_id, platform, total_amount) VALUES (${id}::uuid, ${tenant}::uuid, ${client}::uuid, 'Client', '2027-01-01', ${rm}::uuid, 'NSE', 5000)`);
      await q(sql`INSERT INTO business_entry_lines (tenant_id, entry_id, scheme_name, amount, folio_no) VALUES (${tenant}::uuid, ${id}::uuid, 'Fund A', 5000, '77')`);
    }
  });
  afterAll(async () => {
    if (!db) return;
    for (const t of ["events_outbox", "sips", "business_entry_lines", "business_entries", "notifications", "audit_log", "client_history", "investors", "users"]) {
      await q(sql`DELETE FROM ${sql.raw(t)} WHERE tenant_id = ${tenant}::uuid`).catch(() => {});
    }
    await q(sql`DELETE FROM tenants WHERE id = ${tenant}::uuid`).catch(() => {});
  });

  it("every added column reads, and a client the viewer may not see stays blank", async () => {
    const { loadEntryExtra } = await import("@/lib/list-columns/entry-fields");
    const { visibleClientExists } = await import("@/lib/transactions/client-scope");
    const options = ENTRY_EXTRA_FIELDS.map(({ key, label }) => ({ key, label }));
    const read = (who: typeof session) => db.withTenant(tenant, async (tx) =>
      loadEntryExtra(tx as never, [e1, e2], options.map((o) => o.key), options, await visibleClientExists(tx, who as never, sql`e.investor_id`)));
    const all = await read({ ...session });
    expect(all[e1]).toMatchObject({ platform: "NSE", phone: "9000000001", folios: "77", scheme_names: "Fund A" });
    expect(all[e2].phone).toBe("9000000002");
    const own = await read({ ...session, userId: rm, roles: ["rm"] });
    expect(own[e1].phone).toBe("9000000001");
    expect(own[e2]).toMatchObject({ platform: "NSE" });
    expect(own[e2].phone).toBeUndefined();
  });

  it("a sheet locks what the viewer's save would refuse", async () => {
    const { entrySheet } = await import("@/lib/sheet/page-data");
    const record = { id: e1, clientName: "Client", productType: "mutual_fund", totalAmount: "5000.00", status: "draft", rmId: rm, businessDate: "2027-01-01", lines: [{ t: "sip", a: "5000", s: "Fund A" }], rta: null };
    const build = (who: object) => db.withTenant(tenant, (tx) => entrySheet(tx as never, who as never, [record], { mutual_fund: "Mutual Fund" }, {}));
    const s = await build(session);
    expect(s.rows[0].locks).toBeUndefined();
    expect(s.rows[0].cells).toMatchObject({ name: "Client", product: "Mutual Fund", amount: "5000", schemes: "SIP ₹5,000 · Fund A" });
    expect(s.columns.map((c) => c.key)).not.toContain("chequeNo");
    expect((await build({ ...session, userId: randomUUID(), roles: ["rm"] })).rows[0].locks?.["*"]).toContain("booked it");
  });

  it("saves, and tells who changed a cell meanwhile without writing over it", async () => {
    expect((await patch(e1, { status: "confirmed", expected: { status: "draft" } })).status).toBe(200);
    const late = await patch(e1, { status: "cancelled", notes: "late", expected: { status: "draft", notes: "" } });
    expect(late.status).toBe(409);
    expect(late.body).toMatchObject({ code: "conflict", conflicts: { status: "confirmed" }, by: "owner" });
    expect(await q(sql`SELECT status, notes FROM business_entries WHERE id = ${e1}::uuid`)).toEqual([{ status: "confirmed", notes: null }]);
    // Every other caller sends no `expected`.
    expect((await patch(e1, { notes: "from the form" })).status).toBe(200);
  });
});
