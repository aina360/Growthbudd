/** From the approved quote to the policy (flag "insuranceIssuance", 0462): the rules, the client's forms, and the whole way on a database. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import type { SessionUser } from "@/lib/auth/session";
import {
  type Action, applyAction, currentVersion, dueRefunds, type Facts, formReminder, fresh, IssuanceError, nextOf, type Process, remindersOf, stepsOf, tripOf,
} from "@/lib/insurance/issuance/core";
import { carryFromForm, carryFromRfq, formStart, tripDetails } from "@/lib/insurance/issuance/carry";
import { renewalDetails } from "@/lib/insurance/rfq/renewal-core";
import { answerBlocks, type Answers, bmi, checkAnswers, compareWithClient, fieldShown, keepAnswers, uploadsOwn } from "@/lib/insurance/issuance/form-check";
import { changesIn, cleanChange, effectiveForm, FORM_KEYS, type FormField, FORMS, suggestForm } from "@/lib/insurance/issuance/forms";
import { policyMail, requestMail } from "@/lib/insurance/issuance/mails";

const flags = vi.hoisted(() => ({ on: true }));
const mails = vi.hoisted(() => [] as Array<Record<string, any>>);
const store = vi.hoisted(() => new Map<string, Buffer>());
vi.mock("@/lib/auth/license", async (load) => ({
  ...(await load<typeof import("@/lib/auth/license")>()),
  loadTenantLicense: async () => ({ featureFlags: flags.on ? { insuranceIssuance: true, insuranceRfq: true, insuranceJourneys: true } : { insuranceJourneys: true } }),
}));
vi.mock("@/lib/comms/sender", async (load) => ({ ...(await load<typeof import("@/lib/comms/sender")>()), resolveEmailSender: async () => ({ apiKey: "test", source: "resend" }) }));
vi.mock("@/lib/comms/adapters/resend", () => ({ emailAdapter: { send: async (m: Record<string, any>) => { if (String(m.recipient).startsWith("bad")) throw new Error("refused"); mails.push(m); return { externalId: crypto.randomUUID(), status: "sent" }; } } }));
vi.mock("@/lib/storage/s3", async (load) => ({
  ...(await load<typeof import("@/lib/storage/s3")>()),
  putObject: async (key: string, bytes: Buffer) => { store.set(key, bytes); }, getObjectBytes: async (key: string) => store.get(key) ?? Buffer.from("%PDF-1.4 old"), deleteObject: async (key: string) => { store.delete(key); },
}));

const T0 = "2026-12-31T06:00:00.000Z", TODAY = "2026-12-31", OPEN: Facts = { open: true, proposalDone: false, paidDone: false, policyDone: false, sentDone: false };
const file = { id: "f", name: "a.pdf" };
let tick = 0;
const run = (p: Process, a: Action, f: Facts = OPEN) => applyAction(p, a, { now: new Date(Date.parse(T0) + ++tick * 60_000).toISOString(), today: TODAY, policyType: "health", facts: f }).process;
const play = (actions: Action[], p = fresh("Star", "health", T0)) => actions.reduce((x, a) => run(x, a), p);
const refuses = (f: () => unknown) => { try { f(); } catch (e) { return e instanceof IssuanceError ? e.message : String(e); } return null; };
const PAID: Action = { do: "paid", on: TODAY, amount: 20000, mode: "online", files: [] };
const REQUESTED: Action = { do: "requested", to: "a@star.test" }, PROPOSAL: Action = { do: "proposal", file }, FINAL: Action = { do: "final" };

describe("whose turn it is", () => {
  it("walks from the request to the policy", () => {
    const at = (a: Action[]) => { const n = nextOf(play(a), OPEN); return [n.step, n.on]; };
    expect([at([]), at([REQUESTED]), at([REQUESTED, PROPOSAL]), at([REQUESTED, PROPOSAL, { do: "check_sent", to: "" }]), at([REQUESTED, PROPOSAL, FINAL]), at([REQUESTED, PROPOSAL, FINAL, { do: "link", url: "https://pay.test/1", to: "" }]), at([REQUESTED, PROPOSAL, FINAL, PAID])])
      .toEqual([["request", "us"], ["proposal", "insurer"], ["proposal", "us"], ["proposal", "client"], ["payment", "us"], ["payment", "client"], ["medical", "insurer"]]);
    const paid = [REQUESTED, PROPOSAL, FINAL, PAID, { do: "medical", need: false, status: "pending", files: [] }] as Action[];
    expect(at(paid)).toEqual(["underwriting", "insurer"]);
    expect(at([...paid, { do: "underwriting", status: "accepted" }])).toEqual(["policy", "insurer"]);
    expect(at([...paid, { do: "underwriting", status: "query", note: "ECG" }])).toEqual(["underwriting", "client"]);
    expect(at([...paid, { do: "underwriting", status: "conditions", extra: 500 }, { do: "agreed" }])).toEqual(["underwriting", "client"]);
  });
  it("a correction goes back to the insurer, whoever asked for it", () => {
    const p = play([REQUESTED, PROPOSAL, { do: "check_sent", to: "" }, { do: "check_answer", ok: false, note: "Wrong birth date", by: "Asha" }]);
    expect(nextOf(p, OPEN)).toMatchObject({ step: "proposal", on: "us", text: "Client asked for a correction" });
    const asked = run(p, { do: "changes", note: "Birth date", mailed: true });
    expect(nextOf(asked, OPEN)).toMatchObject({ on: "insurer", text: "Corrected proposal from the insurer" });
    expect(refuses(() => run(asked, FINAL))).toMatch(/correction/);
    expect(nextOf(run(asked, PROPOSAL), OPEN)).toMatchObject({ on: "us", text: "Check the proposal" });
  });
  it("skips what a cover does not need, and what the journey already shows", () => {
    expect(stepsOf(fresh("Bajaj", "motor", T0), OPEN).map((s) => s.key)).toEqual(["request", "proposal", "payment", "policy"]);
    expect(nextOf(fresh("Bajaj", "motor", T0), { ...OPEN, proposalDone: true, paidDone: true })).toMatchObject({ step: "policy", on: "insurer" });
    expect(nextOf(fresh("Bajaj", "motor", T0), { ...OPEN, open: false }).step).toBe("");
  });
  it("holds the order: no payment before the proposal, no policy before the money or the terms", () => {
    expect(refuses(() => play([PAID]))).toMatch(/proposal first/);
    expect(refuses(() => play([REQUESTED, PROPOSAL, FINAL, { do: "policy", id: "p", no: "1", file }]))).toMatch(/payment first/);
    const terms = play([REQUESTED, PROPOSAL, FINAL, PAID, { do: "underwriting", status: "conditions", extra: 900 }]);
    expect(refuses(() => run(terms, { do: "policy", id: "p", no: "1", file }))).toMatch(/not accepted/);
    expect(refuses(() => run(run(terms, { do: "agreed" }), { do: "policy", id: "p", no: "1", file }))).toMatch(/extra premium/);
    expect(refuses(() => play([REQUESTED, PROPOSAL, FINAL, { ...PAID, on: "2027-01-01" }]))).toMatch(/future/);
    expect(refuses(() => play([REQUESTED, PROPOSAL, FINAL, { do: "link", url: "javascript:alert(1)", to: "" }]))).toMatch(/https/);
  });
  it("a refusal owes the money back and moves to another insurer, never the same one", () => {
    const no = play([REQUESTED, PROPOSAL, FINAL, PAID, { do: "underwriting", status: "rejected", note: "History" }]);
    expect(dueRefunds(no)).toMatchObject([{ insurer: "Star", amount: 20000 }]);
    expect(refuses(() => run(no, { do: "another_insurer", insurer: "STAR" }))).toMatch(/already declined/);
    const next = run(no, { do: "another_insurer", insurer: "Care" });
    expect([next.insurer, next.paid, next.rejections.length, nextOf(next, OPEN).step]).toEqual(["Care", undefined, 1, "request"]);
    // The refund can still come after everything else is closed.
    expect(dueRefunds(run(next, { do: "refunded", index: 0, amount: 20000, on: TODAY }, { ...OPEN, open: false }))).toEqual([]);
    const undone = run(no, { do: "undo_decline" });
    expect([undone.refunds, undone.rejections, undone.uw.status]).toEqual([[], [], "with"]);
  });
  it("a premium sent back while the insurer waits is paid again, one that never left is not", () => {
    const wait: Action = { do: "underwriting", status: "postponed", again: "2027-03-01", refund: 20000 }, held = play([REQUESTED, PROPOSAL, FINAL, PAID, wait]);
    expect([nextOf(held, OPEN).text, dueRefunds(held).length, dueRefunds(run(held, { ...wait, refund: 18000 })).map((r) => r.amount)]).toEqual(["Submit again on 01-03-2027", 1, [18000]]);
    // Still on its way: nothing is owed once the proposal goes again, and the payment stands.
    const kept = run(held, { do: "resubmit" });
    expect([kept.refunds, kept.paid?.amount, nextOf(kept, OPEN).step]).toEqual([[], 20000, "medical"]);
    const back = run(held, { do: "refunded", index: 0, amount: 20000, on: TODAY });
    expect(refuses(() => run(back, { do: "underwriting", status: "accepted" }))).toMatch(/submitted again first/);
    const again = run(back, { do: "resubmit" });
    expect([again.paid, nextOf(again, OPEN).step, dueRefunds(run(back, { do: "underwriting", status: "rejected", note: "x" }))]).toEqual([undefined, "payment", []]);
    // Paid again, then postponed again: that is a new refund.
    expect(dueRefunds(play([PAID, wait], again))).toHaveLength(1);
  });
  it("the extra premium has a link of its own, once the client accepts the terms", () => {
    const link: Action = { do: "link", url: "https://pay.star.test/e", to: "a@x.test", extra: true }, terms = play([REQUESTED, PROPOSAL, FINAL, PAID, { do: "underwriting", status: "conditions", extra: 1500 }]);
    expect(refuses(() => run(terms, link))).toMatch(/not accepted/);
    const sent = play([{ do: "agreed" }, link], terms);
    expect([sent.uw.extraLink?.url, sent.link, nextOf(sent, OPEN).on]).toEqual(["https://pay.star.test/e", undefined, "client"]);
    expect(refuses(() => play([{ ...PAID, amount: 1500, extra: true } as Action, link], sent))).toMatch(/already recorded/);
  });
});

describe("reminders", () => {
  it("says each thing once it has waited long enough", () => {
    const p = { ...fresh("Star", "health", T0), sent: { at: T0, to: "", note: "" } }, on = (d: string) => remindersOf(p, OPEN, d, null).map((r) => r.key);
    expect([on("2027-01-01"), on("2027-01-02")]).toEqual([[], ["wait_proposal"]]);
    expect(remindersOf(p, OPEN, "2027-01-02", null)[0]).toMatchObject({ stamp: T0, title: "Proposal from the insurer: 2 days" });
  });
  it("watches the trip's date and a refund still owed", () => {
    const trip = tripOf("travel", { depart: "2027-01-03" }, { destination: "Dubai" });
    expect(trip).toEqual({ from: "2027-01-03", to: "", where: "Dubai", renews: false });
    expect(remindersOf(fresh("Star", "travel", T0), OPEN, "2026-12-31", trip).map((r) => r.key)).toEqual(["trip"]);
    const no = play([REQUESTED, PROPOSAL, FINAL, PAID, { do: "underwriting", status: "rejected", note: "x" }]);
    expect(remindersOf(no, { ...OPEN, open: false }, "2027-01-04", null).map((r) => r.key)).toEqual(["refund_Star"]);
  });
  it("follows the client's form for three days, until it is filled", () => {
    const at = (status: string, d: string) => formReminder({ status, since: T0 }, d)?.key ?? null;
    expect([at("sent", "2027-01-02"), at("sent", "2027-01-03"), at("opened", "2027-01-03"), at("submitted", "2027-01-30"), formReminder(null, TODAY)]).toEqual([null, "form", "form", null, null]);
  });
});

it("a quotation's version moves on when it is revised, not when the client says no", () => {
  const v = (version: number, status: "superseded" | "rejected", reason: string | null = null) => ({ version, status, reason });
  expect([currentVersion([]), currentVersion([v(1, "superseded")]), currentVersion([v(2, "rejected", "Too high"), v(1, "superseded")])])
    .toEqual([{ version: 1, rejected: null }, { version: 2, rejected: null }, { version: 2, rejected: "Too high" }]);
});

// ── The client's forms ───────────────────────────────────────────────────

/** An answer each question takes. */
function answer(f: FormField): unknown {
  if (f.type === "repeat") return Array.from({ length: f.min ?? 1 }, (_, i) => ({ ...answersFor(f.fields ?? []), ...(f.k === "nominees" ? { share: 100 / (f.min ?? 1) } : {}), ...(f.fields?.some((x) => x.k === "relation" && x.options?.includes("Self")) && i === 0 ? { relation: "Self" } : {}) }));
  if (f.type === "declaration") return true;
  if (f.pattern) return { pan: "ABCDE1234F", aadhaar: "234567890123", pincode: "390001", gstin: "24ABCDE1234F1Z5" }[f.pattern];
  if (f.type === "select") return f.options![f.options!.length > 1 && f.k === "relation" ? 1 : 0];
  return { email: "asha@x.test", tel: "9876543210", date: "1990-05-10", number: String(f.range ? (f.range[0] + f.range[1]) / 2 : 5), yesno: "No" }[f.type as string] ?? "Text";
}
function answersFor(fields: FormField[]): Answers {
  const a: Answers = {};
  for (const f of fields) if (f.type !== "file" && fieldShown(f, a)) a[f.k] = answer(f);
  return a;
}
const filesFor = (fields: FormField[], a: Answers) => Object.fromEntries(fields.filter((f) => f.type === "file" && f.req && fieldShown(f, a))
  .flatMap((f) => (f.perMember ? ((a[f.perMember] ?? []) as Answers[]).flatMap((r, i) => (uploadsOwn(f, r) ? [[`${f.k}.${i}`, 1]] : [])) : [[f.k, 1]])));

