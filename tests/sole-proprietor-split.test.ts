/**
 * A sole proprietorship and its owner are two clients on one PAN
 * (2026-12-23): their folios and history stay apart and nothing merges them.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { keptApart } from "@/lib/investors/business-record";
import { findClusters } from "@/lib/investors/duplicate-clusters";
import { chooseClient } from "@/lib/rta/process";
import type { RtaFolioRecord } from "@/lib/rta/types";

const PAN = "AAAPS1111A";

describe("one PAN, a business and its owner", () => {
  it("keeps the pair apart, and only the pair", () => {
    expect(keptApart({ pan: PAN, type: "individual" }, { pan: PAN.toLowerCase(), type: "sole_proprietor" })).toBe(true);
    expect(keptApart({ pan: PAN, type: "individual" }, { pan: PAN, type: "individual" })).toBe(false);
    expect(keptApart({ pan: PAN, type: "sole_proprietor" }, { pan: PAN, type: "sole_proprietor" })).toBe(false);
    expect(keptApart({ pan: null, type: "individual" }, { pan: null, type: "sole_proprietor" })).toBe(false);
  });

  const row = (id: string, name: string, type: string) => ({
    id, name, pan: PAN, type, phone: "9812345678", alternate_phone: null, whatsapp_phone: null,
    email: "r@x.in", dob: null, is_minor: false, aum: 0, rm_name: null,
  });

  it("does not offer them as duplicates, by PAN, name or contact", () => {
    const pair = [row("o", "Ramesh Patel", "individual"), row("b", "Ramesh Patel", "sole_proprietor")];
    expect(findClusters(pair).filter((c) => c.kind !== "Phone" && c.kind !== "Email")).toEqual([]);
  });

  it("still finds two records of the same owner, or of the same business", () => {
    const rows = [
      row("o1", "Ramesh Patel", "individual"), row("o2", "Ramesh Patel", "individual"),
      row("b1", "Patel Traders", "sole_proprietor"), row("b2", "Patel Traders", "sole_proprietor"),
    ];
    const pan = findClusters(rows).filter((c) => c.kind === "PAN").map((c) => [...c.ids].sort().join(",")).sort();
    expect(pan).toEqual(["b1,b2", "o1,o2"]);
  });

  it("leaves a business folio with the business when a row prints the PAN", () => {
    expect(chooseClient("owner", { amcCode: "", investorId: "business", keepsFolio: true })).toBe("business");
  });
});

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("the registrar master import and a sole proprietorship", () => {
  const firm = randomUUID();
  const legacy = randomUUID();
  let withSystem: typeof import("@/db/client").withSystem;
  let importRtaFolios: typeof import("@/lib/rta/import").importRtaFolios;
  let mergeInvestors: typeof import("@/lib/investors/merge").mergeInvestors;
  let loadExactPanGroups: typeof import("@/lib/investors/merge").loadExactPanGroups;
  let clientIdForPan: typeof import("@/lib/rta/client-match").clientIdForPan;
  let sql: typeof import("drizzle-orm").sql;
  const q = async <T = any>(t: ReturnType<typeof import("drizzle-orm").sql>) => withSystem(async (tx) => (await tx.execute(t)).rows as T[]);

  const rec = (folio: string, business: boolean, taxStatus: string | null = business ? "Sole Proprietorship" : "Individual"): RtaFolioRecord =>
    ({
      rta: "kfintech", folioNumber: folio, amcCode: "100", amcName: "Some AMC",
      investor: {
        pan: PAN, name: business && taxStatus ? "Patel Traders" : "Ramesh Patel",
        category: business && taxStatus ? "sole_proprietor" : "individual", taxStatus,
      },
      nominees: [], bank: {},
      schemes: [{ schemeCode: "S1", schemeName: "Fund", units: 10, nav: 100, value: 1000 }],
      aum: 1000,
    }) as unknown as RtaFolioRecord;
  const load = (tenant: string, records: RtaFolioRecord[], kind: "master" | "holdings" = "master") =>
    withSystem((tx) => importRtaFolios(tx, tenant, records, { kind }));

  type Client = { id: string; name: string; investor_category: string; dedup_pan: boolean; folios: string[] };
  const clients = (tenant: string) =>
    q<Client>(sql`
      SELECT i.id::text AS id, i.name, i.investor_category, i.dedup_pan,
             ARRAY(SELECT f.folio_number FROM folios f WHERE f.investor_id = i.id ORDER BY 1) AS folios
        FROM investors i WHERE i.tenant_id = ${tenant}::uuid AND i.merged_into_id IS NULL AND i.deleted_at IS NULL
       ORDER BY i.investor_category`);
  const shape = async (tenant: string) =>
    (await clients(tenant)).map((c) => [c.name, c.investor_category, c.folios.join(",")]);
  const apart = [["Ramesh Patel", "individual", "F1"], ["Patel Traders", "sole_proprietor", "F2"]];

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    ({ withSystem } = await import("@/db/client"));
    ({ importRtaFolios } = await import("@/lib/rta/import"));
    ({ mergeInvestors, loadExactPanGroups } = await import("@/lib/investors/merge"));
    ({ clientIdForPan } = await import("@/lib/rta/client-match"));
    ({ sql } = await import("drizzle-orm"));
    for (const t of [firm, legacy]) {
      await q(sql`INSERT INTO tenants (id, legal_name, display_name, arn) VALUES (${t}::uuid, 'Prop', 'Prop', ${"ARN-SP-" + t.slice(0, 6)})`);
    }
  });
  afterAll(async () => {
    if (!withSystem) return;
    for (const t of [firm, legacy]) {
      for (const table of ["sips", "folios", "investors"]) await q(sql`DELETE FROM ${sql.raw(table)} WHERE tenant_id = ${t}::uuid`).catch(() => {});
      await q(sql`DELETE FROM tenants WHERE id = ${t}::uuid`).catch(() => {});
    }
  });

  it("files each on its own record, and stays so on the next file", async () => {
    await load(firm, [rec("F1", false), rec("F2", true)]);
    expect(await shape(firm)).toEqual(apart);
    const [owner, business] = await clients(firm);
    expect([owner.dedup_pan, business.dedup_pan]).toEqual([true, false]);

    await load(firm, [rec("F2", true), rec("F1", false)]);
    expect(await shape(firm)).toEqual(apart);
  });

  it("keeps a business folio there when a holdings file gives no tax status", async () => {
    await load(firm, [rec("F1", false, null), rec("F2", true, null)], "holdings");
    expect((await clients(firm)).map((c) => c.folios.join(","))).toEqual(["F1", "F2"]);
  });

  it("finds the owner by the bare PAN, and merges neither way", async () => {
    const [owner, business] = await clients(firm);
    expect(await withSystem((tx) => clientIdForPan(tx, firm, PAN))).toBe(owner.id);
    expect(await withSystem((tx) => loadExactPanGroups(tx, firm))).toEqual([]);
    for (const [survivorId, loserId] of [[owner.id, business.id], [business.id, owner.id]]) {
      const res = await withSystem((tx) => mergeInvestors(tx, { tenantId: firm, survivorId, loserId, byUserId: null, source: "system" }));
      expect("error" in res && res.error).toMatch(/kept as separate clients/);
    }
  });

  it("splits a record that already holds both, with each folio's SIPs", async () => {
    // As the old import left it: one record, named and typed after whichever row came first.
    const mixed = randomUUID();
    await q(sql`INSERT INTO investors (id, tenant_id, pan, name, investor_category)
                VALUES (${mixed}::uuid, ${legacy}::uuid, ${PAN}, 'Patel Traders', 'sole_proprietor')`);
    const folio = async (number: string) =>
      (await q<{ id: string }>(sql`INSERT INTO folios (tenant_id, investor_id, folio_number, amc_code, amc_name, rta)
          VALUES (${legacy}::uuid, ${mixed}::uuid, ${number}, '100', 'Some AMC', 'kfintech') RETURNING id::text AS id`))[0].id;
    await folio("F1");
    const f2 = await folio("F2");
    for (const [folioId, amount] of [[f2, 500], [null, 700]] as const) {
      await q(sql`INSERT INTO sips (tenant_id, investor_id, folio_id, folio_number, amount, status)
                  VALUES (${legacy}::uuid, ${mixed}::uuid, ${folioId}::uuid, 'F2', ${amount}, 'active')`);
    }

    await load(legacy, [rec("F1", false), rec("F2", true)]);
    expect(await shape(legacy)).toEqual(apart);
    const [owner, business] = await clients(legacy);
    expect(owner.id).toBe(mixed);
    const sips = await q<{ investor_id: string }>(sql`SELECT investor_id::text AS investor_id FROM sips WHERE tenant_id = ${legacy}::uuid`);
    expect(sips.map((s) => s.investor_id)).toEqual([business.id, business.id]);
  });
});
