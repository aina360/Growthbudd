/** Policy care ("insurancePolicyCare", 0450): endorsements, files, what renews here, and how a renewal ended. */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import type { SessionUser } from "@/lib/auth/session";
import { POLICY_TYPES } from "@/db/schema";
import {
  careFieldsFor, cleanNewValue, effectOf, ENDORSEMENT_KINDS, filesOf, guessRenewed, keepFiles, mergeEndorsement, NotRenewedBody, productOf, PRODUCTS, productsOf,
  productFromText, renewalDraft, renewsHere, saysNo, typeOfProduct, variantFills, variantsFor, whyNoOutcome,
} from "@/lib/insurance/policy-care/core";
import { policyFileType, whyNotFile } from "@/lib/insurance/policy-care/files";

describe("products", () => {
  it("each is stored as a type the CRM has, and every type shows a product", () => {
    for (const p of PRODUCTS) expect(POLICY_TYPES as readonly string[]).toContain(p.type);
    expect(new Set(PRODUCTS.map((p) => p.label)).size).toBe(PRODUCTS.length);
    expect([...productsOf("life"), ...productsOf("general")]).toHaveLength(PRODUCTS.length);
    for (const t of POLICY_TYPES) expect(typeOfProduct(productOf(t, null))).toBe(t);
  });
  it("shows the name kept on the policy only when it fits the type", () => {
    expect([productOf("health", "super top up"), productOf("motor", "Super Top Up"), productOf("ulip", "SISO"), productOf("ulip", null), productOf("life_other", ""), productOf("general_other", "Liability")])
      .toEqual(["Super Top Up", "Motor", "SISO", "ULIP", "Other life", "Liability"]);
  });
});

describe("the kinds of a product", () => {
  it("are the list of that product, and what an import wrote stays on it", () => {
    expect(variantsFor("Motor")).toEqual(["Package (Comprehensive)", "Own Damage Only", "Third Party Only", "Bundled (1+3)", "Bundled (1+5)"]);
    expect(variantsFor("Householder")).toEqual(["Fresh", "Renewal", "Rollover", "Portability"]);
    expect(variantsFor("ULIP", "Growth")).toEqual(["Equity", "Balanced", "Debt", "Growth"]);
    expect(variantsFor("ULIP", "Debt")).toHaveLength(3);
  });
  it("fill the field that asks the same", () => {
    expect(variantsFor("Motor").map((v) => variantFills("Motor", v).coverType)).toEqual(["comprehensive", "od_only", "third_party", "comprehensive", "comprehensive"]);
    expect(variantsFor("Travel").map((v) => variantFills("Travel", v).tripType)).toEqual(["single", "multi", "student"]);
    expect(variantsFor("Travel").map((v) => variantFills("Travel", v).renewable)).toEqual(["No", "Yes", "Yes"]);
    expect([variantFills("Motor", ""), variantFills("Health", "Individual")]).toEqual([{}, {}]);
  });
});

describe("a product as a spreadsheet writes it", () => {
  it("goes to its own policy type", () => {
    const type = (s: string) => productFromText(s)?.type;
    expect(PRODUCTS.map((p) => productFromText(p.label.toUpperCase())?.label)).toEqual(PRODUCTS.map((p) => p.label));
    expect(["Marine cargo", "group mediclaim", "GPA", "WC", "Workmen's Compensation", "Fire", "Child plan", "Professional indemnity"].map(type))
      .toEqual(["marine", "group_health", "group_personal_accident", "workmen_comp", "workmen_comp", "fire", "life_other", "general_other"]);
    expect([type(""), type("Private car"), type("Mediclaim")]).toEqual([undefined, undefined, undefined]);
  });
});

