/** The broker's brokerage report on the Equity desk: reading the file, and what it changes. */
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as XLSX from "xlsx";
import { readReport, reportDate } from "@/lib/equity/iifl-report";

const TEST_DB = process.env.TEST_DATABASE_URL;
let session: any = null;
vi.mock("@/lib/auth/session", async (orig) => ({ ...(await orig<object>()), requireSession: async () => session, getSession: async () => session }));

const COLS = ["ClientCode", "PartnerCode", "Date", "TypeValue", "TotalBrokerage", "CashDelivery", "CashIntraday", "TotalTurnover", "OnlineBrokerage", "OfflineBrokerage"];
type Line = [code: string, date: unknown, segment: string, brokerage: number | string, turnover?: number];
/** A report as the broker lays it out: an empty line, the headings, the rows, the total. */
function report(lines: Line[], over: { total?: number | null; cols?: string[]; type?: "xlsx" | "csv" } = {}) {
  const rows: unknown[][] = lines.map(([c, d, s, b, t]) => [c, "P1", d, s, b, s === "Cash" ? b : 0, 0, t ?? 1000, b, 0]);
  const total = over.total === undefined ? lines.reduce((x, l) => x + Number(String(l[3]).replace(/,/g, "")), 0) : over.total;
  if (total != null) rows.push(["", "", "", "", total, 0, 0, 0, 0, 0]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([[], over.cols ?? COLS, ...rows]), "Report");
  return XLSX.write(wb, { type: "buffer", bookType: over.type ?? "xlsx" }) as Buffer;
}
const TODAY = "2027-01-01";

describe("reading the report", () => {
  it("takes dates day first, as ISO and as Excel's own number", () => {
    expect(reportDate("05/01/2027")).toBe("2027-01-05");
    expect(reportDate("2026-12-30")).toBe("2026-12-30");
    expect(reportDate(46386)).toBe("2026-12-30");
    for (const bad of ["31/02/2026", "12/30/2026", "", null, "soon"]) expect(reportDate(bad), String(bad)).toBeNull();
  });

  it("gives one row per client, day and segment, and leaves the total out", () => {
    const rows = readReport(report([["ab1", "30/12/2026", "Cash", "1,200.50"], ["AB1", "30/12/2026", "Options", 20], ["AB1", "30/12/2026", "Cash", 10]]), TODAY);
    expect(rows.map((r) => [r.date, r.code, r.segment, r.brokerage])).toEqual([["2026-12-30", "AB1", "Cash", 1210.5], ["2026-12-30", "AB1", "Options", 20]]);
  });

  it("reads a CSV's dates day first too", () => {
    expect(readReport(report([["AB1", "05/12/2026", "Cash", 10]], { type: "csv" }), TODAY)[0].date).toBe("2026-12-05");
  });

  it("refuses a file it cannot trust, and says why", () => {
    const one: Line[] = [["AB1", "30/12/2026", "Cash", 100]];
    expect(() => readReport(report(one, { total: 900 }), TODAY)).toThrow(/incomplete/);
    expect(() => readReport(report([["AB1", "02/01/2027", "Cash", 1]]), TODAY)).toThrow(/future/);
    expect(() => readReport(report([["AB1", "someday", "Cash", 1]]), TODAY)).toThrow(/date of AB1/);
    expect(() => readReport(report([["AB1", "30/12/2026", "Cash", "n/a"]], { total: null }), TODAY)).toThrow(/amount of AB1/);
    expect(() => readReport(report(one, { cols: COLS.map((c) => (c === "Date" ? "Day" : c)) }), TODAY)).toThrow(/no Date column/);
    expect(() => readReport(report([]), TODAY)).toThrow(/no client rows/);
    expect(() => readReport(Buffer.from("name,amount\nx,1"), TODAY)).toThrow(/not IIFL/);
  });
});

