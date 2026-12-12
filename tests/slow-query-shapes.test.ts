/**
 * Two queries that became 20x slower in production on 10 Dec 2026, when the tenant policy changed the
 * plans Postgres picks (migration 0335). Both asked a large table once PER ROW for something one read
 * answers. (12 Dec: the client history went further, 180 -> 16 ms a batch of 50 clients.) The source checks keep the cheap shape; the database test pins the figures.
 * The database part runs only with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe("cheap query shapes", () => {
  it("client history finds each folio by id, and an id-less transaction's folio among the batch's own", () => {
    const src = readFileSync("src/lib/finance/valuation.ts", "utf8");
    expect(src).toContain("FROM folios fi WHERE fi.id = t.folio_id AND fi.tenant_id = t.tenant_id OFFSET 0");
    expect(src).toContain("WITH bf AS MATERIALIZED");
    expect(src).toContain("LEFT JOIN bf fn ON t.folio_id IS NULL");
    expect(src).not.toMatch(/LEFT JOIN folios fn/);
  });

  it("the filter dropdowns read a list's text values in one grouped pass", () => {
    const src = readFileSync("src/lib/filter/options.ts", "utf8");
    expect(src).toContain("GROUP BY GROUPING SETS");
    expect(src).not.toContain("CROSS JOIN LATERAL (VALUES");
  });

  it("the SIP reconciliation reads the recent ledger once", () => {
    const src = readFileSync("src/lib/metrics/sip-reconcile.ts", "utf8");
    expect(src).toContain("recent AS MATERIALIZED");
    expect(src.match(/FROM transactions x/g)).toHaveLength(1);
  });
});

describe.skipIf(!TEST_DB)("SIP reconciliation figures", () => {
  const tenant = randomUUID(), investor = randomUUID();
  let withSystem: typeof import("@/db/client").withSystem;
  let sql: typeof import("drizzle-orm").sql;

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    ({ withSystem } = await import("@/db/client"));
    ({ sql } = await import("drizzle-orm"));
    await withSystem(async (tx) => {
      await tx.execute(sql`INSERT INTO tenants (id, legal_name, display_name) VALUES (${tenant}::uuid, 'Recon T', 'Recon T')`);
      await tx.execute(sql`INSERT INTO investors (id, tenant_id, name, status) VALUES (${investor}::uuid, ${tenant}::uuid, 'Recon C', 'active')`);
      const sip = (folio: string | null, scheme: string, amount: number) => tx.execute(sql`
        INSERT INTO sips (tenant_id, investor_id, folio_number, scheme_name, amount, status, start_date)
        VALUES (${tenant}::uuid, ${investor}::uuid, ${folio}, ${scheme}, ${amount}, 'active', current_date - 300)`);
      const txn = (folio: string | null, scheme: string, amount: number, type: string, status: string, ago: number) => tx.execute(sql`
        INSERT INTO transactions (tenant_id, investor_id, folio_number, scheme_name, amount, type, direction, status, order_date)
        VALUES (${tenant}::uuid, ${investor}::uuid, ${folio}, ${scheme}, ${amount}, ${type}, 'inflow', ${status}, current_date - ${ago}::int)`);
      await sip("F1", "Alpha Fund - Growth", 1000); // debited: matched by name, punctuation ignored
      await txn("F1", "ALPHA FUND GROWTH", 1000, "sip", "processed", 10);
      await sip("F2", "Beta Fund", 2000); // folio active, its own SIP bounced → no debit
      await txn("F2", "Beta Fund", 2000, "sip", "rejected", 10);
      await sip("F3", "Gamma Fund", 4000); // folio not in the feed → says nothing
      await sip(null, "Delta Fund", 8000); // no folio number → says nothing
      await txn("F5", "Epsilon Fund", 16000, "sip", "processed", 10); // debited, not in the book
      await txn(null, "Zeta Fund", 32000, "sip", "processed", 10); // no folio number → not counted
    });
  });

  afterAll(async () => {
    await withSystem(async (tx) => {
      await tx.execute(sql`DELETE FROM transactions WHERE tenant_id = ${tenant}::uuid`);
      await tx.execute(sql`DELETE FROM sips WHERE tenant_id = ${tenant}::uuid`);
      await tx.execute(sql`DELETE FROM investors WHERE tenant_id = ${tenant}::uuid`);
      await tx.execute(sql`DELETE FROM tenants WHERE id = ${tenant}::uuid`);
    }).catch(() => undefined);
  });

  it("counts debited, missing from the book and not debited, rows without a folio number aside", async () => {
    const { loadSipReconciliation } = await import("@/lib/metrics/sip-reconcile");
    const r = await withSystem((tx) => loadSipReconciliation(tx, tenant));
    expect(r.debited).toEqual({ sips: 2, amount: 17000 });
    expect(r.debitedNotInBook).toEqual({ sips: 1, amount: 16000 });
    expect(r.inBookNotDebited).toEqual({ sips: 1, amount: 2000 });
  });
});