describe("what renews here", () => {
  it("is every policy that does not say no", () => {
    expect(["No", "no ", "false", "Yes", "", null, undefined, "None"].map(saysNo)).toEqual([true, true, true, false, false, false, false, false]);
    expect([renewsHere({ details: null }), renewsHere({ details: { withUs: "No" } }), renewsHere({ details: { renewable: "No" } }), renewsHere({ details: {}, renewalOutcome: "lost" })])
      .toEqual([true, false, false, false]);
  });
  it("asks each type only for its own details", () => {
    const keys = (t: string) => careFieldsFor(t).map((f) => f.key);
    expect(keys("health")).toEqual(["planVariant", "gstAmount", "cumulativeBonus", "roomRent", "nomineeAge", "addOnsText", "paymentRef"]);
    expect(keys("term")).not.toContain("roomRent");
    expect(keys("motor")).toEqual(["planVariant", "gstAmount", "addOnsText", "paymentRef"]);
  });
  it("asks a group health policy whom it covers, then only what goes with the answer", () => {
    const keys = (d?: Record<string, unknown>) => careFieldsFor("group_health", d).map((f) => f.key).filter((k) => /^cover|Count$/.test(k));
    expect(keys()).toEqual(["coverFor"]);
    expect(keys({ coverFor: "Employee", parentsCount: "2" })).toEqual(["coverFor", "coversSpouse", "coversKids"]);
    expect(keys({ coverFor: "Not an employee" })).toEqual(["coverFor", "spouseCount", "childrenCount", "parentsCount"]);
    expect(careFieldsFor("health").map((f) => f.key)).not.toContain("coverFor");
  });
  it("needs a reason, and a policy that could renew", () => {
    expect(NotRenewedBody.safeParse({ outcome: "lost", reason: " " }).success).toBe(false);
    expect(NotRenewedBody.safeParse({ outcome: "elsewhere", reason: "Lower premium" }).success).toBe(true);
    expect([whyNoOutcome({ status: "active", premiumFrequency: "annual" }), whyNoOutcome({ status: "lapsed", premiumFrequency: "annual" })]).toEqual([null, null]);
    expect(whyNoOutcome({ status: "cancelled", premiumFrequency: "annual" })).toMatch(/active or lapsed/);
    expect(whyNoOutcome({ status: "active", premiumFrequency: "single" })).toMatch(/single-pay/);
  });
});

describe("the policy a new one renews", () => {
  const old = (o: object = {}) => ({ id: "a", policyType: "health", dueOn: "2026-12-31", details: null, ...o });
  const next = (o: object = {}) => ({ policyType: "health", startOn: "2027-01-01", details: null, ...o });
  it("is the only one of that type ending around its start", () => {
    expect(guessRenewed(next(), [old()])?.id).toBe("a");
    expect(guessRenewed(next(), [old({ dueOn: "2026-11-17" })])?.id).toBe("a");
    expect(guessRenewed(next(), [old({ dueOn: "2026-11-16" })])).toBeNull();
    expect(guessRenewed(next(), [old({ dueOn: "2027-01-16" })])?.id).toBe("a");
    expect(guessRenewed(next(), [old({ dueOn: "2027-01-17" })])).toBeNull();
    expect(guessRenewed(next(), [old(), old({ id: "b" })])).toBeNull();
    expect(guessRenewed(next(), [old({ policyType: "motor" })])).toBeNull();
  });
  it("never for new business or life cover, and for a vehicle only the same one", () => {
    expect(guessRenewed(next({ details: { businessType: "new" } }), [old()])).toBeNull();
    expect(guessRenewed(next({ policyType: "term" }), [old({ policyType: "term" })])).toBeNull();
    const car = (no: string, id = "a") => old({ id, policyType: "motor", details: { vehicleRegNo: no } });
    const motor = (no?: string) => next({ policyType: "motor", details: no ? { vehicleRegNo: no } : {} });
    expect(guessRenewed(motor("GJ01AB1234"), [car("GJ-01-ab-1234"), car("GJ01ZZ9999", "b")])?.id).toBe("a");
    expect(guessRenewed(motor(), [car("GJ01AB1234")])).toBeNull();
  });
  it("starts from the old one, without its dates, receipts and premium", () => {
    const d = renewalDraft({
      policyNumber: "P/1", insurer: "Star", maturityDate: "2026-12-31", nextPremiumDueDate: "2026-12-30", policyTermYears: 1,
      details: { product: "Health", insuredMembers: [{ name: "A" }], receiptNo: "R1", grossPremium: 11800, wcaId: "x", withUs: "No", businessType: "new", idv: 1 },
    });
    expect(d).toEqual({ start: "2027-01-01", details: { product: "Health", insuredMembers: [{ name: "A" }], businessType: "renewal", previousInsurer: "Star", previousPolicyNo: "P/1" } });
    expect(renewalDraft({ policyNumber: null, insurer: "Star", maturityDate: null, nextPremiumDueDate: null, policyTermYears: null, details: null }).start).toBeNull();
  });
});

