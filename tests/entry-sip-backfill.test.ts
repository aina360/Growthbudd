/**
 * A counted business entry puts its SIPs in the SIP book exactly once, and
 * never next to the same SIP the registrar's feed already brought in.
 *
 * Entries confirmed outside their task (entry page, bulk, email) before
 * 2026-12-08 never registered their SIPs; the nightly scan's
 * backfillEntrySips sends each through registerEntrySips once.
 *
 * Needs a migrated Postgres: set TEST_DATABASE_URL. Skipped otherwise.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("SIPs of counted business entries", () => {
  let withSystem: typeof import("@/db/client").withSystem;
  let schema: typeof import("@/db/schema");
  let eq: typeof import("drizzle-orm").eq;
  let backfillEntrySips: typeof import("@/lib/business/create-entry").backfillEntrySips;

  const tenant = randomUUID();
  const rm = randomUUID();
  const client = randomUUID();
  const entryA = randomUUID(); // two SIP lines, one already in the book
  const entryB = randomUUID(); // a draft: not counted, not touched

  const sipsInBook = () =>
    withSystem(async (tx) =>
      tx.select({ scheme: schema.sips.schemeName, amount: schema.sips.amount }).from(schema.sips).where(eq(schema.sips.investorId, client)),
    );

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    ({ withSystem } = await import("@/db/client"));
    schema = await import("@/db/schema");
    ({ eq } = await import("drizzle-orm"));
    ({ backfillEntrySips } = await import("@/lib/business/create-entry"));

    await withSystem(async (tx) => {
      await tx.insert(schema.tenants).values({
        id: tenant, legalName: "SIP Test", displayName: "SIP Test", arn: `ARN-SP-${tenant.slice(0, 6)}`,
      } as any);
      await tx.insert(schema.users).values({
        id: rm, tenantId: tenant, email: `rm-${rm.slice(0, 8)}@example.test`, name: "Test RM", status: "active",
      } as any);
      await tx.insert(schema.investors).values({ id: client, tenantId: tenant, name: "Ravi Shah", rmId: rm } as any);
      // The registrar already reported the Parag Parikh SIP.
      await tx.insert(schema.sips).values({
        tenantId: tenant, investorId: client, schemeName: "Parag Parikh Flexi Cap Fund - Regular Plan - Growth",
        amount: "5000", frequency: "monthly", sipDate: "10", status: "active", rmId: rm,
      } as any);
      for (const [id, status] of [[entryA, "confirmed"], [entryB, "draft"]] as const) {
        await tx.insert(schema.businessEntries).values({
          id, tenantId: tenant, investorId: client, clientName: "Ravi Shah", businessDate: "2026-11-15",
          status, rmId: rm, createdById: rm,
        } as any);
        await tx.insert(schema.businessEntryLines).values([
          { entryId: id, tenantId: tenant, schemeName: "Parag Parikh Flexi Cap Fund Growth", txnType: "sip", amount: "5000", frequency: "monthly", sipDate: "10" },
          { entryId: id, tenantId: tenant, schemeName: "HDFC Mid-Cap Opportunities Fund Growth", txnType: "sip", amount: "3000", frequency: "monthly", sipDate: "5" },
        ] as any);
      }
    });
  });

  afterAll(async () => {
    try {
      await withSystem(async (tx) => {
        for (const t of [schema.eventsOutbox, schema.auditLog, schema.sips, schema.businessEntryLines, schema.businessEntries] as any[]) {
          await tx.delete(t).where(eq(t.tenantId, tenant));
        }
        await tx.delete(schema.investors).where(eq(schema.investors.id, client));
        await tx.delete(schema.users).where(eq(schema.users.id, rm));
        await tx.delete(schema.tenants).where(eq(schema.tenants.id, tenant));
      });
    } catch {
      /* best effort */
    }
  });

  it("adds only the SIP the book does not already have", async () => {
    const r = await withSystem((tx) => backfillEntrySips(tx, tenant));
    expect(r).toEqual({ entries: 1, sips: 1 });
    const book = await sipsInBook();
    expect(book).toHaveLength(2);
    expect(book.filter((s) => s.scheme?.startsWith("Parag"))).toHaveLength(1);
    expect(book.some((s) => s.scheme?.startsWith("HDFC") && Number(s.amount) === 3000)).toBe(true);
  });

  it("looks at each entry once", async () => {
    const r = await withSystem((tx) => backfillEntrySips(tx, tenant));
    expect(r).toEqual({ entries: 0, sips: 0 });
    expect(await sipsInBook()).toHaveLength(2);
  });
});