describe("the forms", () => {
  it("all 25 can be filled, and say what is missing when they are not", () => {
    expect(FORM_KEYS).toHaveLength(25);
    for (const k of FORM_KEYS) {
      const form = effectiveForm(k), fields = form.sections.flatMap((s) => s.fields), a = answersFor(fields);
      expect(new Set(fields.map((f) => f.k)).size, k).toBe(fields.length);
      expect(checkAnswers(form, a, filesFor(fields, a)), k).toEqual([]);
      expect(checkAnswers(form, {}, {}).length, k).toBeGreaterThan(3);
      for (const f of fields) if (f.show) expect(fields.some((x) => x.k === f.show![0]), `${k}.${f.k}`).toBe(true);
    }
  });
  it("fits the form to what was bought", () => {
    const at = (policyType: string, o = {}) => suggestForm({ policyType, ...o });
    expect([at("health"), at("health", { members: 3 }), at("motor", { vehicle: "Two Wheeler" }), at("motor", { vehicle: "GCV" }), at("fire", { plan: "Standard Fire Factory" }), at("fire", { plan: "Bharat Griha Raksha" }), at("general_other", { plan: "Engineering" }), at("general_other", { plan: "Liability" }), at("life_other", { plan: "Group Term Life" }), at("term"), at("travel"), at("unheard_of")]).toEqual(["health-individual", "health-floater", "motor-twowheeler", "motor-goods", "property", "home", "engineering", "liability", "group-term", "term-life", "travel", "generic"]);
    for (const t of ["health", "motor", "term", "fire", "marine", "group_health", "life_other", "x"]) expect(FORMS[at(t)]).toBeTruthy();
  });
  it("never keeps a full Aadhaar number, wherever it was typed", () => {
    const form = effectiveForm("health-individual"), kept = keepAnswers(form, { full_name: "Asha", aadhaar: "2345 6789 0123", ped: "Yes", ped_details: "my aadhaar 234567890123", hidden: "x" });
    expect(kept).toMatchObject({ full_name: "Asha", aadhaar: "XXXX XXXX 0123", ped_details: "my aadhaar XXXX XXXX 0123" });
    expect(kept).not.toHaveProperty("hidden");
    expect(JSON.stringify(kept)).not.toMatch(/[0-9]{12}/);
  });
  it("fills what the client's record lacks and leaves a difference to a person", () => {
    const form = effectiveForm("health-individual"), r = compareWithClient(form, { mobile: "+91 98765 43210", email: "New@x.test", city: "Vadodara", dob: "1990-05-10" }, { mobile: "9876543210", email: "old@x.test", city: "" });
    expect(r.fill).toEqual({ city: "Vadodara", dob: "1990-05-10" });
    expect(r.conflicts).toMatchObject([{ map: "email", onFile: "old@x.test" }]);
  });
  it("lets the owner change questions, but not what the client signs", () => {
    const c = cleanChange("travel", { hidden: ["consent", "city", "nope"], required: { consent: false, city: true }, labels: { address: " Home address ", signed_by: "X" },
      extra: [{ section: 0, field: { k: "x_abcd1234", label: "Visa number", type: "text", req: true } }, { section: 99, field: { k: "x_abcd1235", label: "No such part", type: "text" } }, { section: 0, field: { k: "x_abcd1236", label: "One choice", type: "select", options: ["A"] } }] });
    expect(c).toMatchObject({ hidden: ["city"], extra: [{ section: 0, field: { label: "Visa number" } }] });
    expect(c.extra).toHaveLength(1);
    const form = effectiveForm("travel", { travel: c }), keys = form.sections.flatMap((s) => s.fields).map((f) => f.k);
    expect([keys.includes("city"), keys.includes("x_abcd1234"), keys.includes("consent"), changesIn(c) > 0]).toEqual([false, true, true, true]);
    expect(checkAnswers(form, {}, {}).some((p) => p.k === "x_abcd1234")).toBe(true);
  });
  it("reads back in plain lines", () => {
    const form = effectiveForm("health-individual"), blocks = answerBlocks(form, { full_name: "Asha", dob: "1990-05-10", consent: true });
    expect(blocks[0].lines).toEqual(expect.arrayContaining([expect.arrayContaining(["Asha"]), expect.arrayContaining(["10-05-1990"])]));
    expect([bmi(168, 60), bmi(5, 60)]).toEqual([21.3, null]);
  });
});