describe("an endorsement", () => {
  const now = { kind: "Address change", status: "requested" as const, endorsementNo: null, endorsementOn: null, newValue: null, premiumEffect: null, remarks: null };
  it("knows what each kind changes on the policy", () => {
    expect(ENDORSEMENT_KINDS.map(effectOf)).toEqual(["cancel", "sum", "nominee", "vehicle", null, null, null, null, null, null, null, null]);
    expect([cleanNewValue("sum", "₹10,00,000"), cleanNewValue("sum", "ten"), cleanNewValue("vehicle", " gj01ab1 "), cleanNewValue("nominee", ""), cleanNewValue("cancel", "x")])
      .toEqual(["1000000", null, "GJ01AB1", null, null]);
  });
  it("needs the new value once it is issued, and not before", () => {
    expect(mergeEndorsement({ kind: "Sum insured change" }, null)).toHaveProperty("value.status", "requested");
    expect(mergeEndorsement({ kind: "Sum insured change", status: "issued" }, null)).toEqual({ error: "Enter the new sum insured: it is written on the policy." });
    expect(mergeEndorsement({ kind: "Sum insured change", status: "issued", newValue: "ten lakh" }, null)).toHaveProperty("error");
    expect(mergeEndorsement({ kind: "Cancellation", status: "issued" }, null)).toHaveProperty("value.kind", "Cancellation");
    expect(mergeEndorsement({}, null)).toHaveProperty("error");
  });
  it("keeps what it changed, while its number and remarks can be corrected", () => {
    const done = { ...now, kind: "Nominee change", status: "issued" as const, newValue: "Asha", applied: true };
    expect(mergeEndorsement({ newValue: "Bina" }, done)).toHaveProperty("error");
    expect(mergeEndorsement({ status: "requested" }, done)).toHaveProperty("error");
    expect(mergeEndorsement({ endorsementNo: " E/9 ", newValue: "Asha" }, done)).toMatchObject({ value: { endorsementNo: "E/9", newValue: "Asha" } });
  });
});

describe("files", () => {
  const f = { fileId: "f1", name: "p.pdf", url: "/x", size: 1, kind: "policy" as const, uploadedAt: "2026-12-31" };
  it("survive a save of the policy, which cannot add one either", () => {
    expect(keepFiles([f, { url: "https://a.test" }], [{ url: "https://b.test" }])).toEqual([{ url: "https://b.test" }, f]);
    expect(keepFiles([], [{ url: "/stolen", fileId: "zz" } as never])).toEqual([]);
    expect(filesOf(null)).toEqual([]);
  });
  it("are checked by what they hold, not only by name", () => {
    const pdf = Buffer.from("%PDF-1.7\n%aaaa\n1 0 obj\n");
    expect([policyFileType("Copy.PDF"), policyFileType("page.html"), policyFileType("pdf.exe")]).toEqual(["application/pdf", null, null]);
    expect(whyNotFile("copy.pdf", pdf)).toBeNull();
    expect(whyNotFile("copy.pdf", Buffer.from("<html><script>1</script></html>"))).toMatch(/not what its name says/);
    expect([whyNotFile("page.html", pdf), whyNotFile("copy.pdf", Buffer.alloc(0))]).toEqual(["Upload a PDF, a picture, or a Word or Excel file.", "The file is empty."]);
  });
});

