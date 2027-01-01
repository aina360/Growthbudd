/** Insurance mails (Settings → Insurance mails): what goes, to whom, from whose mailbox, once, and never for old records. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import type { SessionUser } from "@/lib/auth/session";
import { claimMark, endsTrip, mailHours, MAIL_ITEMS, notSentReason, papersOf, senderFor, startsTrip } from "@/lib/insurance/mails/core";
import { INSURANCE_MAIL_TEMPLATES } from "@/lib/insurance/mails/templates";
import { getStarterTemplate } from "@/lib/templates/starters";
import { addDays, istToday } from "@/lib/insurance/rfq/renewal-core";
import { formatDate } from "@/lib/format";
import { renderEmailHtml } from "@/lib/email-designer/render";
import type { EmailDesignerBody } from "@/lib/email-designer/types";

type Mail = { recipient: string; cc?: string[]; rendered: { subject: string; text: string; html?: string }; fromOverride?: string; fromNameOverride?: string };
const mail = vi.hoisted(() => ({ sent: [] as unknown[], refuse: "", noBox: "" }));
vi.mock("@/lib/comms/adapters/resend", () => ({
  emailAdapter: { send: async (a: { recipient: string }) => { if (a.recipient === mail.refuse) throw new Error("mailbox full"); mail.sent.push(a); return { externalId: crypto.randomUUID(), status: "sent" }; } },
}));
vi.mock("@/lib/comms/sender", () => ({
  resolveEmailSender: async (_tx: unknown, _t: string, id?: string) => (id === mail.noBox ? { source: "resend" } : { smtp: { host: "h", port: 1, secure: true, user: `${id}@box.test`, pass: "" }, source: "user-mailbox", fromName: "Mail test firm" }),
}));
const flags = vi.hoisted(() => ({ on: true }));
vi.mock("@/lib/auth/license", async (load) => ({
  ...(await load<typeof import("@/lib/auth/license")>()),
  loadTenantLicense: async () => ({ featureFlags: flags.on ? { insuranceMails: true } : {} }),
}));

describe("the list of insurance mails", () => {
  it("says in words why a mail did not go", () => {
    expect(["skipped_consent", "mailbox full", "Failed query: update x", null].map(notSentReason)).toEqual(["the client has opted out of email", "mailbox full", "it could not be recorded", null]);
  });
  it("has wording for every mail to a client, using only fields it is given", () => {
    const mails = MAIL_ITEMS.filter((m) => m.kind === "mail").map((m) => m.key);
    expect(INSURANCE_MAIL_TEMPLATES.map((t) => t.key).sort()).toEqual([...mails].sort());
    for (const key of mails) {
      const t = getStarterTemplate(key)!, given = new Set(t.variables.map((v) => v.key));
      const used = [...JSON.stringify(t.body).matchAll(/\{\{([\w.]+)\}\}/g)].map((m) => m[1]).filter((k) => !k.startsWith("tenant."));
      expect(used.filter((k) => !given.has(k)), key).toEqual([]);
      expect([...given].filter((k) => !used.includes(k)), key).toEqual([]);
    }
  });
  it("reads the papers one by one, and knows a trip from a yearly policy", () => {
    expect(papersOf("Reports (lab, X-ray), Final bill;\nPAN card\r\n , ")).toEqual(["Reports (lab, X-ray)", "Final bill", "PAN card"]);
    const t = (type: string, end: string, typed = false) => ({ start: "2026-12-31", end, type, typed });
    const cases = [t("single", "2027-01-20"), t("", "2027-01-20"), t("", "2027-12-30"), t("Annual Multi Trip", "2027-12-30"), t("multi", "2027-12-30", true), t("student", "2027-12-30"), t("", "")];
    expect(cases.map(startsTrip)).toEqual([true, true, false, false, true, true, false]);
    expect(cases.map(endsTrip)).toEqual([true, true, false, false, false, false, false]);
  });
  it("previews an insurance mail under the insurance name, and any other under the firm's", () => {
    const firm = { displayName: "Funds Firm", arn: "123456", insurance: { displayName: "Test Assurance", arn: null } };
    const shown = (key: string) => renderEmailHtml(getStarterTemplate(key)!.body as EmailDesignerBody, { variables: {}, tenant: firm });
    expect(shown("ins_quote_chosen")).toContain("Test Assurance"); expect(shown("ins_quote_chosen")).not.toMatch(/Funds Firm|ARN|Mutual Fund/i);
    const body = { ...(getStarterTemplate("ins_quote_chosen")!.body as EmailDesignerBody) };
    expect(renderEmailHtml({ ...body, footer: { ...body.footer!, about: undefined } }, { variables: {}, tenant: firm })).toMatch(/Funds Firm[\s\S]*ARN/);
  });
  it("goes in India's working hours only", () => {
    expect(["03:29", "03:30", "14:29", "14:30"].map((t) => mailHours(new Date(`2026-12-31T${t}:00Z`)))).toEqual([false, true, true, false]);
  });
  it("marks a claim at 30, 60 and 90 days", () => {
    expect([0, 29, 30, 59, 60, 90, 400].map(claimMark)).toEqual([null, null, 30, 30, 60, 90, 90]);
  });
  it("leaves from the line's own sender, else the person looking after it", () => {
    const s = { personalSender: "P", commercialSender: null, copyTo: null };
    expect([senderFor("personal", "o", s), senderFor("commercial", "o", s), senderFor("unclassified", null, s)]).toEqual(["P", "o", null]);
  });
});

const TEST_DB = process.env.TEST_DATABASE_URL;
describe.skipIf(!TEST_DB)("insurance mails on a database", () => {
  const u = () => crypto.randomUUID();
  const T = u(), OWNER = u(), RM = u(), COMM = u(), ASHA = u(), LATE = u(), NOMAIL = u();
  const today = istToday(), NOON = new Date(`${today}T06:30:00Z`);
  const session = { userId: OWNER, tenantId: T, branchId: null, roles: ["owner"], email: "a@x.test", name: "A" } as unknown as SessionUser;
  let db: typeof import("@/db/client"), svc: typeof import("@/lib/insurance/mails/service"), scan: typeof import("@/lib/insurance/mails/scan");
  const run = <R>(fn: (tx: any) => Promise<R>) => db.withTenant(T, fn);
  const all = async (q: ReturnType<typeof sql>) => (await run<{ rows: unknown[] }>((tx) => tx.execute(q))).rows as Array<Record<string, any>>;
  const on = (key: string) => all(sql`INSERT INTO insurance_mail_switches (tenant_id, key, on_since) VALUES (${T}::uuid, ${key}, now() - interval '5 days') ON CONFLICT (tenant_id, key) DO UPDATE SET on_since = excluded.on_since`);
  const off = () => all(sql`UPDATE insurance_mail_switches SET on_since = NULL WHERE tenant_id = ${T}::uuid`);
  const go = async (now = NOON) => { mail.sent = []; const r = await scan.runInsuranceMails(T, now); return { ...r, mails: mail.sent as Mail[] }; };
  const logged = async (key: string) => (await all(sql`SELECT status, reason FROM insurance_mail_log WHERE tenant_id = ${T}::uuid AND key = ${key} ORDER BY created_at`));

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB; process.env.APP_DATABASE_URL = TEST_DB; process.env.NEXT_PUBLIC_APP_URL = "https://crm.test";
    db = await import("@/db/client"); svc = await import("@/lib/insurance/mails/service"); scan = await import("@/lib/insurance/mails/scan");
    await run(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.is_platform_admin', 'true', true)`);
      await tx.execute(sql`INSERT INTO tenants (id, display_name, legal_name, arn) VALUES (${T}::uuid, 'Mail test firm', 'Mail test firm', ${String(Date.now()).slice(-9)})`);
      for (const [id, role, name] of [[OWNER, "owner", "Owner"], [RM, "rm", "Ravi"], [COMM, "insurance_team", "Nisha"]]) {
        await tx.execute(sql`INSERT INTO users (id, tenant_id, email, name, roles, status) VALUES (${id}::uuid, ${T}::uuid, ${`${id}@x.test`}, ${name}, ARRAY[${role}]::text[], 'active')`);
      }
      const client = (id: string, name: string, email: string | null, died: string | null) => tx.execute(sql`
        INSERT INTO investors (id, tenant_id, name, email, rm_id, date_of_demise) VALUES (${id}::uuid, ${T}::uuid, ${name}, ${email}, ${RM}::uuid, ${died}::date)`);
      await client(ASHA, "Asha", "asha@c.test", null); await client(LATE, "Late", "late@c.test", "2026-01-01"); await client(NOMAIL, "Nomail", null, null);
    });
  }, 60_000);
  const policy = async (no: string, days: number, o: { type?: string; client?: string; freq?: string; details?: object; status?: string } = {}) => {
    const id = u();
    await all(sql`INSERT INTO insurance_policies (id, tenant_id, investor_id, policy_number, insurer, plan_name, policy_type, annual_premium, premium_frequency, next_premium_due_date, status, details)
      VALUES (${id}::uuid, ${T}::uuid, ${o.client ?? ASHA}::uuid, ${no}, 'Bajaj', 'x', ${o.type ?? "motor"}, 5000, ${o.freq ?? "annual"}, ${addDays(today, days)}::date, ${o.status ?? "active"}, ${JSON.stringify(o.details ?? {})}::jsonb)`);
    return id;
  };
  const claim = async (no: string, o: { status?: string; days?: number; details?: object; fresh?: boolean; client?: string } = {}) => {
    const id = u(), saved = o.fresh ? "1 minute" : "2 hours";
    await all(sql`INSERT INTO insurance_claims (id, tenant_id, investor_id, policy_number, insurer, proposer_name, claim_status, intimation_date, settled_amount, settlement_date, rm_id, details, created_at, updated_at)
      VALUES (${id}::uuid, ${T}::uuid, ${o.client ?? ASHA}::uuid, 'P1', 'Star', 'Asha', ${o.status ?? "claim_intimated"}, ${addDays(today, -(o.days ?? 1))}::date, 25000, ${today}::date, ${RM}::uuid,
              ${JSON.stringify({ ...(no ? { claimNo: no } : {}), ...o.details })}::jsonb, now() - ${saved}::interval, now() - ${saved}::interval)`);
    return id;
  };
  const changed = (id: string, from: string, to: string, ago = "1 hour") => all(sql`
    INSERT INTO audit_log (id, tenant_id, actor_type, action, entity_type, entity_id, before, after, at)
    VALUES (gen_random_uuid(), ${T}::uuid, 'user', 'insurance_claim.update', 'insurance_claim', ${id}::uuid, ${JSON.stringify({ claimStatus: from })}::jsonb, ${JSON.stringify({ claimStatus: to })}::jsonb, now() - ${ago}::interval)`);
  afterAll(async () => {
    if (!db) return;
    await run(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.is_platform_admin', 'true', true)`);
      for (const t of ["insurance_mail_log", "insurance_mail_switches", "insurance_mail_settings", "notifications", "communications", "consents", "insurance_claim_process", "insurance_claims", "insurance_policies", "insurance_issuance_settings", "insurance_rfqs", "blueprint_stage_history", "blueprint_instances", "client_opportunities", "audit_log"]) {
        try { await tx.transaction((sp: any) => sp.execute(sql`DELETE FROM ${sql.identifier(t)} WHERE tenant_id = ${T}::uuid`)); } catch { /* another table still points at it */ }
      }
    });
  }, 60_000);

  it("starts off, and a switch keeps the moment it was turned on", async () => {
    await policy("OFF", 30);
    expect((await go()).mails).toEqual([]);
    await run((tx) => svc.setSwitch(tx, session, "ins_renewal_due", true));
    const first = (await run((tx) => svc.loadSwitches(tx, T))).get("ins_renewal_due")!.onSince;
    await run((tx) => svc.setSwitch(tx, session, "ins_renewal_due", true));
    const page = await run((tx) => svc.loadMailPage(tx, T));
    expect(page.state("ins_renewal_due")).toMatchObject({ on: true, since: first!.toISOString(), by: "Owner" });
    expect(page.state("ins_renewal_due").templateId).toBeTruthy();
    expect(page.state("ins_claim_settled")).toMatchObject({ on: false, templateId: null });
    await run((tx) => svc.setSwitch(tx, session, "ins_renewal_due", false));
    expect((await run((tx) => svc.loadSwitches(tx, T))).get("ins_renewal_due")!.onSince).toBeNull();
    await expect(run((tx) => svc.setSwitch(tx, session, "nothing", true))).rejects.toThrow("Unknown mail");
    await all(sql`DELETE FROM insurance_policies WHERE tenant_id = ${T}::uuid`);
  }, 60_000);

  it("mails a renewal 30 days before, once, from the line's sender with the office copy", async () => {
    await run((tx) => svc.saveSettings(tx, session, { personalSender: null, commercialSender: COMM, copyTo: "office@firm.test" }));
    await on("ins_renewal_due");
    await policy("HEALTH-1", 30, { type: "health", details: { wcaId: "7" } });
    await policy("FIRE-1", 28, { type: "fire" });
    // Not these: before the switch, too early, life, monthly, not renewable, held through someone else, the client has died, no email, cancelled.
    await policy("X", 20); await policy("X", 31); await policy("X", 30, { type: "term" }); await policy("X", 30, { freq: "monthly" }); await policy("X", 30, { details: { renewable: "No" } }); await policy("X", 30, { details: { withUs: "No" } });
    await policy("X", 30, { client: LATE }); await policy("X", 30, { client: NOMAIL }); await policy("X", 30, { status: "cancelled" });
    const r = await go();
    expect(r).toMatchObject({ sent: 2, failed: 0, held: 0 });
    const health = r.mails.find((m) => m.rendered.subject.includes("HEALTH-1"))!, fire = r.mails.find((m) => m.rendered.subject.includes("FIRE-1"))!;
    expect(health).toMatchObject({ recipient: "asha@c.test", cc: ["office@firm.test"], fromOverride: `${RM}@box.test`, rendered: { subject: `Your policy HEALTH-1 expires on ${formatDate(addDays(today, 30))}` } });
    expect(health.rendered.text).toContain("Dear Asha,"); expect(health.rendered.text).toContain("Ravi"); expect(health.rendered.text).not.toMatch(/\{\{|undefined|null/);
    expect(health.rendered.text).toContain("Insurance is the subject matter of solicitation"); expect(health.rendered.text).not.toMatch(/mutual fund|ARN-/i);
    expect(fire.fromOverride).toBe(`${COMM}@box.test`); expect(fire.rendered.text).toContain("Nisha");
    expect((await go()).mails).toEqual([]);
    // Next year's due date is a new renewal.
    await all(sql`UPDATE insurance_policies SET next_premium_due_date = ${addDays(today, 29)}::date WHERE tenant_id = ${T}::uuid AND policy_number = 'HEALTH-1'`);
    expect((await go()).sent).toBe(1);
  }, 60_000);

  it("holds a mail with no mailbox, records one that fails, and sends nothing at night or without the firm's switch", async () => {
    await policy("HELD", 30, { type: "health" });
    mail.noBox = RM; expect(await go()).toMatchObject({ sent: 0, held: 1 }); mail.noBox = "";
    expect((await go(new Date(`${today}T18:00:00Z`))).mails).toEqual([]);
    flags.on = false; expect((await go()).mails).toEqual([]); flags.on = true;
    mail.refuse = "asha@c.test"; expect(await go()).toMatchObject({ sent: 0, failed: 1 }); mail.refuse = "";
    expect((await go()).mails).toEqual([]);
    expect((await logged("ins_renewal_due")).at(-1)).toMatchObject({ status: "failed", reason: expect.stringContaining("mailbox full") });
    expect((await run((tx) => svc.loadMailPage(tx, T))).state("ins_renewal_due")).toMatchObject({ sent: 3, notSent: 1 });
    await off();
  }, 60_000);

  it("tells the client about a new claim once it has its number, never about one brought in", async () => {
    await run((tx) => svc.setSwitch(tx, session, "ins_claim_registered", true)); await on("ins_claim_registered");
    await claim("C-100"); await claim(""); await claim("C-OLD", { details: { wcaId: "9" } }); await claim("C-NOW", { fresh: true }); await claim("C-DONE", { status: "settled_fully" }); await claim("C-LATE", { client: LATE });
    const r = await go();
    expect(r.mails.map((m) => m.rendered.subject)).toEqual(["Your claim is registered: C-100"]);
    expect(r.mails[0].rendered.text).toContain("Star");
    expect((await go()).mails).toEqual([]);
    await off();
  }, 60_000);

  it("tells the client a claim is settled only when someone settles it here", async () => {
    await run((tx) => svc.setSwitch(tx, session, "ins_claim_settled", true)); await on("ins_claim_settled");
    const now = await claim("S-1", { status: "settled_fully", details: { wcaId: "10" } }), edited = await claim("S-2", { status: "settled_fully" }), before = await claim("S-3", { status: "settled_partially" });
    await changed(now, "under_process", "settled_fully"); await changed(edited, "settled_fully", "settled_fully"); await changed(before, "query", "settled_partially", "9 days");
    const r = await go();
    expect(r.mails.map((m) => m.rendered.subject)).toEqual(["Your claim S-1 is settled"]);
    expect(r.mails[0].rendered.text).toContain("25,000");
    expect((await go()).mails).toEqual([]);
    await off();
  }, 60_000);

  it("tells the client about a policy typed in here, not one from an opportunity, a file or years ago", async () => {
    await run((tx) => svc.setSwitch(tx, session, "ins_policy_issued", true)); await on("ins_policy_issued");
    const typed = async (no: string, o: { ago?: number; details?: object; status?: string; client?: string; fresh?: boolean; file?: boolean } = {}) => {
      const id = await policy(no, 360, o), saved = o.fresh ? "1 minute" : "2 hours";
      await all(sql`UPDATE insurance_policies SET policy_start_date = ${addDays(today, -(o.ago ?? 2))}::date, created_at = now() - ${saved}::interval, updated_at = now() - ${saved}::interval WHERE id = ${id}::uuid`);
      if (!o.file) await all(sql`INSERT INTO audit_log (id, tenant_id, actor_type, action, entity_type, entity_id, at) VALUES (gen_random_uuid(), ${T}::uuid, 'user', 'insurance.create', 'insurance_policy', ${id}::uuid, now())`);
    };
    await typed("N-1");
    await typed("N-OPP", { details: { opportunityId: "1" } }); await typed("N-WCA", { details: { wcaId: "1" } }); await typed("N-FILE", { file: true }); await typed("N-OLD", { ago: 60 });
    await typed("N-NOW", { fresh: true }); await typed("N-PROP", { status: "proposed" }); await typed("N-ELSE", { details: { withUs: "No" } }); await typed("", {}); await typed("N-LATE", { client: LATE });
    const r = await go();
    expect(r.mails.map((m) => m.rendered.subject)).toEqual(["Your policy N-1 is issued"]);
    expect(r.mails[0].rendered.text).toContain("Bajaj"); expect(r.mails[0].rendered.text).not.toMatch(/\{\{|undefined|null/);
    expect((await go()).mails).toEqual([]);
    await off();
  }, 60_000);

  it("reminds the client of a claim's papers every 3 days, 5 times, and starts again for a new list", async () => {
    await all(sql`DELETE FROM insurance_claims WHERE tenant_id = ${T}::uuid`);
    await run((tx) => svc.setSwitch(tx, session, "ins_claim_papers", true)); await on("ins_claim_papers");
    const papers = (pendingDocuments: string, o: object = {}) => ({ details: { pendingDocuments, ...o } });
    const id = await claim("D-1", papers("Discharge summary, Final bill"));
    // Not these: nothing named, closed, brought in and not touched since, just saved.
    await claim("D-2", papers("NIL")); await claim("D-3", { ...papers("PAN card"), status: "rejected" }); await claim("D-5", { ...papers("PAN card"), fresh: true });
    const old = await claim("D-4", papers("PAN card", { wcaId: "11" }));
    const r = await go();
    expect(r.mails.map((m) => m.rendered.subject)).toEqual(["Papers still needed for your claim D-1"]);
    expect(r.mails[0].rendered.text).toMatch(/• Discharge summary\s*\n\s*• Final bill/);
    expect((await go()).mails).toEqual([]);
    const later = (days: number) => all(sql`UPDATE insurance_mail_log SET created_at = created_at - make_interval(days => ${days}::int) WHERE tenant_id = ${T}::uuid AND key = 'ins_claim_papers'`);
    await later(2); expect((await go()).sent).toBe(0);
    let n = 1; for (let i = 0; i < 6; i++) { await later(3); n += (await go()).sent; }
    expect(n).toBe(5);
    await all(sql`UPDATE insurance_claims SET details = details || '{"pendingDocuments":"PAN card"}'::jsonb WHERE id = ${id}::uuid`);
    expect((await go()).mails[0].rendered.text).toContain("• PAN card");
    // Someone saves the old claim here with its papers: now it counts. An insurer's query from today waits, as the team tells the client of it.
    await all(sql`INSERT INTO audit_log (id, tenant_id, actor_type, action, entity_type, entity_id, after, at) VALUES (gen_random_uuid(), ${T}::uuid, 'user', 'insurance_claim.update', 'insurance_claim', ${old}::uuid, '{"details":{"pendingDocuments":"PAN card"}}'::jsonb, now())`);
    const query = (day: number, replied = "") => all(sql`INSERT INTO insurance_claim_process (claim_id, tenant_id, route, process) VALUES (${old}::uuid, ${T}::uuid, 'reimbursement', ${JSON.stringify({ queries: [{ id: "q", at: `${addDays(today, day)} 10:00`, documents: "PAN card", ...(replied ? { repliedAt: replied } : {}) }] })}::jsonb)
      ON CONFLICT (claim_id) DO UPDATE SET process = excluded.process`);
    await query(-1); expect((await go()).mails).toEqual([]);
    await query(-3); expect((await go()).mails.map((m) => m.rendered.subject)).toEqual(["Papers still needed for your claim D-4"]);
    await off();
  }, 60_000);

  it("writes the day before a trip and the day after it, once each", async () => {
    await all(sql`DELETE FROM insurance_policies WHERE tenant_id = ${T}::uuid`);
    for (const k of ["ins_trip_start", "ins_trip_end"]) { await run((tx) => svc.setSwitch(tx, session, k, true)); await on(k); }
    const trip = (no: string, from: number, to: number, o: { details?: object; status?: string; type?: string } = {}) =>
      policy(no, to, { type: "travel", ...o }).then((id) => all(sql`UPDATE insurance_policies SET policy_start_date = ${addDays(today, from)}::date WHERE id = ${id}::uuid`));
    await trip("GO", 1, 15, { details: { wcaId: "21" } }); await trip("BACK", -10, -1, { status: "matured" });
    // Typed trip dates come before the policy's own; the yearly policy's end is nobody's return.
    await trip("YEAR", -90, 275, { details: { tripType: "multi", tripStart: addDays(today, 1), tripEnd: addDays(today, 9) } });
    await trip("X", 5, 20); await trip("X", 1, 366); await trip("X", -366, -1); await trip("X", -30, -9); await trip("X", 1, 15, { status: "cancelled" }); await trip("X", 1, 15, { type: "health" }); await trip("", 1, 15);
    const r = await go();
    expect(r.mails.map((m) => m.rendered.subject).sort()).toEqual(["Have a safe trip: your travel policy GO", "Have a safe trip: your travel policy YEAR", "Welcome back, Asha"]);
    expect(r.mails.find((m) => m.rendered.subject.endsWith("GO"))!.rendered.text).toContain(`${formatDate(addDays(today, 1))}`);
    for (const m of r.mails) expect(m.rendered.text).not.toMatch(/\{\{|undefined|null|mutual fund|ARN-/i);
    expect((await go()).mails).toEqual([]);
    await off();
  }, 60_000);

  it("puts the insurance line, not the mutual fund one, under a mail written on an insurance screen", async () => {
    const { composeAndSendEmail } = await import("@/lib/comms/compose");
    const send = async (about?: "insurance") => { mail.sent = []; await run((tx) => composeAndSendEmail(tx, { tenantId: T, subject: "Hello", body: "Dear Asha", category: "transactional", recipient: "asha@c.test", recipientName: "Asha", investorId: ASHA, actorUserId: RM, about })); return (mail.sent as Mail[])[0].rendered.text; };
    const ins = await send("insurance"), mf = await send();
    expect(ins).toContain("Insurance is the subject matter of solicitation"); expect(ins).toContain("Mail test firm"); expect(ins).not.toMatch(/mutual fund|ARN-/i);
    expect(mf).toContain("Mutual fund investments are subject to market risks"); expect(mf).toContain("ARN-");
  }, 60_000);

  // An opportunity with a request for quotation and one insurer's quote on it.
  const quoted = async (no: string, o: { email?: string | null; status?: string; premium?: number | null; ago?: string; old?: boolean; client?: string; type?: string; product?: string } = {}) => {
    const opp = u(), rfq = u(), quote = u(), at = o.ago ?? "2 hours";
    await run(async (tx) => {
      await tx.execute(sql`INSERT INTO client_opportunities (id, tenant_id, investor_id, product, pipeline, status, owner_id) VALUES (${opp}::uuid, ${T}::uuid, ${o.client ?? ASHA}::uuid, ${o.product ?? "health_insurance"}, 'insurance', 'open', ${RM}::uuid)`);
      await tx.execute(sql`INSERT INTO insurance_rfqs (id, tenant_id, opportunity_id, rfq_no, policy_type, source_ref) VALUES (${rfq}::uuid, ${T}::uuid, ${opp}::uuid, ${no}, ${o.type ?? "health"}, ${o.old ? `wca:${no}` : null})`);
      await tx.execute(sql`INSERT INTO insurance_rfq_quotes (id, tenant_id, rfq_id, insurer, email, status, premium, replied_at, updated_at)
        VALUES (${quote}::uuid, ${T}::uuid, ${rfq}::uuid, 'Star Health', ${o.email === undefined ? "desk@star.test, two@star.test" : o.email}, ${o.status ?? "quoted"}, ${o.premium === undefined ? 12500 : o.premium}, now() - ${at}::interval, now() - ${at}::interval)`);
    });
    return opp;
  };
  const BP = u();
  const chooses = (opp: string, insurer: string, o: { stage?: string; ago?: string; premium?: number | null; key?: string } = {}) => run(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.is_platform_admin', 'true', true)`);
    await tx.execute(sql`INSERT INTO blueprint_definitions (id, tenant_id, module_name, blueprint_name) VALUES (${BP}::uuid, ${T}::uuid, 'opportunities', 'Mail test') ON CONFLICT DO NOTHING`);
    const stage = o.stage ?? "gi_boe", [i] = (await tx.execute(sql`SELECT id FROM blueprint_instances WHERE tenant_id = ${T}::uuid AND subject_id = ${opp}::uuid`)).rows as Array<{ id: string }>, id = i?.id ?? u();
    if (!i) await tx.execute(sql`INSERT INTO blueprint_instances (id, tenant_id, blueprint_id, subject_type, subject_id, current_stage_key) VALUES (${id}::uuid, ${T}::uuid, ${BP}::uuid, 'opportunity', ${opp}::uuid, ${stage})`);
    await tx.execute(sql`INSERT INTO blueprint_stage_history (tenant_id, subject_type, subject_id, instance_id, stage_key, entered_at) VALUES (${T}::uuid, 'opportunity', ${opp}::uuid, ${id}::uuid, ${stage}, now() - ${o.ago ?? "1 hour"}::interval)`);
    await tx.execute(sql`UPDATE client_opportunities SET step_details = ${JSON.stringify({ [o.key ?? "gi_review"]: { chosen: { insurer, premium: o.premium === undefined ? 12500 : o.premium } } })}::jsonb WHERE id = ${opp}::uuid`);
  });

  it("thanks an insurer for its quote once, at the desk's own addresses, with nothing for the client in it", async () => {
    await run((tx) => svc.setSwitch(tx, session, "ins_quote_thanks", true)); await on("ins_quote_thanks");
    await quoted("RFQ-1");
    // Not these: declined, no premium, no address, before the switch, brought in from the old CRM, just typed.
    await quoted("X1", { status: "declined" }); await quoted("X2", { premium: null }); await quoted("X3", { email: null }); await quoted("X4", { ago: "9 days" }); await quoted("X5", { old: true }); await quoted("X6", { ago: "1 minute" });
    const r = await go();
    expect(r.mails.map((m) => m.rendered.subject)).toEqual(["Quote received: Asha (RFQ-1)"]);
    expect(r.mails[0]).toMatchObject({ recipient: "desk@star.test", cc: ["two@star.test", "office@firm.test"] });
    expect(r.mails[0].rendered.text).toContain("Dear Star Health team,"); expect(r.mails[0].rendered.text).toContain("12,500"); expect(r.mails[0].rendered.text).not.toMatch(/\{\{|undefined|null|unsubscribe|mutual fund|ARN-/i);
    expect((await go()).mails).toEqual([]);
    await off();
  }, 60_000);

  it("confirms the quote the client chose, and again only when they change the insurer", async () => {
    await run((tx) => svc.setSwitch(tx, session, "ins_quote_chosen", true)); await on("ins_quote_chosen");
    const a = await quoted("RFQ-2"); await chooses(a, "Star Health");
    const life = await quoted("RFQ-3", { type: "term", product: "life_insurance" }); await chooses(life, "LIC", { stage: "li_submitted", key: "li_quotation" });
    // Not these: still being quoted, chosen before the switch, just chosen, brought in, no premium.
    const still = await quoted("X7"); await chooses(still, "Star Health", { stage: "gi_review" }); await chooses(await quoted("X8"), "Star Health", { ago: "9 days" }); await chooses(await quoted("X9"), "Star Health", { ago: "1 minute" });
    await chooses(await quoted("X10", { old: true }), "Star Health"); await chooses(await quoted("X11"), "Star Health", { premium: null }); await chooses(await quoted("X12", { client: NOMAIL }), "Star Health");
    const r = await go();
    expect(r.mails.map((m) => m.rendered.subject.split(" for ")[0]).sort()).toEqual(["Confirmed: LIC", "Confirmed: Star Health"]);
    for (const m of r.mails) { expect(m.recipient).toBe("asha@c.test"); expect(m.rendered.text).toContain("12,500"); expect(m.rendered.text).not.toMatch(/\{\{|undefined|null|mutual fund|ARN-/i); }
    expect((await go()).mails).toEqual([]);
    await chooses(a, "Care Health", { ago: "30 minutes" });
    expect((await go()).mails.map((m) => m.rendered.subject.split(" for ")[0])).toEqual(["Confirmed: Care Health"]);
    await off();
  }, 60_000);

  it("sends insurance under the firm's insurance name, and leaves mutual fund mails as they are", async () => {
    const { composeAndSendEmail } = await import("@/lib/comms/compose"), { insuranceSender, loadInsuranceBrand } = await import("@/lib/insurance/brand");
    const write = async (about?: "insurance") => {
      mail.sent = []; await run((tx) => composeAndSendEmail(tx, { tenantId: T, subject: "Hello", body: "Dear Asha", category: "transactional", recipient: "asha@c.test", recipientName: "Asha", investorId: ASHA, actorUserId: RM, about }));
      const m = (mail.sent as Mail[])[0]; return { from: m.fromNameOverride, all: `${m.rendered.html}\n${m.rendered.text}` };
    };
    const head = (v: object) => all(sql`INSERT INTO insurance_issuance_settings (tenant_id, letterhead) VALUES (${T}::uuid, ${JSON.stringify(v)}::jsonb) ON CONFLICT (tenant_id) DO UPDATE SET letterhead = excluded.letterhead`);
    await all(sql`UPDATE tenants SET logo_url = 'https://firm.test/funds-logo.png', website = 'https://funds.test' WHERE id = ${T}::uuid`);
    await head({ name: "Test Assurance" });
    const own = await write("insurance"), funds = await write();
    expect(own.from).toBe("Test Assurance"); expect(own.all).toContain("Test Assurance"); expect(own.all).not.toMatch(/Mail test firm|funds-logo|funds\.test|ARN|mutual fund/i);
    expect(funds.from).toBe("Mail test firm"); expect(funds.all).toMatch(/Mail test firm/); expect(funds.all).toContain("ARN-"); expect(funds.all).not.toContain("Test Assurance");
    // The mails that go on their own: name on top, in the sign-off and in "From".
    await run((tx) => svc.setSwitch(tx, session, "ins_quote_chosen", true)); await on("ins_quote_chosen");
    await chooses(await quoted("RFQ-9"), "Star Health");
    const [auto] = (await go()).mails, page = `${auto.rendered.html}\n${auto.rendered.text}`;
    expect(auto.fromNameOverride).toBe("Test Assurance"); expect(page).toContain("Test Assurance"); expect(page).not.toMatch(/Mail test firm|funds-logo|funds\.test|ARN|mutual fund/i);
    const preview = (await import("@/lib/email-designer/preview-context")).loadPreviewContext;
    expect((await preview(T, RM)).tenant).toMatchObject({ displayName: "Mail test firm", insurance: { displayName: "Test Assurance", arn: null, logoUrl: null, address: null, websiteUrl: null } });
    // Its PDFs and forms, and what goes to an insurer.
    expect(await run((tx) => loadInsuranceBrand(tx, T))).toMatchObject({ displayName: "Test Assurance", legalName: "Test Assurance", arn: null, logoUrl: null });
    expect(await run((tx) => insuranceSender(tx, T, RM))).toMatchObject({ fromName: "Test Assurance", smtp: { user: `${RM}@box.test` } });
    // With a logo the mail shows it, from an address a mail app can open.
    await head({ name: "Test Assurance", logo: "data:image/png;base64,iVBORw0KGgo=" });
    expect((await write("insurance")).all).toMatch(new RegExp(`https?://[^"]+/api/public/insurance-logo/${T}\\?v=[0-9a-f]{8}`));
    const { GET } = await import("@/app/api/public/insurance-logo/[tenant]/route"), ask = (tenant: string) => GET({} as never, { params: Promise.resolve({ tenant }) });
    const pic = await ask(T); expect([pic.status, pic.headers.get("content-type"), Buffer.from(await pic.arrayBuffer()).length]).toEqual([200, "image/png", 8]);
    expect([(await ask(u())).status, (await ask("x")).status]).toEqual([404, 404]);
    await head({}); await off();
    // No insurance name: the firm's own, still without the ARN.
    const plain = await write("insurance"); expect(plain.from).toBe("Mail test firm"); expect(plain.all).toContain("Mail test firm"); expect(plain.all).not.toMatch(/ARN-/);
  }, 90_000);

  it("alerts the person looking after it, once at each mark", async () => {
    await all(sql`DELETE FROM insurance_policies WHERE tenant_id = ${T}::uuid`); await all(sql`DELETE FROM insurance_claims WHERE tenant_id = ${T}::uuid`);
    for (const k of ["bell_renewal_week", "bell_renewal_overdue", "bell_claim_open"]) await on(k);
    await policy("SOON", 6); await policy("OLDSOON", 1); await policy("GONE", -2); await policy("OLDGONE", -20);
    await claim("B-31", { days: 31 }); await claim("B-45", { days: 45 }); const c60 = await claim("B-61", { days: 61 }); await claim("B-5", { days: 5 });
    expect(await go()).toMatchObject({ bells: 4, sent: 0 });
    const bells = await all(sql`SELECT user_id, title, link_url FROM notifications WHERE tenant_id = ${T}::uuid ORDER BY title`);
    expect(bells.map((b) => b.title)).toEqual([
      "Asha: claim open for 31 days", "Asha: claim open for 61 days", `Asha: renewal due ${formatDate(addDays(today, 6))}`, `Asha: renewal overdue ${formatDate(addDays(today, -2))}`,
    ].sort());
    expect(bells.every((b) => b.user_id === RM)).toBe(true);
    expect(bells.find((b) => b.title.includes("61"))!.link_url).toBe(`/dashboard/insurance-claims/${c60}`);
    expect((await go()).bells).toBe(0);
  }, 60_000);

  it("takes only this firm's active people as senders", async () => {
    await expect(run((tx) => svc.saveSettings(tx, session, { personalSender: u(), commercialSender: null, copyTo: null }))).rejects.toThrow("active team member");
  });
});
