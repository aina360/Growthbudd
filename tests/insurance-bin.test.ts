import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import type { SessionUser } from "@/lib/auth/session";
import { restoreError } from "@/lib/insurance/bin";
import { needsRecordDelete } from "@/lib/auth/record-delete";

vi.mock("@/lib/auth/license", async (orig) => ({ ...(await orig<object>()), loadTenantLicense: async () => ({ featureFlags: { insuranceBin: true, insuranceRfq: true } }) }));

describe("what stops a restore", () => {
  it("is said in plain words", () => {
    expect(restoreError({ code: "23505" })).toMatch(/already another record/);
    expect(restoreError({ cause: { code: "23503" } })).toMatch(/no longer here/);
    expect(restoreError(new Error("x"))).toBeNull();
  });
  it("needs the delete permission to remove for good", () => expect(needsRecordDelete("DELETE", "/api/insurance/bin/abc")).toBe(true));
});

const TEST_DB = process.env.TEST_DATABASE_URL ?? "";
describe.skipIf(!TEST_DB)("Trash, on a database", () => {
  const T = crypto.randomUUID(), OWNER = crypto.randomUUID(), C = crypto.randomUUID(), P = crypto.randomUUID(), NEXT = crypto.randomUUID(), CLAIMED = crypto.randomUUID(), OPP = crypto.randomUUID(), RFQ = crypto.randomUUID(), CLAIM = crypto.randomUUID(), L1 = crypto.randomUUID(), L2 = crypto.randomUUID(), L3 = crypto.randomUUID();
  const me = { userId: OWNER, tenantId: T, branchId: undefined, roles: ["owner"], permissions: undefined, email: "a@x.test", name: "A" } as unknown as SessionUser;
  let db: typeof import("@/db/client"), bin: typeof import("@/lib/insurance/bin"), restore: typeof import("@/lib/leads/restore");
  type Tx = Parameters<Parameters<typeof db.withTenant>[1]>[0];
  const tx = <R>(fn: (t: Tx) => Promise<R>) => db.withTenant(T, fn, { userId: OWNER, roles: ["owner"] });
  const q = async (s: ReturnType<typeof sql>) => (await tx((t) => t.execute(s))).rows as Array<Record<string, unknown>>;
  const binId = async (id: string) => (await q(sql`SELECT id FROM deleted_records WHERE tenant_id = ${T}::uuid AND record_id = ${id}::uuid`))[0]?.id as string;

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB; process.env.APP_DATABASE_URL = TEST_DB;
    db = await import("@/db/client"); bin = await import("@/lib/insurance/bin"); restore = await import("@/lib/leads/restore");
    await tx(async (t) => {
      await t.execute(sql`SELECT set_config('app.is_platform_admin', 'true', true)`);
      await t.execute(sql`INSERT INTO tenants (id, display_name, legal_name) VALUES (${T}::uuid, 'Bin test', 'Bin test')`);
      await t.execute(sql`INSERT INTO users (id, tenant_id, email, name, roles, status) VALUES (${OWNER}::uuid, ${T}::uuid, ${`${OWNER}@x.test`}, 'Owner', ARRAY['owner']::text[], 'active')`);
      await t.execute(sql`INSERT INTO investors (id, tenant_id, name, rm_id) VALUES (${C}::uuid, ${T}::uuid, 'Asha Test', ${OWNER}::uuid)`);
      for (const [id, no] of [[P, "P/1"], [NEXT, "P/2"], [CLAIMED, "P/3"]])
        await t.execute(sql`INSERT INTO insurance_policies (id, tenant_id, investor_id, policy_type, plan_name, insurer, policy_number, status, sum_assured, annual_premium, details) VALUES (${id}::uuid, ${T}::uuid, ${C}::uuid, 'health', 'Optima', 'Star', ${no}, 'active', 500000, 12000, '{"product":"Health"}'::jsonb)`);
      await t.execute(sql`UPDATE insurance_policies SET renewed_from_id = ${P}::uuid WHERE id = ${NEXT}::uuid`);
      await t.execute(sql`INSERT INTO insurance_policy_endorsements (tenant_id, policy_id, kind, status) SELECT ${T}::uuid, ${P}::uuid, 'other', 'requested'`);
      await t.execute(sql`INSERT INTO insurance_claims (id, tenant_id, investor_id, policy_id, proposer_name) VALUES (${CLAIM}::uuid, ${T}::uuid, ${C}::uuid, ${CLAIMED}::uuid, 'Asha Test')`);
      await t.execute(sql`INSERT INTO client_opportunities (id, tenant_id, investor_id, product, pipeline, owner_id) VALUES (${OPP}::uuid, ${T}::uuid, ${C}::uuid, 'health_insurance', 'insurance', ${OWNER}::uuid)`);
      await t.execute(sql`INSERT INTO insurance_rfqs (id, tenant_id, opportunity_id, rfq_no, policy_type, covers) VALUES (${RFQ}::uuid, ${T}::uuid, ${OPP}::uuid, 'RFQ-1', 'health', ARRAY['OPD', 'Maternity'])`);
      await t.execute(sql`INSERT INTO insurance_rfq_quotes (tenant_id, rfq_id, insurer, status, premium) VALUES (${T}::uuid, ${RFQ}::uuid, 'Star', 'quoted', 900), (${T}::uuid, ${RFQ}::uuid, 'Care', 'awaited', NULL)`);
      for (const [id, name] of [[L1, "One"], [L2, "Two"], [L3, "Merged"]]) await t.execute(sql`INSERT INTO leads (id, tenant_id, name, stage, lost_reason, lost_at, owner_id) VALUES (${id}::uuid, ${T}::uuid, ${name}, 'not_qualified', '__deleted__', now(), ${OWNER}::uuid)`);
      await t.execute(sql`INSERT INTO audit_log (tenant_id, actor_user_id, action, entity_type, entity_id, before, after) VALUES
        (${T}::uuid, ${OWNER}::uuid, 'lead.delete', 'lead', ${L1}::uuid, '{"stage":"contacted"}'::jsonb, NULL),
        (${T}::uuid, ${OWNER}::uuid, 'lead.bulk_delete', 'lead', ${T}::uuid, ${JSON.stringify({ stages: { [L2]: "new" } })}::jsonb, ${JSON.stringify({ ids: [L2] })}::jsonb),
        (${T}::uuid, ${OWNER}::uuid, 'lead.merge', 'lead', ${L3}::uuid, NULL, NULL)`);
    });
  }, 60_000);
  afterAll(async () => {
    await tx(async (t) => {
      await t.execute(sql`SELECT set_config('app.is_platform_admin', 'true', true)`);
      for (const n of ["deleted_records", "insurance_claims", "insurance_rfqs", "client_opportunities", "insurance_policies", "leads", "investors"]) await t.execute(sql`DELETE FROM ${sql.raw(n)} WHERE tenant_id = ${T}::uuid`);
    }).catch(() => {});
  });

  it("a policy comes back as it was, with its endorsement and the policy that renewed it", async () => {
    const [was] = await q(sql`SELECT to_jsonb(p) AS p FROM insurance_policies p WHERE id = ${P}::uuid`);
    expect(await tx((t) => bin.deletePolicies(t, me, [P, CLAIMED, crypto.randomUUID()]))).toEqual({ deleted: 1, claimed: 1, skipped: 1 });
    expect(await q(sql`SELECT 1 FROM insurance_policies WHERE id = ${P}::uuid`)).toEqual([]);
    expect((await q(sql`SELECT renewed_from_id FROM insurance_policies WHERE id = ${NEXT}::uuid`))[0].renewed_from_id).toBeNull();
    const id = await binId(P);
    expect(await tx((t) => bin.restoreFromBin(t, me, id))).toEqual({ kind: "policy", id: P });
    expect((await q(sql`SELECT to_jsonb(p) AS p FROM insurance_policies p WHERE id = ${P}::uuid`))[0]).toEqual(was);
    expect(await q(sql`SELECT policy_id FROM insurance_policy_endorsements WHERE tenant_id = ${T}::uuid`)).toEqual([{ policy_id: P }]);
    expect((await q(sql`SELECT renewed_from_id FROM insurance_policies WHERE id = ${NEXT}::uuid`))[0].renewed_from_id).toBe(P);
    await expect(tx((t) => bin.restoreFromBin(t, me, id))).rejects.toThrow("Not found");
  });

  it("an RFQ comes back with its quotes, unless another took its place", async () => {
    const svc = await import("@/lib/insurance/rfq/service");
    const opp = await tx(async (t) => (await t.query.clientOpportunities.findFirst({ where: (o, { eq }) => eq(o.id, OPP) }))!);
    await tx((t) => svc.deleteRfq(t, me, opp));
    const id = await binId(RFQ), OTHER = crypto.randomUUID();
    await q(sql`INSERT INTO insurance_rfqs (id, tenant_id, opportunity_id, rfq_no, policy_type) VALUES (${OTHER}::uuid, ${T}::uuid, ${OPP}::uuid, 'RFQ-2', 'health')`);
    expect(restoreError(await tx((t) => bin.restoreFromBin(t, me, id)).catch((e) => e))).toMatch(/already another record/);
    await q(sql`DELETE FROM insurance_rfqs WHERE id = ${OTHER}::uuid`);
    await tx((t) => bin.restoreFromBin(t, me, id));
    expect(await q(sql`SELECT r.covers, (SELECT count(*)::int FROM insurance_rfq_quotes x WHERE x.rfq_id = r.id) AS quotes FROM insurance_rfqs r WHERE id = ${RFQ}::uuid`)).toEqual([{ covers: ["OPD", "Maternity"], quotes: 2 }]);
  });

  it("a deleted claim keeps its files until it leaves Trash for good", async () => {
    const { deleteClaims } = await import("@/lib/insurance/claim-process/bulk");
    const docs = [{ name: "Bill.pdf", fileId: "f1" }, { name: "Link", url: "https://x.test/a" }], key = `tenants/${T}/insurance-claims/${CLAIM}/f1`;
    await q(sql`UPDATE insurance_claims SET documents = ${JSON.stringify(docs)}::jsonb WHERE id = ${CLAIM}::uuid`);
    expect(await tx((t) => deleteClaims(t, me, [CLAIM], true))).toEqual({ deleted: 1, files: [] });
    const id = await binId(CLAIM);
    const [row] = await q(sql`SELECT kind, record_id AS "recordId", data FROM deleted_records WHERE id = ${id}::uuid`);
    expect(bin.binFiles(T, row as Parameters<typeof bin.binFiles>[1])).toEqual([key]);
    expect(bin.binFiles(T, { kind: "policy", recordId: P, data: { rows: [["insurance_policies", [{ documents: docs }]]] } })).toEqual([`tenants/${T}/insurance-policies/${P}/f1`]);
    await tx((t) => bin.restoreFromBin(t, me, id));
    expect((await q(sql`SELECT documents FROM insurance_claims WHERE id = ${CLAIM}::uuid`))[0].documents).toEqual(docs);
  });

  it("another firm cannot restore it, and entries go after 180 days", async () => {
    await tx((t) => bin.putInBin(t, me, "claim", CLAIM, "Asha Test"));
    const id = await binId(CLAIM);
    await expect(tx((t) => bin.restoreFromBin(t, { ...me, tenantId: crypto.randomUUID() }, id))).rejects.toThrow("Not found");
    await q(sql`UPDATE deleted_records SET created_at = now() - interval '181 days' WHERE id = ${id}::uuid`);
    await tx((t) => bin.putInBin(t, me, "claim", CLAIM, "Asha Test"));
    expect(await q(sql`SELECT count(*)::int AS n FROM deleted_records WHERE tenant_id = ${T}::uuid`)).toEqual([{ n: 1 }]);
  });

  it("a lead goes back to the stage it was deleted from; a merged one is not offered", async () => {
    expect((await tx((t) => restore.deletedLeads(t, me, 10))).map((l) => [l.name, l.deletedBy]).sort()).toEqual([["One", "Owner"], ["Two", null]]);
    for (const id of [L1, L2]) await tx((t) => restore.restoreLead(t, me, id));
    expect(await q(sql`SELECT name, stage, lost_reason FROM leads WHERE tenant_id = ${T}::uuid AND id <> ${L3}::uuid ORDER BY name`)).toEqual([{ name: "One", stage: "contacted", lost_reason: null }, { name: "Two", stage: "new", lost_reason: null }]);
    await expect(tx((t) => restore.restoreLead(t, me, L3))).rejects.toThrow("not in Trash");
  });
});
