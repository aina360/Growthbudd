/**
 * Why a firm's SIP book went DOWN with every register imported (Ahpal and others, 26 Dec 2026). DB-backed.
 *
 *   · a SIP rejected and registered again with the same start date: the rejected row stopped the live SIP
 *     the first import had stored, and the live row then left it closed for good;
 *   · two live SIPs of one start date and day were written over each other;
 *   · a daily SIP counted as a monthly one;
 *   · a SIP closed while the transaction files were not arriving never came back.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { SQL } from "drizzle-orm";

const TEST_DB = process.env.TEST_DATABASE_URL;
const HEAD = "Folio|SchCode|SchDesc|InvName|PAN|TrType|Freq|STARTDATE|ENDDATE|AMOUNT|TERMINATEDATE|IHNO|Status";
type O = Partial<Record<"freq" | "start" | "end" | "amt" | "no", string>>;
const row = (status: string, o: O = {}) =>
  `1111|1746|Scheme X|A||SIP|${o.freq ?? "Monthly"}|${o.start ?? "10/05/2024"}|${o.end ?? "10/05/2040"}|${o.amt ?? "5000"}||${o.no ?? ""}|${status}`;
const LIVE = "Live SIP";
const daysAgo = (n: number) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);

describe.skipIf(!TEST_DB)("a SIP register with twins", () => {
  const tenant = randomUUID();
  const inv = randomUUID();
  const folio = randomUUID();
  let withSystem: typeof import("@/db/client").withSystem;
  let sql: typeof import("drizzle-orm").sql;
  let processRtaFile: typeof import("@/lib/rta/process").processRtaFile;
  let getSipBook: typeof import("@/lib/metrics/sip").getSipBook;
  let completeExpiredSips: typeof import("@/lib/finance/sip-lifecycle").completeExpiredSips;
  let withTenant: typeof import("@/db/client").withTenant;

  const q = async <T = Record<string, unknown>>(t: SQL) => withSystem(async (tx) => (await tx.execute(t)).rows as T[]);
  const load = (rows: string[], importId?: string) =>
    withSystem((tx) => processRtaFile(tx, { tenantId: tenant, source: "kfintech", kind: "monthly_sip_book", text: [HEAD, ...rows].join("\n"), importId }));
  const book = async () => Number((await withSystem((tx) => getSipBook(tx, { tenantId: tenant }))).monthly);
  const instalment = (on: string, folioId = folio, no = "1111") => q(sql`
    INSERT INTO transactions (tenant_id, investor_id, folio_id, folio_number, amc_code, scheme_code, scheme_name, type, direction, amount, units, nav, order_id, order_date, status, source_feed)
    VALUES (${tenant}::uuid, ${inv}::uuid, ${folioId}::uuid, ${no}, 'P', '1746', 'Scheme X', 'sip', 'inflow', 5000, 10, 500, ${randomUUID()}, ${on}::date, 'processed', 'kfintech')`);
  const fileRow = async (at: string) => {
    const id = randomUUID();
    await q(sql`INSERT INTO rta_file_imports (id, tenant_id, source, kind, period_start, period_end, file_name, file_key, status, created_at)
      VALUES (${id}::uuid, ${tenant}::uuid, 'kfintech', 'monthly_sip_book', current_date, current_date, 'MFSD243.csv', 'k', 'completed', ${at}::timestamptz)`);
    return id;
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    ({ withSystem, withTenant } = await import("@/db/client"));
    ({ sql } = await import("drizzle-orm"));
    ({ processRtaFile } = await import("@/lib/rta/process"));
    ({ getSipBook } = await import("@/lib/metrics/sip"));
    ({ completeExpiredSips } = await import("@/lib/finance/sip-lifecycle"));
    await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${tenant}::uuid, 'Twins', 'Twins', ${"ARN-TW-" + tenant.slice(0, 6)})`);
    await q(sql`INSERT INTO investors (id, tenant_id, name, pan, dedup_pan, status) VALUES (${inv}::uuid, ${tenant}::uuid, 'A', ${"PAN" + inv.slice(0, 7).toUpperCase()}, true, 'active')`);
    await q(sql`INSERT INTO folios (id, tenant_id, investor_id, folio_number, amc_code, amc_name, rta) VALUES (${folio}::uuid, ${tenant}::uuid, ${inv}::uuid, '1111', 'P', 'ICICI', 'kfintech')`);
  });
  const clear = async (tables: string[]) => {
    for (const t of tables) await q(sql`DELETE FROM ${sql.raw(t)} WHERE tenant_id = ${tenant}::uuid`);
  };
  beforeEach(() => clear(["sip_rejections", "sips", "transactions", "rta_file_imports"]));
  afterAll(async () => {
    if (!withSystem) return;
    await clear(["sip_rejections", "sips", "transactions", "rta_file_imports", "folios", "investors"]);
    await q(sql`DELETE FROM tenants WHERE id = ${tenant}::uuid`);
  });

  it.each([["rejected row first", ["Process Rejection", LIVE]], ["live row first", [LIVE, "Process Rejection"]]])(
    "rejected and registered again the same day stays in the book on every import (%s)", async (_n, s) => {
      for (let i = 0; i < 3; i++) {
        await load(s.map((x) => row(x)));
        expect(await book()).toBe(5000);
      }
      expect(await q(sql`SELECT id FROM sips WHERE tenant_id = ${tenant}::uuid`)).toHaveLength(1);
    });

  it("a SIP the old import closed on its rejected twin is opened again", async () => {
    await load([row(LIVE)]);
    await q(sql`UPDATE sips SET status = 'stopped', remarks = 'KFintech: Process Rejection' WHERE tenant_id = ${tenant}::uuid`);
    await load([row("Process Rejection"), row(LIVE)]);
    expect(await book()).toBe(5000);
  });

  it("an OLD register run again does not open a SIP a newer one closed", async () => {
    const old = await fileRow(daysAgo(10));
    await fileRow(daysAgo(5));
    await load([row(LIVE)]);
    await q(sql`UPDATE sips SET status = 'stopped', remarks = 'KFintech: Terminated by Investor' WHERE tenant_id = ${tenant}::uuid`);
    await load([row(LIVE)], old);
    expect(await book()).toBe(0);
  });

  it("a SIP a person stopped stays stopped", async () => {
    await load([row(LIVE)]);
    await q(sql`UPDATE sips SET status = 'stopped', remarks = 'Client asked to stop' WHERE tenant_id = ${tenant}::uuid`);
    await load([row(LIVE)]);
    expect(await book()).toBe(0);
  });

  it("a registration that is only ended still stops its SIP", async () => {
    await load([row(LIVE)]);
    await load([row("Terminated by Investor")]);
    expect(await book()).toBe(0);
  });

  it("two live SIPs of one start date and day are both kept, on every import", async () => {
    const rows = [row(LIVE, { amt: "5000" }), row(LIVE, { amt: "3000" })];
    await load(rows);
    await load([...rows].reverse());
    expect(await book()).toBe(8000);
  });

  it("the same line twice is one SIP; the same line under two registration numbers is two", async () => {
    await load([row(LIVE), row(LIVE)]);
    expect(await book()).toBe(5000);
    await load([row(LIVE, { no: "71" }), row(LIVE, { no: "72" })]);
    expect(await book()).toBe(10000);
  });

  it("a daily SIP counts its business days, and one stored as monthly is corrected", async () => {
    await load([row(LIVE, { amt: "500" })]);
    expect(await book()).toBe(500);
    await load([row(LIVE, { amt: "500", freq: "Daily" })]);
    expect(await book()).toBe(500 * 21);
  });

  it("a completed SIP whose term the register extends is opened again", async () => {
    await load([row(LIVE, { end: "10/05/2025" })]);
    await q(sql`UPDATE sips SET status = 'completed' WHERE tenant_id = ${tenant}::uuid`);
    await load([row(LIVE, { end: "10/05/2025" })]);
    expect(await book()).toBe(0);
    await load([row(LIVE, { end: "10/05/2040" })]);
    expect(await book()).toBe(5000);
  });

  describe("a term that is over", () => {
    const setup = async () => {
      await load([row(LIVE, { end: "10/05/2025" })]);
      await q(sql`UPDATE sips SET folio_id = ${folio}::uuid WHERE tenant_id = ${tenant}::uuid`);
    };
    const pass = () => withTenant(tenant, (tx) => completeExpiredSips(tx));
    const migrate = () => withSystem((tx) =>
      tx.execute(sql.raw(readFileSync(join(process.cwd(), "drizzle/migrations/0419_reopen_sips_closed_while_feed_was_late.sql"), "utf8"))));

    it("is not closed by a transaction file that stopped arriving, and the migration puts back what was", async () => {
      await setup();
      await instalment(daysAgo(150)); // the ledger ends here for everybody
      expect((await pass()).closed).toBe(0);
      await q(sql`UPDATE sips SET status = 'completed' WHERE tenant_id = ${tenant}::uuid`);
      await migrate();
      expect(await book()).toBe(5000);
    });

    it("is closed when the ledger goes on and this SIP does not, and the migration leaves it closed", async () => {
      await setup();
      const other = randomUUID();
      await q(sql`INSERT INTO folios (id, tenant_id, investor_id, folio_number, amc_code, amc_name, rta) VALUES (${other}::uuid, ${tenant}::uuid, ${inv}::uuid, '2222', 'P', 'ICICI', 'kfintech')`);
      await instalment(daysAgo(150));
      await instalment(daysAgo(2), other, "2222");
      expect((await pass()).closed).toBe(1);
      await migrate();
      expect(await book()).toBe(0);
    });
  });
});