const TEST_DB = process.env.TEST_DATABASE_URL;
describe.skipIf(!TEST_DB)("on a database", () => {
  const ROLLBACK = new Error("rollback");
  let finish: () => void = () => {};
  let txDone: Promise<unknown> = Promise.resolve();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let tx: any;
  let svc: typeof import("@/lib/insurance/policy-care/service");
  let today = "";
  let plus: (iso: string, days: number) => string;
  const T = randomUUID(), T2 = randomUUID(), owner = randomUUID(), rm = randomUUID(), other = randomUUID(), clerk = randomUUID(), client = randomUUID(), second = randomUUID();
  const who = { tenantId: T, userId: rm };
  const as = (userId: string, roles: string[], permissions?: string[]) => ({ tenantId: T, userId, roles, permissions, branchId: null, email: "t@example.test", name: "T" }) as unknown as SessionUser;
  const OWNER = as(owner, ["owner"]), RM = as(rm, ["rm"], ["insurance.view", "insurance.write", "investor.view.assigned"]);

  const ins = async (table: string, row: Record<string, unknown>) => {
    const all: Record<string, unknown> = { id: randomUUID(), ...(table === "tenants" || table === "packages" ? {} : { tenant_id: T }), ...row };
    const keys = Object.keys(all);
    await tx.execute(sql`INSERT INTO ${sql.raw(table)} (${sql.raw(keys.join(", "))}) VALUES (${sql.join(keys.map((k) => sql`${all[k]}`), sql`, `)})`);
    return all.id as string;
  };
  const policy = (o: Record<string, unknown> = {}, details: Record<string, unknown> = {}) => ins("insurance_policies", {
    investor_id: client, insurer: "Star Health", plan_name: "Family Optima", policy_type: "health", sum_assured: 500000, annual_premium: 11800, premium_frequency: "annual",
    policy_number: `P-${randomUUID().slice(0, 8)}`, status: "active", policy_start_date: plus(today, -364), next_premium_due_date: plus(today, 1), sold_by_user_id: rm, details: JSON.stringify(details), ...o,
  });
  const row = async (id: string) => (await tx.execute(sql`
    SELECT status, sum_assured::float8 AS sum, nominee_name AS nominee, details, lapse_reason AS lapse, renewal_outcome AS outcome, renewal_reason AS reason, renews_here AS renews, sold_by_user_id AS owner
      FROM insurance_policies WHERE id = ${id}::uuid`)).rows[0] as Record<string, any>;
  const audits = async (id: string) => (await tx.execute(sql`SELECT action FROM audit_log WHERE entity_id = ${id}::uuid ORDER BY at, action`)).rows.map((r: any) => r.action) as string[];
  /** Runs in a savepoint, so a refused write does not end the test's transaction. */
  const refused = (fn: (t: any) => Promise<unknown>) => tx.transaction(fn).then(() => "done", (e: Error) => e.message);

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB!;
    process.env.APP_DATABASE_URL = "";
    process.env.ALLOW_SYSTEM_TX = "1";
    const { withSystem } = await import("@/db/client");
    svc = await import("@/lib/insurance/policy-care/service");
    today = (await import("@/lib/dates/ist-input")).istToday();
    plus = (await import("@/lib/insurance/commission/core")).addDays;
    const parked = new Promise<void>((r) => { finish = r; });
    await new Promise<void>((ready, fail) => {
      txDone = withSystem(async (t: any) => { tx = t; ready(); await parked; throw ROLLBACK; }).catch((e) => { if (e !== ROLLBACK) fail(e); });
    });
    for (const id of [T, T2]) await ins("tenants", { id, legal_name: "Care test", display_name: "Care test", arn: `ARN-${id.slice(0, 8)}` });
    for (const [id, roles] of [[owner, "{owner}"], [rm, "{rm}"], [other, "{insurance_team}"], [clerk, "{back_office}"]]) await ins("users", { id, name: "U", email: `${id}@example.test`, roles, status: "active" });
    await ins("investors", { id: client, name: "Asha Mehta", rm_id: rm, status: "active" });
    await ins("investors", { id: second, name: "Bina Shah", rm_id: other, status: "active" });
  }, 60_000);
  afterAll(async () => { finish(); await txDone; });

  it("works out in the database what renews here, as the rule does", async () => {
    for (const d of [{}, { withUs: "No" }, { withUs: "Yes" }, { renewable: " no " }, { renewable: "false" }]) {
      expect((await row(await policy({}, d))).renews).toBe(renewsHere({ details: d }));
    }
  });

  it("writes an issued endorsement on the policy, once", async () => {
    const id = await policy({ policy_type: "motor", nominee_name: "Old" }, { vehicleRegNo: "NEW", idv: 500000, nominees: [{ name: "Old", relation: "Wife" }, { name: "Son" }] });
    const asked = await svc.saveEndorsement(tx, who, id, null, { kind: "Sum insured change", newValue: "6,00,000" });
    expect((await row(id)).sum).toBe(500000);
    const done = await svc.saveEndorsement(tx, who, id, asked.id, { status: "issued", endorsementNo: "E/1", premiumEffect: -250.5 });
    expect(done.applied).toEqual({ label: "Sum insured", from: "500000", to: "600000" });
    expect(await row(id)).toMatchObject({ sum: 600000, details: { idv: 600000, vehicleRegNo: "NEW" } });
    expect(await refused((t) => svc.saveEndorsement(t, who, id, asked.id, { newValue: "700000" }))).toMatch(/already changed the policy/);
    await svc.saveEndorsement(tx, who, id, asked.id, { remarks: "Copy received" });
    expect((await row(id)).sum).toBe(600000);
    await svc.saveEndorsement(tx, who, id, null, { kind: "Nominee change", status: "issued", newValue: "Charu" });
    await svc.saveEndorsement(tx, who, id, null, { kind: "Registration number update", status: "issued", newValue: "gj01ab1234" });
    expect(await row(id)).toMatchObject({ nominee: "Charu", details: { vehicleRegNo: "GJ01AB1234", nominees: [{ name: "Charu", relation: "Wife" }, { name: "Son" }] } });
    await svc.saveEndorsement(tx, who, id, null, { kind: "Address change", status: "issued" });
    expect(await svc.listEndorsements(tx, T, id)).toHaveLength(4);
    await svc.saveEndorsement(tx, who, id, null, { kind: "Cancellation", status: "issued" });
    expect((await row(id)).status).toBe("cancelled");
    expect((await audits(id)).filter((a) => a === "insurance.delete")).toHaveLength(1);
  });

  it("removes an endorsement without undoing the policy, and only on its own policy", async () => {
    const id = await policy(), elsewhere = await policy();
    const e = await svc.saveEndorsement(tx, who, id, null, { kind: "Nominee change", status: "issued", newValue: "Dev" });
    expect(await refused((t) => svc.deleteEndorsement(t, who, elsewhere, e.id))).toBe("Not found");
    expect(await refused((t) => svc.saveEndorsement(t, { ...who, tenantId: T2 }, id, e.id, { remarks: "x" }))).toBe("Not found");
    await svc.deleteEndorsement(tx, who, id, e.id);
    expect([(await svc.listEndorsements(tx, T, id)).length, (await row(id)).nominee]).toEqual([0, "Dev"]);
  });

  it("marks a policy not renewed: off the due lists at once, lapsed when its period is over", async () => {
    const soon = await policy(), over = await policy({ next_premium_due_date: plus(today, -3) });
    expect(await svc.markNotRenewed(tx, who, soon, "elsewhere", "Lower premium")).toEqual({ status: "active" });
    expect(await row(soon)).toMatchObject({ status: "active", outcome: "elsewhere", renews: false, lapse: null });
    expect(await svc.markNotRenewed(tx, who, over, "lost", "Sold the car")).toEqual({ status: "lapsed" });
    expect(await row(over)).toMatchObject({ status: "lapsed", lapse: "Sold the car", renews: false });
    // The night after it ends.
    expect(await svc.lapseNotRenewed(tx, T)).toBe(0);
    await tx.execute(sql`UPDATE insurance_policies SET next_premium_due_date = ${plus(today, -1)}::date WHERE id = ${soon}::uuid`);
    expect(await svc.lapseNotRenewed(tx, T)).toBe(1);
    expect(await row(soon)).toMatchObject({ status: "lapsed", lapse: "Renewed elsewhere: Lower premium" });
    // Undone, it is due again.
    expect(await svc.reopenRenewal(tx, who, soon)).toEqual({ status: "active" });
    expect(await row(soon)).toMatchObject({ status: "active", outcome: null, lapse: null, renews: true });
    expect(await refused((t) => svc.reopenRenewal(t, who, soon))).toMatch(/not marked/);
    expect(await refused((t) => svc.markNotRenewed(t, { ...who, tenantId: T2 }, soon, "lost", "x"))).toBe("Not found");
  });

  it("keeps a lapse that had its own reason when the outcome is taken back", async () => {
    const id = await policy({ status: "lapsed", lapse_reason: "Premium not paid", next_premium_due_date: plus(today, 20) });
    await svc.markNotRenewed(tx, who, id, "lost", "No reply");
    await tx.execute(sql`UPDATE insurance_policies SET lapse_reason = 'Premium not paid' WHERE id = ${id}::uuid`);
    expect(await svc.reopenRenewal(tx, who, id)).toEqual({ status: "lapsed" });
    expect((await row(id)).lapse).toBe("Premium not paid");
  });

  it("closes the renewed policy when the new one is entered", async () => {
    await tx.execute(sql`DELETE FROM insurance_policies WHERE tenant_id = ${T}::uuid`);
    const old = await policy({ policy_number: "OLD/1" });
    const entry = { investorId: client, policyType: "health", startOn: plus(today, 2), details: { a: 1 } };
    const hit = await svc.renewedByNew(tx, RM, entry, null);
    expect([hit.old?.id, hit.details]).toEqual([old, { a: 1, businessType: "renewal" }]);
    expect((await svc.renewedByNew(tx, RM, { ...entry, details: { businessType: "new" } }, null)).old).toBeNull();
    expect((await svc.renewedByNew(tx, RM, { ...entry, status: "proposed" }, null)).old).toBeNull();
    expect((await svc.renewedByNew(tx, RM, { ...entry, details: { businessType: "portability" } }, old)).details).toMatchObject({ businessType: "portability" });
    expect((await svc.renewableOf(tx, RM, client)).map((p) => p.id)).toEqual([old]);

    const next = await policy({ policy_number: "NEW/1", renewed_from_id: old, policy_start_date: plus(today, 2), next_premium_due_date: plus(today, 366) });
    await svc.closeRenewed(tx, who, hit.old!, next, { renewalOn: plus(today, 366), startOn: plus(today, 2) });
    await svc.closeRenewed(tx, who, hit.old!, next, { renewalOn: plus(today, 366), startOn: plus(today, 2) });
    expect((await row(old)).status).toBe("matured");
    const sent = (await tx.execute(sql`SELECT after FROM events_outbox WHERE tenant_id = ${T}::uuid AND kind = 'insurance.renewed'`)).rows as any[];
    expect(sent).toHaveLength(1);
    expect(sent[0].after).toMatchObject({ policyId: next, policyNumber: "OLD/1", wasLapsed: false });
    expect(await refused((t) => svc.renewedByNew(t, RM, entry, old))).toBe("That policy is already renewed by NEW/1.");
    expect((await svc.renewableOf(tx, RM, client)).map((p) => p.id)).toEqual([next]);
    // Two that could be it: nobody guesses.
    await policy({ next_premium_due_date: plus(today, 366) });
    expect((await svc.renewedByNew(tx, RM, { ...entry, startOn: plus(today, 367) }, null)).old).toBeNull();
  });

  it("renews only the client's own policy, one the person may open", async () => {
    const theirs = await policy({ investor_id: second, sold_by_user_id: other });
    const entry = { investorId: client, policyType: "health", startOn: today, details: null };
    expect(await refused((t) => svc.renewedByNew(t, OWNER, entry, theirs))).toBe("Choose a policy of this client to renew.");
    expect(await refused((t) => svc.renewedByNew(t, RM, { ...entry, investorId: second }, theirs))).toBe("Choose a policy of this client to renew.");
    expect(await svc.renewableOf(tx, RM, second)).toEqual([]);
  });

  it("ties a saved policy to the one it renews, never to itself or in a circle", async () => {
    await tx.execute(sql`DELETE FROM insurance_policies WHERE tenant_id = ${T}::uuid`);
    const { loadViewablePolicy } = await import("@/lib/insurance/register-access");
    const old = await policy({ policy_number: "OLD/2" }), next = await policy({ policy_number: "NEW/2" }, { businessType: "new", a: 1 });
    const saved = async (id: string) => (await loadViewablePolicy(tx, RM, id))!;
    const now = await saved(next);
    const hit = await svc.linkRenewed(tx, RM, now, {}, today, old);
    expect([hit.old.id, hit.details]).toEqual([old, { businessType: "renewal", a: 1 }]);
    expect(await refused((t) => svc.linkRenewed(t, RM, now, {}, today, next))).toBe("A policy cannot renew itself.");
    expect(await refused((t) => svc.linkRenewed(t, RM, now, { status: "cancelled" }, today, old))).toBe("A cancelled policy cannot renew another.");
    await tx.execute(sql`UPDATE insurance_policies SET renewed_from_id = ${old}::uuid WHERE id = ${next}::uuid`);
    const back = await saved(old);
    expect(await refused((t) => svc.linkRenewed(t, RM, back, {}, today, next))).toBe("That policy was made to renew this one.");
  });

  it("changes the owner only for someone who sees every policy, to someone who sells", async () => {
    const a = await policy(), b = await policy({ sold_by_user_id: other });
    expect([svc.setsOwner(OWNER), svc.setsOwner(RM)]).toEqual([true, false]);
    expect((await svc.policyOwners(tx, T)).map((u) => u.id)).not.toContain(clerk);
    expect(await refused((t) => svc.changeOwner(t, RM, [a], other))).toMatch(/sees every policy/);
    expect(await refused((t) => svc.changeOwner(t, OWNER, [a], clerk))).toMatch(/sales or insurance team/);
    expect(await svc.changeOwner(tx, OWNER, [a, b, randomUUID()], other)).toBe(1);
    expect([(await row(a)).owner, await audits(a)]).toEqual([other, ["insurance.update"]]);
  });
});
