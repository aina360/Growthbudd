/** WCA CRM → Aina: how a policy, a claim and a client are read (lib/imports/wca/map.ts), and the import itself on a database. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lineChips, lineOfType, parseLine } from "@/lib/insurance/line-filter";
import { findOwnRecord, findWcaClients, mapWcaClaim, mapWcaPolicy, matchWcaClients, renewedIds, wcaInsurer, wcaPolicyType, type AinaClient, type WcaExport } from "@/lib/imports/wca/map";

const TODAY = "2026-12-30";
const policy = (o: Record<string, unknown> = {}) => ({
  id: 1, client_id: 10, insured_name: "Asha Mehta", policy_number: "P/1", policy_status: "Completed", renewal_status: "Pending", insurance_line: "GI", insurance_type: "Health",
  company_name: "Nive Bupa Insurance Co ltd", product_name: "ReAssure", period_from: "2026-06-01", period_to: "2027-05-31", policy_mode: "Yearly", final_premium: 11800, net_premium: 10000, gst_amount: 1800, sum_assured: 1000000, ...o,
});
const status = (o: Record<string, unknown>, renewed: string[] = []) => mapWcaPolicy(policy(o), TODAY, new Set(renewed)).status;

describe("a WCA policy", () => {
  it("keeps the year's premium, not one instalment", () => {
    expect(mapWcaPolicy(policy(), TODAY).annualPremium).toBe(11800);
    expect(mapWcaPolicy(policy({ policy_mode: "Monthly", final_premium: 1000 }), TODAY)).toMatchObject({ annualPremium: 12000, frequency: "monthly" });
    expect(mapWcaPolicy(policy({ policy_mode: "Single", final_premium: 2092 }), TODAY).annualPremium).toBe(2092);
  });

  it("is lapsed only when it ended, past the grace days, and nothing renewed it", () => {
    const over = { period_from: "2025-06-01", period_to: "2026-05-31" };
    expect(status({})).toBe("active");
    expect(status({ period_from: "2025-12-20", period_to: "2026-12-19" })).toBe("active");
    expect(status(over)).toBe("lapsed");
    expect(status({ ...over, renewal_status: "Renewed" })).toBe("matured");
    expect(status(over, ["1"])).toBe("matured");
    expect(status({ ...over, insurance_type: "Travel" })).toBe("matured");
    expect(status({ insurance_type: "Marine Cargo", policy_mode: "Single", period_from: "2024-11-27", period_to: "2024-11-27" })).toBe("matured");
    expect(status({ ...over, insurance_type: "Marine Cargo" })).toBe("lapsed");
    expect(status({ policy_status: "Cancelled" })).toBe("cancelled");
    expect(status({ renewal_status: "Lost" })).toBe("lapsed");
    expect(mapWcaPolicy(policy({ renewal_status: "Lost", lost_reason: "Price" }), TODAY).notRenewed).toBe("Price");
    expect(mapWcaPolicy(policy(over), TODAY).notRenewed).toBeNull();
  });

  it("does not leave a policy active for ever, or call it lost, when WCA has no end date", () => {
    const old = mapWcaPolicy(policy({ insurance_type: "Marine Cargo", period_from: "2024-06-10", period_to: "" }), TODAY);
    expect(old).toMatchObject({ status: "matured", due: null, end: "assumed" });
    expect(old.remarks).toContain("2025-06-09");
    expect(mapWcaPolicy(policy({ period_from: "2026-06-30", period_to: "" }), TODAY)).toMatchObject({ status: "active", due: "2027-06-29" });
    expect(mapWcaPolicy(policy({ period_from: "2026-10-01", period_to: "", policy_mode: "Quarterly" }), TODAY)).toMatchObject({ status: "active", due: "2026-12-31" });
    expect(mapWcaPolicy(policy({ period_from: "", period_to: "" }), TODAY)).toMatchObject({ status: "active", due: null, end: "none", remarks: null });
  });

  it("reads an end before the start as a full year, not as a lost policy", () => {
    const typo = mapWcaPolicy(policy({ period_from: "2026-06-05", period_to: "2026-06-04" }), TODAY);
    expect(typo).toMatchObject({ status: "active", due: "2027-06-04", end: "assumed" });
    expect(typo.remarks).toContain("End date in WCA is 2026-06-04, before the start");
    expect(mapWcaPolicy(policy({ period_from: "2026-06-05", period_to: "2026-06-04", policy_mode: "Monthly" }), TODAY).due).toBe("2027-06-04");
    expect(status({ period_from: "2024-07-30", period_to: "2024-07-29" })).toBe("matured");
    const next = [policy({ id: 1, period_from: "2024-07-30", period_to: "2024-07-29" }), policy({ id: 2, period_from: "2025-07-30", period_to: "2026-07-29" })];
    expect([...renewedIds(next)]).toEqual(["1"]);
  });

  it("names the type and the company one way", () => {
    expect(["Super Top Up", "Householder", "SISO", "Group Health", "Liability"].map((t) => wcaPolicyType(t, "GI"))).toEqual(["health", "home", "ulip", "group_health", "general_other"]);
    expect(wcaPolicyType("Endowment", "LI")).toBe("life_other");
    expect(["Baja Allainz General insurance co ltd", "BAJAJ ALLIANCE LIFE INSURANCE", "ICICI PRUDENT LIFE INSURANCE", "Tata Aia life insurance co ltd", "Some New Insurer"].map(wcaInsurer))
      .toEqual(["Bajaj Allianz General Insurance", "Bajaj Allianz Life Insurance", "ICICI Prudential Life Insurance", "Tata AIA Life Insurance", "Some New Insurer"]);
  });

  it("does not take one car's renewal for another's", () => {
    const car = (id: number, reg_no: string, period_from: string, period_to: string) => policy({ id, insurance_type: "Motor", reg_no, period_from, period_to });
    const ids = renewedIds([car(1, "GJ 06 AB 1111", "2024-06-01", "2025-05-31"), car(2, "GJ06AB1111", "2025-06-01", "2026-05-31"), car(3, "GJ06CD2222", "2024-06-01", "2025-05-31")]);
    expect([...ids]).toEqual(["1"]);
  });
});

describe("Personal and Commercial Lines", () => {
  // server/departments.js of the WCA CRM: these are Personal Lines, every other product is Commercial.
  const PERSONAL = ["Health", "Term", "Personal Accident", "Travel", "Super Top Up", "SISO", "Critical Illness", "ULIP"];
  const COMMERCIAL = ["Motor", "Workmen Compensation", "Fire & Property", "Marine Cargo", "Group Health", "Group Personal Accident", "Liability", "Householder", "Engineering", "Money Insurance", "CPM", "Office Premises", "Boiler Insurance"];

  it("are the ones WCA has, product by product", () => {
    const lineOf = (product: string) => lineOfType(wcaPolicyType(product));
    expect(PERSONAL.filter((p) => lineOf(p) !== "personal")).toEqual([]);
    expect(COMMERCIAL.filter((p) => lineOf(p) !== "commercial")).toEqual([]);
  });

  it("are counted, and a record with no line is in neither", () => {
    expect(lineChips([{ line: "personal", c: 3 }, { line: "commercial", c: 2 }, { line: null, c: 1 }]).map((c) => [c.value, c.count])).toEqual([["", 6], ["personal", 3], ["commercial", 2]]);
    expect([parseLine("commercial"), parseLine("x"), parseLine(undefined)]).toEqual(["commercial", null, null]);
  });
});

describe("a WCA claim", () => {
  const claim = (o: Record<string, unknown>) => mapWcaClaim({ id: 1, claim_amount: 1000, ...o });
  it("says how it ended, and says so when WCA did not", () => {
    expect(claim({ status: "Closed", settlement_amount: 1000 }).status).toBe("settled_fully");
    expect(claim({ status: "Settled", settlement_amount: 900 }).status).toBe("settled_partially");
    expect(claim({ status: "Closed", remarks: "Claim repudiated by insurer" })).toMatchObject({ status: "rejected", unclear: false });
    expect(claim({ status: "Closed" })).toMatchObject({ status: "withdrawn", unclear: true });
    expect(claim({ status: "Surveyor Appointed" }).status).toBe("under_process");
    expect(claim({ status: "Intimated", claim_mode: "Pre-Post" })).toMatchObject({ status: "claim_intimated", claimMode: "reimbursement" });
  });
});

describe("matching a client", () => {
  const a = (id: string, name: string, o: Partial<AinaClient> = {}): AinaClient => ({ id, name, pan: null, phone: null, email: null, dob: null, rm_id: null, branch_id: null, ...o });
  const w = (o: Record<string, unknown>) => ({ id: 1, client_name: "Ramesh Shah", ...o });
  const one = (wca: Record<string, unknown>, aina: AinaClient[]) => matchWcaClients([w(wca)], aina).get("1")!;

  it("goes by PAN first, whatever the name", () => {
    expect(one({ pan_no: "abcpe 1234 f" }, [a("x", "R. K. Shah", { pan: "ABCPE1234F" }), a("y", "Ramesh Shah")])).toMatchObject({ client: { id: "x" }, how: "PAN" });
  });
  it("never joins two people with one name and different PANs", () => {
    expect(one({ pan_no: "ABCPE1234F", mobile: "9825011111" }, [a("x", "Ramesh Shah", { pan: "ZZZPZ9999Z", phone: "9825011111" })])).toEqual({ why: "a client with this name has a different PAN" });
  });
  it("needs a second fact when the name is not enough, and never goes by a shared mobile alone", () => {
    const two = [a("x", "MR. RAMESH SHAH", { phone: "+91 98250 11111" }), a("y", "Ramesh Shah", { dob: "1980-01-02" })];
    expect(one({ mobile: "9825011111" }, two)).toMatchObject({ client: { id: "x" }, how: "name + mobile" });
    expect(one({ dob: "1980-01-02" }, two)).toMatchObject({ client: { id: "y" }, how: "name + date of birth" });
    expect(one({}, two)).toEqual({ why: "several clients have this name" });
    expect(one({ client_name: "Sita Shah", mobile: "9825011111" }, two)).toEqual({ why: "not in Aina" });
  });
});

describe("the Zoho record a client came from", () => {
  const who = (id: string, o: Partial<AinaClient> = {}): AinaClient => ({ id, name: "Ravi Shah", pan: null, phone: null, email: null, dob: null, rm_id: null, branch_id: null, ...o });
  const find = (w: Record<string, unknown>, live: AinaClient[], trash: AinaClient[] = []) => findWcaClients([{ id: 1, client_name: "Ravi Shah", zoho_id: "900", ...w }], live, trash).get("1");

  it("says who it is, whatever the names", () => {
    expect(find({}, [who("a"), who("b", { zoho: "900" })])).toMatchObject({ client: { id: "b" }, how: "Zoho record", trashed: false });
    expect(find({ client_name: "R. Shah (HUF)" }, [who("a"), who("b", { zoho: "900" })])).toMatchObject({ client: { id: "b" } });
  });
  it("gives way to a different PAN, and to nobody when two carry it", () => {
    expect(find({ pan_no: "ABCPS1234F" }, [who("a", { pan: "ABCPS1234F" }), who("b", { pan: "ZZZPS1234F", zoho: "900" })])).toMatchObject({ client: { id: "a" }, how: "PAN" });
    expect(find({}, [who("a", { zoho: "900" }), who("b", { zoho: "900" })])).toEqual({ why: "several clients have this name" });
  });
  it("finds the one in the Trash only when no live client is surely them", () => {
    expect(find({}, [who("a")], [who("t", { zoho: "900" })])).toMatchObject({ client: { id: "t" }, trashed: true });
    expect(find({ mobile: "9825011111" }, [who("a", { phone: "9825011111" })], [who("t", { zoho: "900" })])).toMatchObject({ client: { id: "a" }, trashed: false });
  });
});

describe("a name written another way", () => {
  const who = (id: string, name: string, o: Partial<AinaClient> = {}): AinaClient => ({ id, name, pan: null, phone: null, email: null, dob: null, rm_id: null, branch_id: null, ...o });
  const one = (w: Record<string, unknown>, aina: AinaClient[]) => matchWcaClients([{ id: 1, ...w }], aina).get("1");

  it("is read past a broken space and past Private Limited", () => {
    expect(one({ client_name: "NORTH\u00c2\u00a0GATE\u00c2\u00a0FOODS" }, [who("a", "North Gate Foods")])).toMatchObject({ client: { id: "a" } });
    expect(one({ client_name: "RIVER WORKS PRIVATE LIMITED", mobile: "9825011111" }, [who("a", "River Works Pvt. Ltd.", { phone: "9825011111", pan: "ABCCR1234F" })])).toMatchObject({ client: { id: "a" }, how: "name + mobile" });
  });

  it("picks the person, not their firm, when both carry the PAN", () => {
    const pan = "ABCPP1234F", pair = [who("p", "Meera Rao", { pan }), who("f", "Blue Hill Traders", { pan })];
    expect(one({ client_name: "MEERA MEENA RAO", pan_no: pan }, pair)).toMatchObject({ client: { id: "p" }, how: "PAN" });
    expect(one({ client_name: "Mohun Rao", pan_no: pan }, [who("a", "Mohan Rao", { pan }), who("b", "Mohan K Rao", { pan })])).toEqual({ why: "several clients carry this PAN" });
    const twins = [who("a", "Test Person", { pan, dob: "1990-01-01" }), who("b", "TEST PERSON", { pan, dob: "1991-02-02" })];
    expect(one({ client_name: "Test Person", pan_no: pan, dob: "1990-01-01" }, twins)).toMatchObject({ client: { id: "a" } });
    expect(one({ client_name: "Test Person", pan_no: pan }, twins)).toEqual({ why: "several clients carry this PAN" });
  });
});

describe("a client in the Trash", () => {
  const who = (id: string, o: Partial<AinaClient> = {}): AinaClient => ({ id, name: "Ravi Shah", pan: null, phone: null, email: null, dob: null, rm_id: null, branch_id: null, ...o });
  const find = (w: Record<string, unknown>, live: AinaClient[], trash: AinaClient[]) => findWcaClients([{ id: 1, client_name: "Ravi Shah", ...w }], live, trash).get("1");

  it("is found when no live client is them, and never instead of one", () => {
    expect(find({ pan_no: "ABCPS1234F" }, [], [who("t", { pan: "ABCPS1234F" })])).toMatchObject({ client: { id: "t" }, trashed: true, how: "PAN" });
    expect(find({}, [], [who("t")])).toMatchObject({ client: { id: "t" }, trashed: true });
    expect(find({ pan_no: "ABCPS1234F" }, [who("a", { pan: "ABCPS1234F" })], [who("t", { pan: "ABCPS1234F" })])).toMatchObject({ client: { id: "a" }, trashed: false });
    expect(find({ mobile: "9825011111" }, [who("a", { phone: "9825011111" })], [who("t")])).toMatchObject({ client: { id: "a" }, trashed: false });
  });

  it("is taken over a live namesake only on the PAN or another fact that agrees", () => {
    expect(find({ pan_no: "ABCPS1234F" }, [who("a")], [who("t", { pan: "ABCPS1234F" })])).toMatchObject({ client: { id: "t" }, trashed: true });
    expect(find({ pan_no: "ABCPS1234F" }, [who("a", { pan: "ZZZPS1234F" })], [who("t")])).toEqual({ why: "a client with this name has a different PAN" });
    expect(find({ dob: "1980-01-02" }, [who("a"), who("b")], [who("t", { dob: "1980-01-02" })])).toMatchObject({ client: { id: "t" }, trashed: true });
  });

  it("is the firm when only its owner and family are live on the one PAN", () => {
    const owner = who("o", { name: "Arun Sample", pan: "ABCPS1234F" }), son = who("s", { name: "Kiran Sample", pan: "ABCPS1234F" });
    expect(find({ client_name: "A S Tooling", pan_no: "ABCPS1234F" }, [owner, son], [who("t", { name: "A S TOOLING", pan: "ABCPS1234F" })])).toMatchObject({ client: { id: "t" }, trashed: true });
    expect(find({ client_name: "A S Tooling", pan_no: "ABCPS1234F" }, [owner, son], [who("t", { name: "Somebody Else", pan: "ABCPS1234F" })])).toEqual({ why: "several clients carry this PAN" });
  });

  it("is left for a person when two fit", () => {
    expect(find({}, [], [who("t"), who("u")])).toEqual({ why: "several clients in the Trash fit" });
  });
});

describe("a client marked as standing by themselves", () => {
  const c = (o: Partial<AinaClient>): AinaClient => ({ id: "x", name: "Ravi Patel", pan: "ABCPR1234F", phone: null, email: null, dob: null, rm_id: null, branch_id: null, ...o });
  const firm = { id: 1, client_name: "Ravi Engineers", pan_no: "ABCPR1234F", zoho_id: "900", mobile: "9825012345" };
  it("is never the other one on the PAN", () => {
    expect(findWcaClients([firm], [c({})], []).get("1")).toMatchObject({ client: { id: "x" }, how: "PAN" });
    expect(findOwnRecord(firm, [c({ phone: "9825012345" })], [])).toEqual({ why: "not in Aina" });
  });
  it("is found again by the Zoho record, or by their own name", () => {
    expect(findOwnRecord(firm, [c({}), c({ id: "z", name: "Ravi Engg", zoho: "900" })], [])).toMatchObject({ client: { id: "z" }, how: "Zoho record", trashed: false });
    expect(findOwnRecord(firm, [c({})], [c({ id: "t", name: "RAVI ENGINEERS" })])).toMatchObject({ client: { id: "t" }, how: "PAN", trashed: true });
    expect(findOwnRecord({ ...firm, pan_no: "", zoho_id: "" }, [c({ id: "m", name: "Ravi Engineers", pan: null, phone: "+91 98250 12345" })], [])).toMatchObject({ client: { id: "m" }, how: "name + mobile" });
  });
  it("is left for a person when two fit", () => {
    expect(findOwnRecord(firm, [c({ id: "a", name: "Ravi Engineers" }), c({ id: "b", name: "Ravi Engineers" })], [])).toEqual({ why: "several clients fit" });
  });
});

const TEST_DB = process.env.TEST_DATABASE_URL;
describe.skipIf(!TEST_DB)("the import on a database", () => {
  const T = crypto.randomUUID(), U = crypto.randomUUID(), asha = crypto.randomUUID();
  const actor = { tenantId: T, userId: U, branchId: null, roles: ["owner"] };
  const data: WcaExport = {
    source: "wca-crm", version: 1, exportedAt: "2026-12-30T00:00:00Z",
    clients: [{ id: 10, client_name: "Asha Mehta", pan_no: "ABCPE1234F" }, { id: 11, client_name: "New Works Pvt Ltd", pan_no: "ABCCE1234F", mobile: "9825022222", address: "12 Station Road", city: "Vadodara", pincode: "390001" }, { id: 12, client_name: "No Insurance" }],
    policies: [
      policy(),
      // One number and period, cancelled and issued again: two records, both kept.
      policy({ id: 2, policy_status: "Cancelled", final_premium: 9000 }),
      policy({ id: 3, client_id: 11, policy_number: "P/3", insurance_type: "Fire & Property", final_premium: 5000 }),
      policy({ id: 4, client_id: null, insured_name: "ASHA MEHTA", policy_number: "P/4", final_premium: 700 }),
      policy({ id: 5, client_id: null, insured_name: "", policy_number: "P/5", final_premium: 300 }),
    ],
    claims: [{ id: 1, client_id: 10, policy_id: 1, status: "Settled", claim_amount: 1000, settlement_amount: 900 }, { id: 2, client_name: "Somebody", status: "Pending", claim_amount: 50, department: "Commercial Lines" }],
    agencies: [{ id: 1, agency_name: "We Care", type: "General" }],
  };
  let mod: typeof import("@/lib/imports/wca/run"), db: typeof import("@/db/client"), sql: typeof import("drizzle-orm").sql;
  const rows = async (q: string) => (await db.withSystem((tx) => tx.execute(sql.raw(q)))).rows as Array<Record<string, any>>;
  const run = (dryRun: boolean, d = data) => mod.importWca(actor, d, { dryRun, createClients: true, now: new Date("2026-12-30T06:00:00Z") });

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    db = await import("@/db/client");
    ({ sql } = await import("drizzle-orm"));
    mod = await import("@/lib/imports/wca/run");
    await rows(`INSERT INTO tenants (id, legal_name, display_name) VALUES ('${T}', 'WCA test', 'WCA test')`);
    await rows(`INSERT INTO users (id, tenant_id, email, name) VALUES ('${U}', '${T}', 'wca@example.com', 'Owner')`);
    await rows(`INSERT INTO investors (id, tenant_id, rm_id, name, pan) VALUES ('${asha}', '${T}', '${U}', 'ASHA K MEHTA', 'ABCPE1234F'), (gen_random_uuid(), '${T}', '${U}', 'Asha Mehta', NULL)`);
  });
  afterAll(async () => {
    for (const t of ["waiting_owners", "audit_log", "insurance_claims", "insurance_policies", "insurance_agencies", "investors"]) await rows(`DELETE FROM ${t} WHERE tenant_id = '${T}'`).catch(() => {});
  });

  it("previews without saving, and every rupee is either in or left out", async () => {
    const r = await run(true);
    expect(r.policies).toMatchObject({ total: 5, created: 4, skipped: 1, premium: { wca: 26800, aina: 26500, skipped: 300 } });
    expect(r.clients).toMatchObject({ total: 3, matched: 1, created: 1, left: 1 });
    expect((await rows(`SELECT count(*)::int n FROM insurance_policies WHERE tenant_id = '${T}'`))[0].n).toBe(0);
  });

  it("imports, and a second run adds nothing", async () => {
    const first = await run(false);
    expect(first.claims).toMatchObject({ created: 2, noClient: 1, claimed: { wca: 1050, aina: 1050 } });
    const again = await run(false);
    expect(again.policies).toMatchObject({ created: 0, updated: 0, already: 4, skipped: 1 });
    const sum = (k: "policies" | "claims" | "premium" | "claimed", r = first) => r.lines.reduce((n, l) => n + l[k], 0);
    expect([sum("policies"), sum("premium"), sum("claims"), sum("claimed")]).toEqual([4, first.policies.premium.aina, 2, 1050]);
    expect(again.lines).toEqual(first.lines);
    // A claim with no policy keeps the line WCA had it under, on the lists too.
    const { claimLineSql } = await import("@/lib/insurance/line-filter");
    const claimants = async (line: "personal" | "commercial") => (await db.withSystem((tx) => tx.execute(sql`SELECT c.proposer_name AS n FROM insurance_claims c WHERE c.tenant_id = ${T}::uuid AND ${claimLineSql("c", T, line)}`))).rows.map((r) => r.n);
    expect([await claimants("personal"), await claimants("commercial")]).toEqual([["ASHA K MEHTA"], ["Somebody"]]);
    expect(again.claims).toMatchObject({ created: 0, updated: 0, already: 2 });
    expect(again.agencies).toMatchObject({ created: 0, already: 1 });
    expect(again.clients.created).toBe(0);
    const saved = await rows(`SELECT p.status, i.name FROM insurance_policies p JOIN investors i ON i.id = p.investor_id WHERE p.tenant_id = '${T}' ORDER BY p.details->>'wcaId'`);
    expect(saved.map((s) => `${s.name}: ${s.status}`)).toEqual(["ASHA K MEHTA: active", "ASHA K MEHTA: cancelled", "New Works Pvt Ltd: active", "Asha Mehta: active"]);
    const [made] = await rows(`SELECT address, investor_category FROM investors WHERE tenant_id = '${T}' AND name = 'New Works Pvt Ltd'`);
    expect(made).toEqual({ address: { line1: "12 Station Road", city: "Vadodara", pincode: "390001", country: "India" }, investor_category: "company" });
    const [c] = await rows(`SELECT c.claim_status, p.policy_number FROM insurance_claims c JOIN insurance_policies p ON p.id = c.policy_id WHERE c.tenant_id = '${T}'`);
    expect(c).toEqual({ claim_status: "settled_partially", policy_number: "P/1" });
  });

  it("brings a client back from the Trash with their insurance, once", async () => {
    const t = crypto.randomUUID(), idle = crypto.randomUUID();
    await rows(`INSERT INTO investors (id, tenant_id, rm_id, name, pan, deleted_at, deleted_by) VALUES ('${t}', '${T}', '${U}', 'Mina Joshi', 'ABCPJ1234F', now(), '${U}'), ('${idle}', '${T}', '${U}', 'Idle Person', 'ABCPI1234F', now(), '${U}')`);
    const d = { ...data, clients: [...data.clients, { id: 20, client_name: "MINA JOSHI", pan_no: "ABCPJ1234F" }, { id: 21, client_name: "Idle Person", pan_no: "ABCPI1234F" }], policies: [...data.policies, policy({ id: 20, client_id: 20, insured_name: "Mina Joshi", policy_number: "P/20" })] };
    const state = () => rows(`SELECT deleted_at IS NULL AS live FROM investors WHERE id IN ('${t}', '${idle}') ORDER BY name`);
    const preview = await run(true, d);
    expect(preview.clients).toMatchObject({ restored: 1, created: 0 });
    expect(preview.restored).toEqual([{ name: "Mina Joshi", how: "PAN", policies: 1, claims: 0 }]);
    expect(await state()).toEqual([{ live: false }, { live: false }]);
    expect((await run(false, d)).policies).toMatchObject({ created: 1 });
    expect(await state()).toEqual([{ live: false }, { live: true }]);
    expect((await rows(`SELECT count(*)::int n FROM audit_log WHERE tenant_id = '${T}' AND action = 'investor.restore' AND entity_id = '${t}'`))[0].n).toBe(1);
    // Moved to the Trash again by a person: a later run leaves them there.
    await rows(`UPDATE investors SET deleted_at = now() WHERE id = '${t}'`);
    const again = await run(false, d);
    expect(again.clients).toMatchObject({ restored: 0, created: 0 });
    expect(again.unmatched.find((u) => u.name === "MINA JOSHI")?.why).toBe("moved to the Trash after an import");
    expect(await state()).toEqual([{ live: false }, { live: false }]);
  });

  it("brings WCA's later change forward, but not over a person's edit here", async () => {
    await rows(`UPDATE insurance_policies SET remarks = 'Mine', updated_at = now() + interval '1 minute' WHERE tenant_id = '${T}' AND details->>'wcaId' = '1'`);
    const later = { ...data, policies: data.policies.map((p) => (p.id === 1 || p.id === 3 ? { ...p, policy_status: "Cancelled" } : p)) };
    expect((await run(false, later)).policies).toMatchObject({ created: 0, updated: 1, keptAsEdited: 1 });
    const saved = await rows(`SELECT details->>'wcaId' AS id, status, remarks FROM insurance_policies WHERE tenant_id = '${T}' AND details->>'wcaId' IN ('1','3') ORDER BY 1`);
    expect(saved).toEqual([{ id: "1", status: "active", remarks: "Mine" }, { id: "3", status: "cancelled", remarks: null }]);
  });

  it("gives a policy, a claim and a new client to their owner once they accept the invite", async () => {
    const his = { ...data, clients: [data.clients[0], { id: 50, client_name: "Kavya Iyer", mobile: "9825055555", owner: "RAVI SHAH" }],
      policies: [policy({ id: 50, client_id: 50, insured_name: "Kavya Iyer", policy_number: "P/50", assigned_to: "RAVI SHAH" }), policy({ id: 51, policy_number: "P/51", assigned_to: "RAVI SHAH" })],
      claims: [{ id: 50, client_id: 50, policy_id: 50, status: "Pending", claim_amount: 10, owner: "RAVI SHAH" }] };
    const r = await run(false, his);
    expect(r.owners).toEqual([{ name: "RAVI SHAH", policies: 2, user: null }]);
    const holders = async () => (await rows(`SELECT sold_by_user_id AS u FROM insurance_policies WHERE tenant_id = '${T}' AND policy_number IN ('P/50', 'P/51')
      UNION ALL SELECT rm_id FROM insurance_claims WHERE tenant_id = '${T}' AND details->>'wcaId' = '50' UNION ALL SELECT rm_id FROM investors WHERE tenant_id = '${T}' AND name = 'Kavya Iyer'`)).map((x) => x.u);
    expect(await holders()).toEqual([U, U, U, U]);

    // They call themselves something shorter here: the invite's name says who they are.
    const ravi = crypto.randomUUID();
    await rows(`INSERT INTO users (id, tenant_id, email, name, status) VALUES ('${ravi}', '${T}', 'ravi@example.com', 'Ravi', 'active')`);
    await rows(`INSERT INTO user_invites (tenant_id, email, name, roles_to_grant, invited_by_user_id, token_hash, expires_at, accepted_at, accepted_user_id) VALUES ('${T}', 'ravi@example.com', 'Ravi Shah', ARRAY['insurance_team'], '${U}', '${ravi}', now(), now(), '${ravi}')`);
    const { giveWaitingWorkAfterLogin } = await import("@/lib/imports/waiting-owners");
    await giveWaitingWorkAfterLogin(T);
    expect(await holders()).toEqual([ravi, ravi, ravi, ravi]);
    // The client who was here before stays with their RM, and the next run still reads these as never edited.
    expect((await rows(`SELECT rm_id FROM investors WHERE id = '${asha}'`))[0].rm_id).toBe(U);
    expect((await run(false, his)).policies).toMatchObject({ created: 0, keptAsEdited: 0, already: 2 });
    expect(await holders()).toEqual([ravi, ravi, ravi, ravi]);
  });

  it("moves a policy and its claim to the client the file names, and says so once", async () => {
    const joined = crypto.randomUUID(), rmA = crypto.randomUUID(), rmB = crypto.randomUUID(), own = crypto.randomUUID();
    await rows(`INSERT INTO users (id, tenant_id, email, name, status) VALUES ('${rmA}', '${T}', 'a@example.com', 'Rm One', 'active'), ('${rmB}', '${T}', 'b@example.com', 'Rm Two', 'active')`);
    await rows(`INSERT INTO investors (id, tenant_id, rm_id, name, email, custom_fields) VALUES
      ('${joined}', '${T}', '${rmA}', 'Joined Works', 'same@example.com', '{"cf_zoho_record_id":"700"}'), ('${own}', '${T}', '${rmB}', 'Leela Nair', 'same@example.com', '{"cf_zoho_record_id":"701"}')`);
    const d = (client: number): WcaExport => ({ ...data,
      clients: [{ id: 70, client_name: "Joined Works", zoho_id: "700" }, { id: 71, client_name: "Leela Nair", zoho_id: "701" }],
      policies: [policy({ id: 70, client_id: client, insured_name: "Leela Nair", policy_number: "P/70", assigned_to: "Nobody Yet" }), policy({ id: 71, client_id: client, insured_name: "Leela Nair", policy_number: "P/71", assigned_to: "Rm One" })],
      claims: [{ id: 70, client_id: client, policy_id: 70, status: "Pending", claim_amount: 10, owner: "Rm One" }] });
    await run(false, d(70));
    // A person has worked on one of them since: it still goes to the right client, with their words.
    await rows(`UPDATE insurance_policies SET remarks = 'Mine', updated_at = now() + interval '1 minute' WHERE tenant_id = '${T}' AND policy_number = 'P/71'`);
    const state = () => rows(`SELECT policy_number AS no, investor_id AS client, sold_by_user_id AS seller, remarks, updated_at > created_at AS edited FROM insurance_policies WHERE tenant_id = '${T}' AND policy_number IN ('P/70', 'P/71') ORDER BY 1`);
    const before = await state();
    expect(before.map((b) => [b.client, b.seller])).toEqual([[joined, rmA], [joined, rmA]]);

    const preview = await run(true, d(71));
    expect([preview.policies, preview.claims]).toMatchObject([{ created: 0, moved: 2, keptAsEdited: 1, skipped: 0 }, { created: 0, moved: 1 }]);
    expect(await state()).toEqual(before);

    await run(false, d(71));
    // P/70 waits for its owner, so it stands with the new client's RM; P/71 stays with its seller.
    expect(await state()).toEqual([{ ...before[0], client: own, seller: rmB }, { ...before[1], client: own }]);
    expect(await rows(`SELECT investor_id AS client, proposer_name AS name, rm_id AS rm FROM insurance_claims WHERE tenant_id = '${T}' AND details->>'wcaId' = '70'`)).toEqual([{ client: own, name: "Leela Nair", rm: rmA }]);
    expect((await rows(`SELECT held_by FROM waiting_owners w JOIN insurance_policies p ON p.id = w.record_id WHERE p.tenant_id = '${T}' AND p.policy_number = 'P/70'`))[0].held_by).toBe(rmB);
    expect((await rows(`SELECT count(*)::int n FROM audit_log WHERE tenant_id = '${T}' AND action IN ('insurance.policy_client_corrected', 'insurance.claim_client_corrected')`))[0].n).toBe(3);
    expect((await run(false, d(71))).policies).toMatchObject({ created: 0, updated: 0, moved: 0, already: 1, keptAsEdited: 1 });
  });

  it("gives a firm its own record beside the owner on its PAN, and brings clients without insurance to who looks after them", async () => {
    const owner = crypto.randomUUID(), gone = crypto.randomUUID(), rm = crypto.randomUUID();
    await rows(`INSERT INTO users (id, tenant_id, email, name, status) VALUES ('${rm}', '${T}', 'desk@example.com', 'Desk Person', 'active')`);
    await rows(`INSERT INTO investors (id, tenant_id, rm_id, name, pan) VALUES ('${owner}', '${T}', '${U}', 'Omkar Vyas', 'ABCPV1234F')`);
    await rows(`INSERT INTO investors (id, tenant_id, rm_id, name, pan, deleted_at) VALUES ('${gone}', '${T}', '${U}', 'Gita Rao', 'ABCPG1234F', now())`);
    const d = (own: boolean): WcaExport => ({ ...data,
      clients: [{ id: 80, client_name: "Omkar Vyas", pan_no: "ABCPV1234F", owner: "Desk Person" },
        { id: 81, client_name: "Vyas Traders", pan_no: "ABCPV1234F", owner: "Desk Person", zoho_id: "810", ...(own ? { own_record: "yes", client_type: "sole_proprietor" } : {}) },
        ...(own ? [{ id: 82, client_name: "Gita Rao", pan_no: "ABCPG1234F", owner: "Desk Person", bring: "yes" }, { id: 83, client_name: "Hari Om", owner: "Desk Person", bring: "yes" }] : [])],
      policies: [policy({ id: 80, client_id: 80, insured_name: "Omkar Vyas", policy_number: "P/80", assigned_to: "Desk Person" }), policy({ id: 81, client_id: 81, insured_name: "Vyas Traders", policy_number: "P/81", assigned_to: "Desk Person" })],
      claims: [{ id: 81, client_id: 81, policy_id: 81, status: "Pending", claim_amount: 10, owner: "Desk Person" }] });
    await run(false, d(false));
    const held = () => rows(`SELECT p.policy_number AS no, i.name FROM insurance_policies p JOIN investors i ON i.id = p.investor_id WHERE p.tenant_id = '${T}' AND p.policy_number IN ('P/80', 'P/81') ORDER BY 1`);
    expect(await held()).toEqual([{ no: "P/80", name: "Omkar Vyas" }, { no: "P/81", name: "Omkar Vyas" }]);

    const preview = await run(true, d(true));
    expect(preview.separated).toEqual([{ name: "Vyas Traders", from: "Omkar Vyas", policies: 1, claims: 1, isNew: true }]);
    expect(preview.brought).toEqual([{ name: "Hari Om", as: "Hari Om", state: "new", rm: "Desk Person" }, { name: "Gita Rao", as: "Gita Rao", state: "trash", rm: "Desk Person" }]);
    expect(preview.policies).toMatchObject({ created: 0, moved: 1 });
    expect((await held())[1].name).toBe("Omkar Vyas");

    await run(false, d(true));
    expect(await held()).toEqual([{ no: "P/80", name: "Omkar Vyas" }, { no: "P/81", name: "Vyas Traders" }]);
    const made = await rows(`SELECT name, rm_id AS rm, dedup_pan AS slot, investor_category AS type, custom_fields->>'cf_zoho_record_id' AS zoho, deleted_at IS NULL AS live FROM investors WHERE tenant_id = '${T}' AND name IN ('Vyas Traders', 'Gita Rao', 'Hari Om', 'Omkar Vyas') ORDER BY name`);
    expect(made.map((m) => [m.name, m.rm, m.live])).toEqual([["Gita Rao", rm, true], ["Hari Om", rm, true], ["Omkar Vyas", U, true], ["Vyas Traders", rm, true]]);
    expect(made[3]).toMatchObject({ slot: false, type: "sole_proprietor", zoho: "810" });
    const again = await run(false, d(true));
    expect(again).toMatchObject({ separated: [], clients: { created: 0, restored: 0 }, policies: { moved: 0, already: 2 }, claims: { moved: 0 } });
    expect(again.brought.map((b) => b.state)).toEqual(["here", "here"]);
  });
});
