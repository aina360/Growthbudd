/**
 * A minor filed under the guardian's PAN takes their own at 18 (2026-12-08, migration 0324), and the
 * registrar's next file, still calling them a minor, lands on the same client.
 *
 * The database part needs a migrated Postgres in TEST_DATABASE_URL; skipped otherwise.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { isGrownUp, isGuardiansPan } from "@/lib/investors/minor-pan";
import type { RtaFolioRecord } from "@/lib/rta/types";

describe("when a minor may take their own PAN", () => {
  it("from the 18th birthday, and never without a date of birth", () => {
    expect(isGrownUp("2008-09-28", "2026-12-08")).toBe(true);
    expect(isGrownUp("2008-12-08", "2026-12-08")).toBe(true);
    expect(isGrownUp("2008-12-09", "2026-12-08")).toBe(false);
    expect(isGrownUp(null, "2026-12-08")).toBe(false);
    expect(isGrownUp("", "2026-12-08")).toBe(false);
  });

  it("does not accept the guardian's PAN as their own", () => {
    expect(isGuardiansPan("AAAPG1111A", "MINOR:AAAPG1111A:MAHIPATEL", null)).toBe(true);
    expect(isGuardiansPan("AAAPG2222B", "MINOR:MAHIPATEL", { guardian: { pan: "aaapg2222b" } })).toBe(true);
    expect(isGuardiansPan("AAAPC3333C", "MINOR:AAAPG1111A:MAHIPATEL", { guardian: { pan: "AAAPG1111A" } })).toBe(false);
  });
});

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("the registrar still calls them a minor", () => {
  let withSystem: typeof import("@/db/client").withSystem;
  let importRtaFolios: typeof import("@/lib/rta/import").importRtaFolios;
  let clientIdForPan: typeof import("@/lib/rta/client-match").clientIdForPan;
  let sql: typeof import("drizzle-orm").sql;

  const tenant = randomUUID();
  const grown = randomUUID();
  const oldKey = "MINOR:AAAPG1111A:MAHITESTPATEL";

  const q = async <T = any>(text: ReturnType<typeof import("drizzle-orm").sql>) =>
    withSystem(async (tx) => (await tx.execute(text)).rows as T[]);

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    ({ withSystem } = await import("@/db/client"));
    ({ importRtaFolios } = await import("@/lib/rta/import"));
    ({ clientIdForPan } = await import("@/lib/rta/client-match"));
    ({ sql } = await import("drizzle-orm"));
    await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${tenant}::uuid, 'Minor PAN Test', 'Minor PAN Test', ${"ARN-MP-" + tenant.slice(0, 6)})`);
    // As the edit screen leaves them: own PAN, not a minor, the old key remembered.
    await q(sql`INSERT INTO investors (id, tenant_id, name, pan, rta_minor_key, is_minor, investor_category, dob)
                VALUES (${grown}::uuid, ${tenant}::uuid, 'Mahi Test Patel', 'AAAPC3333C', ${oldKey}, false, 'individual', '2008-09-28')`);
  });

  afterAll(async () => {
    if (!withSystem) return;
    for (const t of ["audit_log", "transactions", "sips", "folios"]) {
      await q(sql`DELETE FROM ${sql.raw(t)} WHERE tenant_id = ${tenant}::uuid`).catch(() => {});
    }
    await q(sql`UPDATE investors SET family_id = NULL, guardian_investor_id = NULL WHERE tenant_id = ${tenant}::uuid`).catch(() => {});
    await q(sql`DELETE FROM families WHERE tenant_id = ${tenant}::uuid`).catch(() => {});
    await q(sql`DELETE FROM investors WHERE tenant_id = ${tenant}::uuid`).catch(() => {});
    await q(sql`DELETE FROM tenants WHERE id = ${tenant}::uuid`).catch(() => {});
  });

  it("finds them by the key they used to be filed under", async () => {
    expect(await withSystem((tx) => clientIdForPan(tx, tenant, oldKey))).toBe(grown);
    expect(await withSystem((tx) => clientIdForPan(tx, tenant, "AAAPC3333C"))).toBe(grown);
  });

  it("files the folio under them, with no second record and no turning back into a minor", async () => {
    const record = {
      rta: "cams",
      folioNumber: "F-MINOR-1",
      amcCode: "P",
      amcName: "ICICI Prudential",
      investor: { name: "Mahi Test Patel", category: "minor", isMinor: true, guardianPan: "AAAPG1111A", guardianName: "Manish Test Patel" },
      nominees: [],
      bank: {},
      schemes: [{ schemeCode: "P1746", schemeName: "Test Fund", units: 10, nav: 100, value: 1000 }],
      aum: 1000,
    } as unknown as RtaFolioRecord;
    await withSystem((tx) => importRtaFolios(tx, tenant, [record], { kind: "master" }));

    const named = await q<{ id: string; is_minor: boolean; pan: string }>(
      sql`SELECT id, is_minor, pan FROM investors WHERE tenant_id = ${tenant}::uuid AND name ILIKE 'mahi%'`,
    );
    expect(named).toEqual([{ id: grown, is_minor: false, pan: "AAAPC3333C" }]);
    const [folio] = await q<{ investor_id: string }>(sql`SELECT investor_id FROM folios WHERE tenant_id = ${tenant}::uuid AND folio_number = 'F-MINOR-1'`);
    expect(folio.investor_id).toBe(grown);
  });
});