describe.skipIf(!TEST_DB)("importing it — database", () => {
  const [on, off, pkg] = Array.from({ length: 3 }, () => randomUUID());
  const who: Record<string, { user: string; client: string; other: string }> = {};
  for (const t of [on, off]) who[t] = { user: randomUUID(), client: randomUUID(), other: randomUUID() };
  let db: typeof import("@/db/client");
  const q = async (t: any) => (await db.withSystem((tx) => tx.execute(t))).rows as any[];
  const as = (t: string, roles = ["back_office"], permissions: string[] | null = null) => { session = { tenantId: t, userId: who[t].user, branchId: null, roles, permissions, email: "", name: "U" }; };
  const req = async (url: string, init?: object) => new (await import("next/server")).NextRequest("http://localhost" + url, init);
  const send = async (file: Buffer, over: { save?: boolean; typed?: string } = {}) => {
    const form = new FormData();
    form.set("file", new File([new Uint8Array(file)], "report.xlsx"));
    if (over.save) form.set("save", "1");
    if (over.typed) form.set("typed", over.typed);
    const { POST } = await import("@/app/api/equity/brokerage-import/route");
    const res = await POST(await req("/x", { method: "POST", body: form }));
    return { status: res.status, json: await res.json() };
  };
  const clients = async (from: string, to: string) => {
    const { GET } = await import("@/app/api/equity/client-brokerage/route");
    return (await GET(await req(`/x?from=${from}&to=${to}`))).json();
  };
  const days = (t: string) => q(sql`SELECT to_char(trade_date, 'YYYY-MM-DD') AS d, brokerage::float AS b, active_clients AS c, import_id IS NOT NULL AS rep FROM equity_brokerage_days WHERE tenant_id = ${t}::uuid ORDER BY trade_date, brokerage`);
  const month = async (t: string, p: string) => (await q(sql`SELECT amount::float AS a FROM equity_brokerage WHERE tenant_id = ${t}::uuid AND period = ${p}`))[0]?.a;
  const typeDay = (t: string, d: string, b: number) => q(sql`INSERT INTO equity_brokerage_days (tenant_id, trade_date, brokerage) VALUES (${t}::uuid, ${d}::date, ${b})`);

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!; process.env.APP_DATABASE_URL = ""; process.env.ALLOW_SYSTEM_TX = "1";
    db = await import("@/db/client");
    await q(sql`INSERT INTO packages (id, key, name) VALUES (${pkg}::uuid, ${"eb-" + pkg.slice(0, 6)}, 'Eb')`);
    for (const t of [on, off]) {
      await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${t}::uuid, 'Eb', 'Eb', ${"ARN-EB-" + t.slice(0, 6)})`);
      await q(sql`INSERT INTO subscriptions (tenant_id, package_id, package_key, status, feature_flags_override)
        VALUES (${t}::uuid, ${pkg}::uuid, 'eb', 'active', ${JSON.stringify(t === on ? { zohoImport: true } : {})}::jsonb)`);
      await q(sql`INSERT INTO users (id, tenant_id, email, name, roles, status) VALUES (${who[t].user}::uuid, ${t}::uuid, ${"eb-" + t.slice(0, 8) + "@t.in"}, 'Desk', ARRAY['back_office']::text[], 'active')`);
      for (const c of [who[t].client, who[t].other]) await q(sql`INSERT INTO investors (id, tenant_id, name, rm_id) VALUES (${c}::uuid, ${t}::uuid, 'Asha Test', ${who[t].user}::uuid)`);
    }
    await q(sql`INSERT INTO equity_dmat_accounts (tenant_id, investor_id, client_name, dmat_number, broker, opened_date)
      VALUES (${on}::uuid, ${who[on].client}::uuid, 'Asha Test', ' ab1 ', 'IIFL', '2026-01-01')`);
  }, 90_000);

  afterAll(async () => {
    if (!db) return;
    for (const t of [on, off]) {
      for (const tbl of ["equity_client_codes", "equity_brokerage_days", "equity_brokerage_imports", "equity_brokerage", "equity_dmat_accounts", "investors", "audit_log", "users", "subscriptions"]) {
        await q(sql`DELETE FROM ${sql.raw(tbl)} WHERE tenant_id = ${t}::uuid`);
      }
      await q(sql`DELETE FROM tenants WHERE id = ${t}::uuid`);
    }
    await q(sql`DELETE FROM packages WHERE id = ${pkg}::uuid`);
  }, 60_000);

  it("is only for a firm with the desk, and a person who may use it", async () => {
    const file = report([["AB1", "30/11/2026", "Cash", 1]]);
    as(off); expect((await send(file)).status).toBe(404);
    as(on, ["rm"]); expect((await send(file)).status).toBe(403);
    as(on, ["rm"], ["equity.desk"]); expect((await send(file)).status).toBe(200);
  });

  it("shows first, saves after, and never doubles a day", async () => {
    as(on);
    const week = report([["AB1", "02/11/2026", "Cash", 100], ["ZZ9", "02/11/2026", "Options", 40], ["AB1", "03/11/2026", "Cash", 60]]);
    const seen = (await send(week)).json.preview;
    expect(seen).toMatchObject({ from: "2026-11-02", to: "2026-11-03", clients: 2, brokerage: 200, unlinked: [{ code: "ZZ9", brokerage: 40 }] });
    expect(await days(on)).toEqual([]);

    expect((await send(week, { save: true })).json.done).toMatchObject({ added: 2, updated: 0, kept: 0 });
    // The month's file covers the same two days, one of them corrected.
    const whole = report([["AB1", "02/11/2026", "Cash", 100], ["ZZ9", "02/11/2026", "Options", 50], ["AB1", "03/11/2026", "Cash", 60], ["AB1", "04/11/2026", "Cash", 5]]);
    expect((await send(whole, { save: true })).json.done).toMatchObject({ added: 1, updated: 2, kept: 0 });
    expect((await days(on)).map((d) => [d.d, d.b, d.c])).toEqual([["2026-11-02", 150, 2], ["2026-11-03", 60, 1], ["2026-11-04", 5, 1]]);
    expect(await month(on, "2026-11")).toBe(215);
    const { GET } = await import("@/app/api/equity/brokerage-import/route");
    expect((await (await GET()).json()).imports).toHaveLength(1);
  });

  it("adds up by client, and a code picked for a client counts as theirs", async () => {
    as(on);
    const before = await clients("2026-11-01", "2026-11-30");
    expect(before.rows.map((r: any) => [r.name, r.brokerage, r.cash, r.fno, r.days])).toEqual([["Asha Test", 165, 165, 0, 3], [null, 50, 0, 50, 1]]);
    expect(before.rows[0].rmName).toBe("Desk");
    const { POST } = await import("@/app/api/equity/client-brokerage/route");
    const link = async (investorId: string) => (await POST(await req("/x", { method: "POST", body: JSON.stringify({ code: "zz9", investorId }) }))).status;
    expect(await link(who[off].client)).toBe(400);
    expect(await link(who[on].client)).toBe(200);
    const after = await clients("2026-11-01", "2026-11-30");
    expect(after.rows.map((r: any) => [r.codes, r.brokerage])).toEqual([[["AB1", "ZZ9"], 215]]);
    expect((await clients("2026-11-04", "2026-11-04")).rows[0].brokerage).toBe(5);
  });

  it("keeps a day typed by hand unless asked, and never one entered twice", async () => {
    as(on);
    await typeDay(on, "2026-10-01", 900); await typeDay(on, "2026-10-02", 10); await typeDay(on, "2026-10-02", 20);
    const file = report([["AB1", "01/10/2026", "Cash", 500], ["AB1", "02/10/2026", "Cash", 5]]);
    expect((await send(file)).json.preview.days.map((d: any) => [d.typed, d.typedTwice])).toEqual([[900, false], [30, true]]);
    expect((await send(file, { save: true })).json.done).toMatchObject({ added: 0, updated: 0, kept: 2 });
    expect(await month(on, "2026-10")).toBe(930);
    expect(await clients("2026-10-01", "2026-10-31")).toMatchObject({ reportTotal: 505, typedTotal: 930 });
    expect((await send(file, { save: true, typed: "replace" })).json.done).toMatchObject({ added: 0, updated: 1, kept: 1 });
    expect(await month(on, "2026-10")).toBe(530);
  });

  it("warns of a month that only has a total", async () => {
    as(on);
    await q(sql`INSERT INTO equity_brokerage (tenant_id, period, amount) VALUES (${on}::uuid, '2026-08', 5000)`);
    expect((await send(report([["AB1", "03/08/2026", "Cash", 7]]))).json.preview.typedMonths).toEqual([{ period: "2026-08", amount: 5000 }]);
  });

  it("takes a report out with the days it added, and leaves corrected days", async () => {
    as(on);
    await send(report([["AB1", "01/09/2026", "Cash", 70], ["AB1", "02/09/2026", "Cash", 30]]), { save: true });
    const [first] = await q(sql`SELECT id, import_id FROM equity_brokerage_days WHERE tenant_id = ${on}::uuid AND trade_date = '2026-09-01'`);
    const { updateBrokerageDay, upsertZohoBrokerageDays } = await import("@/lib/equity/brokerage-days");
    await db.withTenant(on, (tx) => updateBrokerageDay(tx, on, first.id, { brokerage: 75 }));
    // Zoho sending a day the report already has does not add it again.
    await db.withTenant(on, (tx) => upsertZohoBrokerageDays(tx, on, [{ zohoId: "z1", tradeDate: "2026-09-02", brokerage: 30, turnover: null, activeClients: null }]));
    expect(await month(on, "2026-09")).toBe(105);
    const { DELETE } = await import("@/app/api/equity/brokerage-import/[id]/route");
    const del = async (id: string) => (await DELETE(await req("/x", { method: "DELETE" }), { params: Promise.resolve({ id }) })).status;
    as(off); expect(await del(first.import_id)).toBe(404);
    as(on); expect(await del(first.import_id)).toBe(200);
    expect(await month(on, "2026-09")).toBe(75);
    expect((await clients("2026-09-01", "2026-09-30")).rows).toEqual([]);
  });
});