it("writes the mails with what is known and nothing empty", () => {
  const f = { client: "Asha", firm: "Firm", sender: "Ravi", insurer: "Star", policyType: "health", plan: null, premium: 20000, sumInsured: null, covers: [] };
  const a = requestMail(f, { ref: "RFQ-1", answers: [{ title: "You", lines: [["Name", "Asha"]] }], files: ["pan.pdf"] }), b = policyMail(f, { no: "P/1", from: "2026-12-31", to: "" });
  expect(a.subject).toContain("RFQ-1");
  expect(a.text).toContain("Name: Asha");
  for (const m of [a, b]) expect(m.text).not.toMatch(/undefined|null|NaN|\n\n\n/);
});

const CAR = { reg_no: "gj01ab1234", make: "Maruti Suzuki", model: "Swift", variant: "VXi", year: "2022", fuel: "CNG", ncb: "20%", idv: "500000", cover_type: "Own Damage (OD) Only", hypothecation: "Yes", financier: "SBI" };
describe("what the policy takes from the request and the client's form", () => {
  it("a vehicle: the insurer's own IDV and NCB win, and next year's request starts from it", () => {
    const d = carryFromRfq("motor", CAR, { terms: { idv: "4,80,000", ncb: "25" }, covers: ["Zero Depreciation", "NCB Protection", "Towing"] });
    expect(d).toMatchObject({ vehicleRegNo: "GJ01AB1234", makeModel: "Maruti Suzuki Swift", fuelType: "cng", ncbPercent: "25", idv: "480000", coverType: "od_only", planVariant: "Own Damage Only", addOns: ["zero_dep", "ncb_protect"], addOnsText: "Zero Depreciation, NCB Protection, Towing" });
    expect(carryFromRfq("motor", { ncb: "0%" }, null)).toEqual({ ncbPercent: "0" });
    const { idv: _, ...kept } = d;
    expect(renewalDetails({ policyType: "motor", policyNumber: "M/1", insurer: "Bajaj", sumAssured: 480000, dueOn: "2027-12-30", details: kept }, []).details)
      .toMatchObject({ reg_no: "GJ01AB1234", make: "Maruti Suzuki", model: "Swift", ncb: "35%", idv: "480000", fuel: "CNG" });
  });
  it("a single trip is not renewed; a yearly one is, and the client's answers win", () => {
    const asked = { trip: "Single Trip", destination: "Dubai", depart_date: "2027-02-01", return_date: "2027-02-10" };
    expect(tripDetails(null, asked)).toEqual({ destination: "Dubai", tripStart: "2027-02-01", tripEnd: "2027-02-10", tripType: "single", planVariant: "Single Trip", renewable: "No" });
    expect(tripDetails({ multi_trip: "Yes", depart: "2027-02-03" }, asked)).toMatchObject({ tripStart: "2027-02-03", tripType: "multi" });
    expect(tripDetails({ multi_trip: "Yes" }, asked).renewable).toBeUndefined();
    expect(formStart("travel", { ...asked, si_usd: "50000", purpose: "Employment" })).toEqual({ destination: "Dubai", depart: "2027-02-01", return: "2027-02-10", travel_si: "USD 50,000", purpose: "Other", multi_trip: "No" });
  });
  it("the nominee comes from the client's form", () => {
    expect(carryFromForm("motor", { reg_no: "GJ05", engine_no: "E1", nominee_name: "Ravi", nominee_relation: "Son", nominee_dob: "2000-01-02" }))
      .toEqual({ details: { vehicleRegNo: "GJ05", engineNo: "E1" }, nominees: [{ name: "Ravi", relation: "Son", dob: "2000-01-02", share: "100" }] });
    expect(carryFromForm("health", {})).toEqual({ details: {}, nominees: [] });
  });
});

