/** WCA CRM's RFQs → Aina: how one is read (lib/imports/wca/rfq-map.ts), and the import on a database. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import type { SessionUser } from "@/lib/auth/session";
import { mapWcaRfq, wcaRfqFiles, withoutFiles } from "@/lib/imports/wca/rfq-map";

const put = vi.hoisted(() => ({ keys: [] as string[] }));
vi.mock("@/lib/storage/s3", async (load) => ({ ...(await load<object>()), putObject: async (key: string) => { put.keys.push(key); } }));

const PDF = "data:application/pdf;base64,JVBERi0=";
const insurer = (o: Record<string, unknown> = {}) => ({ insurer: "Bajaj Allianz Gen", email: "a@x.in b@x.in", status: "Quoted", premium: 9000, idv: 400000, ncb: "25", terms: {}, addons_incl: ["Zero Depreciation"], ...o });
const rfq = (o: Record<string, unknown> = {}) => ({
  id: 5, rfq_no: "RFQ-0005", client_name: "Asha Mehta", mobile: "9876500001", email: "asha@x.in", insurance_line: "GI", category: "Motor", product: "Motor", policy_nature: "Rollover", policy_type: "Package",
  sum_assured: 0, requested_idv: 450000, add_ons: JSON.stringify(["Zero Depreciation", "Own thing"]), details: JSON.stringify({ reg_no: "GJ06AB1", make: "Maruti", mfg_year: "2022", ncb_pct: "25", prev_doc: PDF, prev_name: "old", aadhar_doc: PDF, aadhar_name: "a.pdf", oddity: "Blue", other_docs: [{ name: "x.png", doc: "data:image/png;base64,AA==" }], total_members: 0 }),
  requirement: "", expected_premium: 0, insurers: JSON.stringify([insurer({ quote_doc: PDF, quote_name: "" }), insurer({ insurer: "Tata AIG", status: "Awaited", premium: "" })]), status: "Draft", priority: "High", due_date: "2026-12-01", quote_send_date: "2026-12-05",
  assigned_to: "PRIYA RAO", remarks: "Call after 5", created_at: "2026-12-01 11:20:00", quote_sent_at: null, payment_link: "", paid_at: null, not_approved_reason: "", policy_id: null, policy_status: null, policy_no: null, renewal_of: null, ...o,
});

describe("a WCA RFQ", () => {
  it("keeps every answer: in its field, or in the team's notes", () => {
    const r = mapWcaRfq(rfq());
    expect(r).toMatchObject({ rfqNo: "RFQ-0005", policyType: "motor", nature: "port", priority: "high", quoteDueOn: "2026-12-05", createdAt: "2026-12-01T11:20:00+05:30", state: "open", sharedAt: null, sumInsured: null, covers: ["Zero Depreciation", "Own thing"] });
    expect(r.details).toEqual({ cover_type: "Package (Comprehensive)", reg_no: "GJ06AB1", make: "Maruti", year: "2022", ncb: "25%", idv: "450000" });
    expect(r.internalNotes).toBe("Call after 5\nOddity: Blue");
    expect(r.quotes).toMatchObject([
      { insurer: "Bajaj Allianz General Insurance", email: "a@x.in, b@x.in", quoted: true, asked: true, premium: 9000, terms: { idv: "400000", ncb: "25" }, picked: false }, { insurer: "Tata AIG General Insurance", quoted: false, asked: false, premium: null },
    ]);
  });
  it("reads where it stood", () => {
    const chosen = [insurer({ selected: true }), insurer({ insurer: "Tata AIG", premium: 8000, client_approved: true, approved_by: "Asha" })];
    const at = (o: object) => { const r = mapWcaRfq(rfq({ insurers: chosen, ...o })); return [r.state, r.quotes.filter((q) => q.picked).map((q) => q.premium), r.lostReason]; };
    expect(at({ status: "Closed", policy_status: "In Progress", policy_id: 9 })).toEqual(["policy", [8000], null]);
    expect(at({ status: "Closed", policy_status: "Issued", policy_id: 9 })[0]).toBe("won");
    expect(at({ status: "Lost", not_approved_reason: "Premium" })).toEqual(["lost", [8000], "Premium"]);
    expect(at({ status: "Sent", insurers: [insurer({ status: "Awaited" })] })[0]).toBe("open");
    expect(mapWcaRfq(rfq({ status: "Sent", insurers: [insurer({ status: "Awaited" })] })).quotes[0].asked).toBe(true);
  });
  it("reads the other categories", () => {
    const wc = mapWcaRfq(rfq({ category: "Workmen Compensation", policy_type: "Both (Table A & B)", details: { business: "Textile", location: "Surat", wage_cats: [{ cat: "Skilled", count: 5, wages: 12000 }] } }));
    expect(wc).toMatchObject({ policyType: "workmen_comp", details: { cover_type: "Both (Table A & B)", trade: "Textile", address: "Surat" }, schedules: { wage_cats: [{ cat: "Skilled", count: "5", wages: "12000" }] } });
    expect(mapWcaRfq(rfq({ category: "Fire & Property", policy_type: "Laghu", details: { asset_schedule: [{ asset: "Building", si: 700000 }] } })).sumInsured).toBe(700000);
    expect(mapWcaRfq(rfq({ category: "Other", policy_type: "EAR", product: "Dairy plant", details: {} })).details).toEqual({ line: "Engineering", eng_type: "Erection All Risks (EAR)", requirement: "Dairy plant" });
    expect(mapWcaRfq(rfq({ category: "Retail Health", policy_type: "elevat", details: { rh_type: "Family Floater", si_per_family: 1000000 } }))).toMatchObject({ policyType: "health", sumInsured: 1000000, details: { plan_type: "Family Floater" }, internalNotes: expect.stringContaining("Policy type: elevat") });
  });
  it("keeps two branches of one insurer apart", () => {
    const names = mapWcaRfq(rfq({ insurers: [insurer(), insurer({ insurer: "Bajaj Allianz" }), insurer({ insurer: "Bajaj Allianz" })] })).quotes.map((q) => q.insurer.toLowerCase());
    expect(new Set(names).size).toBe(3);
  });
  it("brings the papers, never the Aadhaar", () => {
    const files = wcaRfqFiles(rfq());
    expect(files.map((f) => ["slot" in f ? f.slot : f.insurer, f.name])).toEqual([["prev", "old.pdf"], ["other", "x.png"], ["Bajaj Allianz General Insurance", "Quotation Bajaj Allianz General Insurance.pdf"]]);
    expect(JSON.stringify(withoutFiles(rfq()))).not.toContain("base64");
  });
});

const TEST_DB = process.env.TEST_DATABASE_URL;
describe.skipIf(!TEST_DB)("the import on a database", () => {
  const T = crypto.randomUUID(), OWNER = crypto.randomUUID(), PRIYA = crypto.randomUUID(), ASHA = crypto.randomUUID(), GONE = crypto.randomUUID(), OLD = crypto.randomUUID();
  const actor = { tenantId: T, userId: OWNER, branchId: null, roles: ["owner"] };
  const session = { ...actor, email: "a@x.test", name: "Owner" } as unknown as SessionUser;
  let db: typeof import("@/db/client"), run: typeof import("@/lib/imports/wca/rfq-run");
  const all = async (q: ReturnType<typeof sql>) => (await db.withTenant(T, (tx) => tx.execute(q))).rows as Array<Record<string, any>>;
  const rows = [
    rfq({ details: JSON.stringify({ reg_no: "GJ06AB1", renewal_policy_id: 77 }), policy_nature: "Renewal" }),
    rfq({ id: 6, rfq_no: "RFQ-0006", client_name: "Ravi Trashed", mobile: "9876500002", email: "", assigned_to: "NOBODY KNOWN" }),
    rfq({ id: 7, rfq_no: "RFQ-0007", client_name: "New Person", mobile: "9876500003", email: "", status: "Closed", policy_status: "In Progress", policy_id: 90, insurers: [insurer({ client_approved: true })] }),
    rfq({ id: 8, rfq_no: "RFQ-0008", client_name: "New Person", mobile: "9876500003", email: "", status: "Lost", not_approved_reason: "Premium" }),
    rfq({ id: 9, rfq_no: "RFQ-0009", status: "Closed", policy_status: "Issued", insurers: [insurer({ client_approved: true })] }),
  ];

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB; process.env.APP_DATABASE_URL = TEST_DB;
    db = await import("@/db/client"); run = await import("@/lib/imports/wca/rfq-run");
    await db.withTenant(T, async (tx) => {
      await tx.execute(sql`SELECT set_config('app.is_platform_admin', 'true', true)`);
      await tx.execute(sql`INSERT INTO tenants (id, display_name, legal_name) VALUES (${T}::uuid, 'WCA RFQ test', 'WCA RFQ test')`);
      for (const [id, name, role] of [[OWNER, "Owner", "owner"], [PRIYA, "Priya Rao (Surat)", "rm"]]) await tx.execute(sql`INSERT INTO users (id, tenant_id, email, name, roles, status) VALUES (${id}::uuid, ${T}::uuid, ${`${id}@x.test`}, ${name}, ARRAY[${role}]::text[], 'active')`);
      await tx.execute(sql`INSERT INTO investors (id, tenant_id, name, phone, rm_id) VALUES (${ASHA}::uuid, ${T}::uuid, 'Asha Mehta', '9876500001', ${OWNER}::uuid)`);
      await tx.execute(sql`INSERT INTO investors (id, tenant_id, name, phone, rm_id, deleted_at) VALUES (${GONE}::uuid, ${T}::uuid, 'Ravi Trashed', '9876500002', ${OWNER}::uuid, now())`);
    });
  }, 60_000);
  afterAll(async () => {
    await db.withTenant(T, async (tx) => {
      await tx.execute(sql`SELECT set_config('app.is_platform_admin', 'true', true)`);
      for (const t of ["waiting_owners", "insurance_rfqs", "blueprint_stage_history", "blueprint_instances", "client_opportunities", "insurance_policies", "compliance_documents", "investors"]) await tx.execute(sql`DELETE FROM ${sql.raw(t)} WHERE tenant_id = ${T}::uuid`);
    });
  });

  it("previews without saving", async () => {
    const r = await run.importWcaRfqs(actor, rows, { dryRun: true, createClients: true });
    expect(r).toMatchObject({ total: 5, created: 5, already: 0, left: [], clients: { matched: 1, restored: ["Ravi Trashed"], created: ["New Person"] } });
    expect(Object.fromEntries(r.byColumn.map((x) => [x.label, x.count]))).toEqual({ "Quotes received": 2, "Awaiting policy": 1, Won: 1, Lost: 1 });
    expect(r.owners.find((o) => o.name === "NOBODY KNOWN")!.user).toBeNull();
    expect(await all(sql`SELECT 1 FROM insurance_rfqs WHERE tenant_id = ${T}::uuid`)).toEqual([]);
    expect((await run.importWcaRfqs(actor, rows, { dryRun: true, createClients: false })).left.map((x) => x.why)).toEqual(["Client not in Aina", "Client not in Aina"]);
  });

  it("brings each in once, where it stood, and starts nothing", async () => {
    expect(await run.importWcaRfqs(actor, rows, { dryRun: false, createClients: true })).toMatchObject({ created: 5 });
    const got = await all(sql`
      SELECT r.rfq_no, i.name, o.status, u.name AS owner, bi.current_stage_key AS stage, r.alerts, o.lost_reason, r.renewal_of, (r.created_at AT TIME ZONE 'Asia/Kolkata')::text AS created
        FROM insurance_rfqs r JOIN client_opportunities o ON o.id = r.opportunity_id JOIN investors i ON i.id = o.investor_id JOIN users u ON u.id = o.owner_id
        JOIN blueprint_instances bi ON bi.subject_id = o.id WHERE r.tenant_id = ${T}::uuid ORDER BY r.rfq_no`);
    expect(got.map((g) => [g.rfq_no, g.name, g.owner, g.status, g.stage])).toEqual([
      ["RFQ-0005", "Asha Mehta", "Priya Rao (Surat)", "open", "gi_quotation"], ["RFQ-0006", "Ravi Trashed", "Owner", "open", "gi_quotation"], ["RFQ-0007", "New Person", "Priya Rao (Surat)", "open", "gi_insurer"],
      ["RFQ-0008", "New Person", "Priya Rao (Surat)", "lost", "lost"], ["RFQ-0009", "Asha Mehta", "Priya Rao (Surat)", "won", "won"],
    ]);
    expect(got[0]).toMatchObject({ alerts: { due: "2026-12-05" }, created: "2026-12-01 11:20:00" });
    expect(await all(sql`SELECT 1 FROM tasks WHERE tenant_id = ${T}::uuid UNION ALL SELECT 1 FROM notifications WHERE tenant_id = ${T}::uuid UNION ALL SELECT 1 FROM events_outbox WHERE tenant_id = ${T}::uuid`)).toEqual([]);
    expect((await all(sql`SELECT deleted_at FROM investors WHERE id = ${GONE}::uuid`))[0].deleted_at).toBeNull();
  });

  it("links the old policy when it comes in later, and adds nothing twice", async () => {
    await all(sql`INSERT INTO insurance_policies (id, tenant_id, investor_id, policy_number, insurer, plan_name, policy_type, next_premium_due_date, status, details)
      VALUES (${OLD}::uuid, ${T}::uuid, ${ASHA}::uuid, 'P1', 'Bajaj', 'Motor', 'motor', '2027-01-20', 'active', '{"wcaId": "77"}'::jsonb) RETURNING 1`);
    const again = () => run.importWcaRfqs(actor, rows, { dryRun: false, createClients: true });
    expect(await again()).toMatchObject({ created: 0, already: 5, linked: 1, clients: { created: [], restored: [] } });
    expect(await again()).toMatchObject({ created: 0, linked: 0 });
    expect(await all(sql`SELECT renewal_of, renewal_due_on::text AS due FROM insurance_rfqs WHERE tenant_id = ${T}::uuid AND rfq_no = 'RFQ-0005'`)).toEqual([{ renewal_of: OLD, due: "2027-01-20" }]);
  });

  it("gives an RFQ to its owner once they have a login, unless someone moved it", async () => {
    const { giveWaitingWork } = await import("@/lib/imports/waiting-owners");
    const give = () => db.withTenant(T, (tx) => giveWaitingWork(tx, T));
    const ownerOf = async (no: string) => (await all(sql`SELECT o.owner_id FROM insurance_rfqs r JOIN client_opportunities o ON o.id = r.opportunity_id WHERE r.tenant_id = ${T}::uuid AND r.rfq_no = ${no}`))[0].owner_id;
    const waiting = () => all(sql`SELECT w.owner_name, w.given_to, w.settled_at IS NOT NULL AS settled FROM waiting_owners w WHERE w.tenant_id = ${T}::uuid AND w.record_type = 'opportunity' ORDER BY w.owner_name`);
    const user = (name: string) => { const id = crypto.randomUUID(); return all(sql`INSERT INTO users (id, tenant_id, email, name, roles, status) VALUES (${id}::uuid, ${T}::uuid, ${`${id}@x.test`}, ${name}, ARRAY['insurance_team']::text[], 'active') RETURNING id`).then(() => id); };
    expect((await waiting()).filter((w) => !w.settled)).toMatchObject([{ owner_name: "NOBODY KNOWN" }]);
    expect(await give()).toBe(0);

    // The ones brought in before owners were written down get theirs on the next run of the file.
    await all(sql`DELETE FROM waiting_owners WHERE tenant_id = ${T}::uuid RETURNING 1`);
    await run.importWcaRfqs(actor, rows, { dryRun: true, createClients: true });
    expect(await waiting()).toEqual([]);
    expect((await run.importWcaRfqs(actor, rows, { dryRun: false, createClients: true })).owners).toEqual([{ name: "NOBODY KNOWN", user: null, count: 1 }]);
    expect(await waiting()).toEqual([{ owner_name: "NOBODY KNOWN", given_to: null, settled: false }]);

    // Two logins of one name: nobody is guessed.
    const one = await user("Nobody Known (Surat)"), two = await user("Nobody  known");
    expect([await give(), await ownerOf("RFQ-0006")]).toEqual([0, OWNER]);
    await all(sql`UPDATE users SET status = 'offboarded' WHERE id = ${two}::uuid RETURNING 1`);
    expect([await give(), await ownerOf("RFQ-0006"), await give()]).toEqual([1, one, 0]);
    expect(await waiting()).toEqual([{ owner_name: "NOBODY KNOWN", given_to: one, settled: true }]);

    // Moved by hand while it waited: it stays there, and is not asked about again.
    await all(sql`UPDATE waiting_owners SET settled_at = NULL, given_to = NULL WHERE tenant_id = ${T}::uuid RETURNING 1`);
    await all(sql`UPDATE client_opportunities SET owner_id = ${PRIYA}::uuid WHERE tenant_id = ${T}::uuid AND owner_id = ${one}::uuid RETURNING 1`);
    expect([await give(), await ownerOf("RFQ-0006")]).toEqual([0, PRIYA]);
    expect((await waiting())[0]).toMatchObject({ settled: true, given_to: null });
  });

  it("adds a paper and an insurer's PDF once, on a closed request too", async () => {
    const file = { name: "old policy.pdf", bytes: Buffer.from("%PDF-") }, send = (to: Parameters<typeof run.importWcaRfqFile>[1]) => run.importWcaRfqFile(session, to, file);
    expect([await send({ wcaId: "9", slot: "prev" }), await send({ wcaId: "9", slot: "prev" })]).toEqual([{ added: true }, { added: false }]);
    expect([await send({ wcaId: "5", insurer: "Bajaj Allianz General Insurance" }), await send({ wcaId: "5", insurer: "Bajaj Allianz General Insurance" })]).toEqual([{ added: true }, { added: false }]);
    await expect(send({ wcaId: "404", slot: "prev" })).rejects.toMatchObject({ status: 404 });
    expect(put.keys).toHaveLength(2);
    expect(await all(sql`SELECT 1 FROM compliance_documents WHERE tenant_id = ${T}::uuid`)).toHaveLength(2);
  });
});