// ── On a database ────────────────────────────────────────────────────────

const TEST_DB = process.env.TEST_DATABASE_URL ?? "";
const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF"), pdf = (name = "file.pdf") => ({ name, bytes: PDF });

describe.skipIf(!TEST_DB)("the whole way, on a database", () => {
  const T = crypto.randomUUID(), OWNER = crypto.randomUUID(), RM = crypto.randomUUID(), OTHER = crypto.randomUUID(), C = crypto.randomUUID(), TWIN = crypto.randomUUID();
  const who = (id: string, role: string) => ({ userId: id, tenantId: T, branchId: undefined, roles: [role], permissions: role === "rm" ? ["investor.view.assigned", "investor.edit.assigned", "insurance.quotes.view", "insurance.quotes.write", "insurance.view", "insurance.write", "document.view"] : undefined, email: "a@x.test", name: "A" }) as unknown as SessionUser;
  const rm = who(RM, "rm"), owner = who(OWNER, "owner");
  let db: typeof import("@/db/client"), svc: typeof import("@/lib/insurance/issuance/service"), cf: typeof import("@/lib/insurance/issuance/client-form"), scan: typeof import("@/lib/insurance/issuance/scan");
  let steps: typeof import("@/lib/opportunities/steps"), quo: typeof import("@/lib/insurance/rfq/quotations"), journey: typeof import("@/lib/opportunities/journey");
  const tx = <R>(fn: (t: any) => Promise<R>) => db.withTenant(T, fn, { userId: OWNER, roles: ["owner"] });
  const q = async (s: ReturnType<typeof sql>) => (await tx((t) => t.execute(s)) as any).rows as Array<Record<string, any>>;
  const step = async (id: string, input: Record<string, unknown>) => { const r = await tx((t) => steps.runStepAction(t, { tenantId: T, userId: RM }, id, input as any)); if (!r.ok) throw new Error(r.error); };
  const stageOf = async (id: string) => (await q(sql`SELECT current_stage_key AS k FROM blueprint_instances WHERE subject_id = ${id}::uuid`))[0].k;
  const act = async (id: string, a: Record<string, unknown>, files: Array<{ name: string; bytes: Buffer }> = [], s = rm) => (await svc.act(s, id, a as any, files)).view;
  const QUOTES = [{ insurer: "Star Health", plan: "Optima", premium: 20000, sumAssured: 1000000 }, { insurer: "Care", plan: null, premium: 18000, sumAssured: 1000000 }];
  /** An opportunity whose client has just picked the first quote. */
  async function approved(product = "health_insurance"): Promise<string> {
    const { opportunity } = await tx((t) => journey.createOpportunity(t, { tenantId: T, userId: RM }, { investorId: C, product, alwaysNew: true, ownerId: RM } as any));
    const id = opportunity.id;
    const { INSURANCE_JOURNEY_PATHS } = await import("@/lib/opportunities/stages");
    for (const to of INSURANCE_JOURNEY_PATHS[product === "life_insurance" ? "ins_life" : "ins_general"].slice(1, 3)) await tx((t) => journey.advanceOpportunity(t, { tenantId: T, userId: RM }, id, { to } as any));
    if (product === "life_insurance") await step(id, { action: "quote_eligibility", insurer: "HDFC Life", plan: "Click 2 Protect", premium: 15000, sumAssured: 10000000 });
    else { await step(id, { action: "quotes_ready", quotes: QUOTES }); await step(id, { action: "quote_chosen", quoteIndex: 0 }); }
    return id;
  }
  const headers = new Headers({ "user-agent": "test" });
  const token = (url: string) => url.split("/").pop()!;
  /** Fills the form behind a link, with a file for each question that needs one. */
  async function fill(url: string, over: Answers = {}) {
    const f = await cf.openPublicForm(token(url));
    if (f.state !== "open") throw new Error(f.state);
    const fields = f.sections.flatMap((s) => s.fields), a = { ...answersFor(fields), ...f.values, ...over };
    await cf.submitPublicForm(token(url), a, Object.keys(filesFor(fields, a)).map((k) => ({ k, ...pdf(`${k}.pdf`) })), true, headers);
    return f;
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB; process.env.APP_DATABASE_URL = TEST_DB;
    db = await import("@/db/client"); svc = await import("@/lib/insurance/issuance/service"); cf = await import("@/lib/insurance/issuance/client-form"); scan = await import("@/lib/insurance/issuance/scan");
    steps = await import("@/lib/opportunities/steps"); quo = await import("@/lib/insurance/rfq/quotations"); journey = await import("@/lib/opportunities/journey");
    await tx(async (t) => {
      await t.execute(sql`SELECT set_config('app.is_platform_admin', 'true', true)`);
      await t.execute(sql`INSERT INTO tenants (id, display_name, legal_name) VALUES (${T}::uuid, 'Issuance test', 'Issuance test')`);
      for (const [id, role] of [[OWNER, "owner"], [RM, "rm"], [OTHER, "rm"]]) await t.execute(sql`INSERT INTO users (id, tenant_id, email, name, roles, status) VALUES (${id}::uuid, ${T}::uuid, ${`${id}@x.test`}, ${role}, ARRAY[${role}]::text[], 'active')`);
      await t.execute(sql`INSERT INTO investors (id, tenant_id, name, rm_id, email, phone) VALUES (${C}::uuid, ${T}::uuid, 'Asha Test', ${RM}::uuid, 'asha@x.test', '9876543210'), (${TWIN}::uuid, ${T}::uuid, 'Other Test', ${RM}::uuid, NULL, NULL)`);
    });
  }, 90_000);
  beforeEach(() => { mails.length = 0; flags.on = true; });
  afterAll(async () => {
    await tx(async (t) => {
      await t.execute(sql`SELECT set_config('app.is_platform_admin', 'true', true)`);
      for (const n of ["insurance_client_forms", "insurance_issuance", "insurance_quotation_versions", "client_opportunities", "insurance_policies", "notifications", "investors"]) await t.execute(sql`DELETE FROM ${sql.raw(n)} WHERE tenant_id = ${T}::uuid`);
    }).catch(() => {});
  });

  it("health cover: form, proposal, correction, payment, terms, policy, delivery", async () => {
    const id = await approved();
    expect(await stageOf(id)).toBe("gi_boe");
    let view = await tx((t) => svc.loadIssuance(t, rm, id));
    expect(view).toMatchObject({ approved: true, next: { step: "request", on: "us" }, formKey: "health-individual", chosen: { insurer: "Star Health", premium: 20000 }, quotation: { version: 1, status: "approved" } });

    // The form goes to the client, and comes back.
    const made = await cf.formAct(rm, id, { do: "create", formKey: "health-individual", mail: true });
    expect(made.warnings).toEqual([]);
    expect(mails.at(-1)).toMatchObject({ recipient: "asha@x.test" });
    expect(JSON.stringify(mails.at(-1))).toContain(token(made.url!));
    const f = await fill(made.url!, { mobile: "9000000000", city: "Vadodara" });
    expect((f as any).values.mobile).toBe("9876543210");
    await expect(fill(made.url!)).rejects.toThrow("done");
    view = await tx((t) => svc.loadIssuance(t, rm, id));
    expect(view.form).toMatchObject({ status: "submitted", conflicts: [{ map: "mobile", onFile: "9876543210", answer: "9000000000" }] });
    expect(view.form!.files.length).toBeGreaterThanOrEqual(2);
    expect((await q(sql`SELECT pan, phone, address->>'city' AS city, aadhaar_last4 FROM investors WHERE id = ${C}::uuid`))[0]).toMatchObject({ pan: "ABCDE1234F", phone: "9876543210", city: "Vadodara", aadhaar_last4: "0123" });
    expect(JSON.stringify(await q(sql`SELECT answers FROM insurance_client_forms WHERE opportunity_id = ${id}::uuid`))).not.toContain("234567890123");
    await cf.formAct(rm, id, { do: "apply", maps: ["mobile"] });
    expect((await q(sql`SELECT phone FROM investors WHERE id = ${C}::uuid`))[0].phone).toBe("9000000000");

    // To the insurer, with the answers and the papers.
    mails.length = 0;
    await expect(svc.act(rm, id, { do: "requested", to: "bad@star.test" })).rejects.toThrow(/did not go/);
    expect((await tx((t) => svc.loadIssuance(t, rm, id))).process.sent).toBeUndefined();
    view = await act(id, { do: "requested", to: "desk@star.test, sales@star.test" });
    expect(mails.map((m) => m.recipient)).toEqual(["desk@star.test", "sales@star.test"]);
    expect(mails[0].attachments.length).toBe(view.form!.files.length);
    expect(view.next).toMatchObject({ step: "proposal", on: "insurer" });

    // The proposal, which the client corrects and then confirms.
    await act(id, { do: "proposal" }, [pdf("proposal.pdf")]);
    let link = (await svc.act(rm, id, { do: "check", mail: true })).url!;
    expect(await cf.openPublicCheck(token(link))).toMatchObject({ state: "open", client: "Asha Test", version: 1 });
    expect((await cf.publicProposalFile(token(link))).bytes.equals(PDF)).toBe(true);
    await cf.answerPublicCheck(token(link), false, "Wrong birth date");
    await expect(cf.answerPublicCheck(token(link), true, "")).rejects.toThrow(/already/);
    await act(id, { do: "changes", note: "Correct the birth date", to: "desk@star.test" });
    expect(await cf.openPublicCheck(token(link))).toMatchObject({ state: "gone" });
    await act(id, { do: "proposal" }, [pdf("proposal2.pdf")]);
    link = (await svc.act(rm, id, { do: "check", mail: false })).url!;
    await cf.answerPublicCheck(token(link), true, "");
    expect(await stageOf(id)).toBe("gi_payment");

    // Paid, then the insurer's terms.
    await act(id, { do: "link", url: "https://pay.star.test/x", mail: true });
    view = await act(id, { do: "paid", on: svc.istDay(), amount: 20000, mode: "online", ref: "UTR1", to: "desk@star.test", mail: true }, [pdf("receipt.pdf")]);
    expect([await stageOf(id), view.next.step]).toEqual(["gi_insurer", "medical"]);
    await act(id, { do: "medical", need: true, status: "done", mail: false }, [pdf("report.pdf")]);
    await act(id, { do: "underwriting", status: "conditions", note: "Two-year wait", extra: 1500, mail: true });
    await act(id, { do: "agreed" });
    await act(id, { do: "link", url: "https://pay.star.test/extra", mail: true, extra: true });
    expect(mails.at(-1)!.recipient).toBe("asha@x.test");
    expect(JSON.stringify(mails.at(-1))).toMatch(/Extra premium for your .*pay\.star\.test\/extra/);
    view = await act(id, { do: "paid", on: svc.istDay(), amount: 1500, mode: "online", extra: true, mail: false });
    expect(view.next).toMatchObject({ step: "policy", on: "insurer" });

    // The policy, recorded on the client and sent.
    mails.length = 0;
    const r = await svc.act(rm, id, { do: "policy", no: "SH/77", startOn: svc.istDay(), premium: 21500, frequency: "annual", checks: ["name_dob", "cover", "nominee", "premium"], mail: true }, [pdf("policy.pdf")]);
    expect(r.warnings).toEqual([]);
    const [pol] = await q(sql`SELECT policy_number, insurer, documents, details, investor_id, nominee_name FROM insurance_policies WHERE tenant_id = ${T}::uuid AND policy_number = 'SH/77'`);
    expect(pol).toMatchObject({ insurer: "Star Health", investor_id: C, nominee_name: expect.any(String), details: { businessType: expect.any(String), opportunityId: id, insuredMembers: [{ relation: "Self" }] } });
    expect(pol.documents).toHaveLength(1);
    expect(mails.at(-1)).toMatchObject({ recipient: "asha@x.test", attachments: [expect.anything()] });
    expect((await q(sql`SELECT status FROM client_opportunities WHERE id = ${id}::uuid`))[0].status).toBe("won");
    expect(r.view.next.step).toBe("");
    expect(r.view.process.log.length).toBeGreaterThan(12);
    await expect(svc.act(rm, id, { do: "final" })).rejects.toMatchObject({ status: 409 });
  }, 120_000);

  it("a car's policy carries its vehicle and nominee; a single trip's is not renewed", async () => {
    const issue = async (type: string, asked: Record<string, string>, terms: Record<string, string>, no: string, over: Answers) => {
      const id = await approved("health_insurance"), R = crypto.randomUUID();
      await tx(async (t) => {
        await t.execute(sql`INSERT INTO insurance_rfqs (id, tenant_id, opportunity_id, rfq_no, policy_type, nature, details) VALUES (${R}::uuid, ${T}::uuid, ${id}::uuid, ${`RFQ-${no}`}, ${type}, 'new', ${JSON.stringify(asked)}::jsonb)`);
        await t.execute(sql`INSERT INTO insurance_rfq_quotes (tenant_id, rfq_id, insurer, status, premium, terms, covers) VALUES (${T}::uuid, ${R}::uuid, 'Star Health', 'quoted', 20000, ${JSON.stringify(terms)}::jsonb, ARRAY['Zero Depreciation'])`);
      });
      const link = (await cf.formAct(rm, id, { do: "create", formKey: type, mail: false })).url!, f = await fill(link, over);
      await act(id, { do: "requested", to: null });
      await act(id, { do: "no_proposal" });
      await act(id, { do: "paid", on: svc.istDay(), amount: 20000, mode: "online", mail: false });
      await act(id, { do: "policy", no, startOn: svc.istDay(), renewalOn: asked.return_date ?? null, premium: 20000, checks: ["name_dob", "cover", "nominee", "premium"], mail: false }, [pdf("policy.pdf")]);
      const [p] = await q(sql`SELECT details, nominee_name, sum_assured, renews_here FROM insurance_policies WHERE tenant_id = ${T}::uuid AND policy_number = ${no}`);
      return { f, p };
    };
    const car = await issue("motor", CAR, { idv: "480000", ncb: "25" }, "MO/1", { nominee_name: "Ravi", engine_no: "E9" });
    expect(car.f.values).toMatchObject({ reg_no: "gj01ab1234", make_model: "Maruti Suzuki Swift VXi" });
    expect(car.p).toMatchObject({ nominee_name: "Ravi", renews_here: true, details: { vehicleRegNo: "GJ01AB1234", ncbPercent: "25", engineNo: "E9", addOns: ["zero_dep"], nominees: [{ name: "Ravi" }] } });
    const trip = await issue("travel", { trip: "Single Trip", destination: "Dubai", depart_date: "2027-02-01", return_date: "2027-02-10" }, {}, "TR/1", { multi_trip: "No" });
    expect(trip.p).toMatchObject({ renews_here: false, details: { tripType: "single", tripStart: "2027-02-01", tripEnd: "2027-02-10", renewable: "No" } });
  }, 120_000);

  it("a refusal goes to the other insurer, and the refund can be recorded after the end", async () => {
    const id = await approved();
    await act(id, { do: "requested", to: null });
    await act(id, { do: "no_proposal" });
    await act(id, { do: "paid", on: svc.istDay(), amount: 20000, mode: "cheque", mail: false });
    let view = await act(id, { do: "underwriting", status: "rejected", note: "Medical history", mail: false });
    expect([view.others, view.process.refunds.length]).toEqual([["Care"], 1]);
    view = await act(id, { do: "another_insurer", insurer: "Care" });
    expect([view.chosen!.insurer, view.process.insurer, await stageOf(id), view.next.step]).toEqual(["Care", "Care", "gi_boe", "request"]);
    await tx((t) => t.execute(sql`UPDATE client_opportunities SET status = 'lost', lost_at = now(), lost_reason = 'x' WHERE id = ${id}::uuid`));
    await expect(act(id, { do: "requested" })).rejects.toMatchObject({ status: 409 });
    view = await act(id, { do: "refunded", index: 0, amount: 20000, on: svc.istDay(), mail: true });
    expect(view.process.refunds[0]).toMatchObject({ insurer: "Star Health", on: svc.istDay() });
  }, 60_000);

  it("life cover walks its own journey", async () => {
    const id = await approved("life_insurance");
    expect(await stageOf(id)).toBe("li_submitted");
    await act(id, { do: "requested" });
    await act(id, { do: "proposal" }, [pdf()]);
    await act(id, { do: "final" });
    await act(id, { do: "paid", on: svc.istDay(), amount: 15000, mode: "online", mail: false });
    expect(await stageOf(id)).toBe("li_medicals");
    await act(id, { do: "medical", need: false, status: "pending", mail: false });
    expect(await stageOf(id)).toBe("li_decision");
    await act(id, { do: "policy", no: "HL/9", startOn: svc.istDay(), termYears: 30, frequency: "annual", checks: [], mail: false }, [pdf()]);
    expect(await stageOf(id)).toBe("li_post_issue");
    const view = await act(id, { do: "policy_sent", mail: false });
    expect([view.next.step, view.process.policy!.no]).toEqual(["", "HL/9"]);
  }, 60_000);

  it("a revised quotation is a new version; one turned down can be opened again", async () => {
    const id = await approved();
    let view = await svc.quotationAct(rm, id, { do: "revise" });
    expect([view.quotation!.version, view.approved, view.quotation!.earlier.length, await stageOf(id)]).toEqual([2, false, 1, "gi_quotation"]);
    await expect(svc.act(rm, id, { do: "requested" })).rejects.toThrow(/not picked/);
    view = await svc.quotationAct(rm, id, { do: "reject", reason: "Premium too high" });
    expect(view.quotation).toMatchObject({ version: 2, status: "rejected", reason: "Premium too high" });
    const row = (await tx((t) => quo.loadQuotationRows(t, owner, true))).find((r) => r.opportunityId === id)!;
    expect([row.version, row.rejected]).toEqual([2, "Premium too high"]);
    view = await svc.quotationAct(rm, id, { do: "reopen" });
    expect([view.quotation!.version, view.quotation!.status]).toEqual([2, "draft"]);
  }, 60_000);

  it("a PAN another client has is left for a person", async () => {
    await tx((t) => t.execute(sql`UPDATE investors SET pan = NULL WHERE id = ${C}::uuid`));
    await tx((t) => t.execute(sql`UPDATE investors SET pan = 'ABCDE1234F' WHERE id = ${TWIN}::uuid`));
    const id = await approved(), { url } = await cf.formAct(rm, id, { do: "create", formKey: "health-individual", mail: false });
    await fill(url!);
    const view = await tx((t) => svc.loadIssuance(t, rm, id));
    expect(view.form!.conflicts.map((c) => c.map)).toContain("pan");
    expect((await q(sql`SELECT pan FROM investors WHERE id = ${C}::uuid`))[0].pan).toBeNull();
    await expect(cf.formAct(rm, id, { do: "apply", maps: ["pan"] })).rejects.toThrow(/client's own page/);
  }, 60_000);

  it("refuses what is not theirs, and a file this form did not ask for", async () => {
    const id = await approved();
    await expect(svc.act(who(OTHER, "rm"), id, { do: "requested" })).rejects.toMatchObject({ status: 404 });
    await expect(svc.act(rm, id, { do: "proposal" }, [{ name: "a.pdf", bytes: Buffer.from("MZ not a pdf") }])).rejects.toThrow();
    const { url } = await cf.formAct(rm, id, { do: "create", formKey: "travel", mail: false });
    await expect(cf.submitPublicForm(token(url!), {}, [{ k: "nope", ...pdf() }], true, headers)).rejects.toThrow(/does not belong/);
    await expect(cf.submitPublicForm(token(url!), {}, [], false, headers)).rejects.toThrow();
    await expect(cf.submitPublicForm(token(url!), {}, [], true, headers)).rejects.toBeInstanceOf(cf.FormProblems);
    // A newer form, or the switch going off, ends the old link.
    await cf.formAct(rm, id, { do: "create", formKey: "generic", mail: false });
    expect((await cf.openPublicForm(token(url!))).state).toBe("gone");
    flags.on = false;
    expect(await cf.openPublicForm(token(url!))).toMatchObject({ state: "gone", firm: "" });
    expect(await scan.runIssuanceScan(T)).toEqual({ sent: 0, told: 0 });
  }, 60_000);

  it("reminds once, and sends on its own only what the owner switched on, from then on", async () => {
    const early = await approved();
    expect(await scan.sendIssuanceMails(T)).toBe(0);
    await tx((t) => svc.saveIssuanceSettings(t, owner, { autoForm: true, autoInsurer: true, linkDays: 10 }));
    await new Promise((r) => setTimeout(r, 20));
    expect(await scan.sendIssuanceMails(T)).toBe(0);
    const id = await approved();
    mails.length = 0;
    expect([await scan.sendIssuanceMails(T), await scan.sendIssuanceMails(T)]).toEqual([1, 0]);
    expect(mails.map((m) => m.recipient)).toEqual(["asha@x.test"]);
    // Filled: the insurer has no address here, so the owner is told, once.
    const [{ token_enc }] = await q(sql`SELECT token_enc FROM insurance_client_forms WHERE opportunity_id = ${id}::uuid AND status <> 'cancelled'`);
    const { decrypt } = await import("@/lib/crypto");
    await tx((t) => t.execute(sql`UPDATE investors SET pan = NULL WHERE id = ${TWIN}::uuid`));
    await fill(`/x/${decrypt(token_enc)}`, { mobile: "9000000000", email: "asha@x.test" });
    await tx((t) => t.execute(sql`UPDATE insurance_client_forms SET conflicts = '[]'::jsonb WHERE opportunity_id = ${id}::uuid`));
    expect([await scan.sendIssuanceMails(T), await scan.sendIssuanceMails(T)]).toEqual([0, 0]);
    const told = async () => (await q(sql`SELECT title, body FROM notifications WHERE tenant_id = ${T}::uuid AND kind = 'insurance_issuance.not_sent'`));
    expect(await told()).toMatchObject([{ body: "There is no email address for Star Health." }]);

    await tx((t) => t.execute(sql`UPDATE blueprint_stage_history SET entered_at = entered_at - interval '4 days' WHERE subject_id = ${early}::uuid`));
    const count = async () => Number((await q(sql`SELECT count(*) AS n FROM notifications WHERE tenant_id = ${T}::uuid AND kind = 'insurance_issuance.wait' AND link_url LIKE ${`%${early}`}`))[0].n);
    await scan.remindIssuance(T);
    expect(await count()).toBe(1);
    await scan.remindIssuance(T);
    expect(await count()).toBe(1);
    expect((await q(sql`SELECT count(*) AS n FROM tasks WHERE tenant_id = ${T}::uuid AND title ILIKE '%insurer%'`))[0].n).toBe("0");
  }, 90_000);

  it("mails the client one reminder after three empty days, in working hours, only when switched on", async () => {
    flags.on = true;
    const id = await approved();
    await cf.formAct(rm, id, { do: "create", formKey: "generic", mail: false });
    await tx((t) => t.execute(sql`UPDATE insurance_client_forms SET status = 'sent', sent_to = 'asha@x.test', sent_at = now() - interval '4 days', created_at = now() - interval '4 days', reminded_at = NULL WHERE opportunity_id = ${id}::uuid AND status <> 'cancelled'`));
    await tx((t) => svc.saveIssuanceSettings(t, owner, { autoForm: false, autoInsurer: false, linkDays: 10 }));
    expect(await scan.sendIssuanceMails(T, true)).toBe(0);
    await tx((t) => svc.saveIssuanceSettings(t, owner, { autoForm: false, autoInsurer: false, autoRemind: true, linkDays: 10 }));
    // Sent before it was switched on: left alone.
    expect(await scan.sendIssuanceMails(T, true)).toBe(0);
    await tx((t) => t.execute(sql`UPDATE insurance_issuance_settings SET auto_remind_since = now() - interval '9 days' WHERE tenant_id = ${T}::uuid`));
    mails.length = 0;
    expect([await scan.sendIssuanceMails(T, false), await scan.sendIssuanceMails(T, true), await scan.sendIssuanceMails(T, true)]).toEqual([0, 1, 0]);
    expect(mails.map((m) => m.recipient)).toEqual(["asha@x.test"]);
  }, 60_000);
});
