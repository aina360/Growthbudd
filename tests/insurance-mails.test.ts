/** Insurance mails (Settings → Insurance mails): what goes, to whom, from whose mailbox, once, and never for old records. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import type { SessionUser } from "@/lib/auth/session";
import { claimMark, mailHours, MAIL_ITEMS, notSentReason, senderFor } from "@/lib/insurance/mails/core";
import { INSURANCE_MAIL_TEMPLATES } from "@/lib/insurance/mails/templates";
import { getStarterTemplate } from "@/lib/templates/starters";
import { addDays, istToday } from "@/lib/insurance/rfq/renewal-core";
import { formatDate } from "@/lib/format";

type Mail = { recipient: string; cc?: string[]; rendered: { subject: string; text: string }; fromOverride?: string };
const mail = vi.hoisted(() => ({ sent: [] as unknown[], refuse: "", noBox: "" }));
vi.mock("@/lib/comms/adapters/resend", () => ({
  emailAdapter: { send: async (a: { recipient: string }) => { if (a.recipient === mail.refuse) throw new Error("mailbox full"); mail.sent.push(a); return { externalId: crypto.randomUUID(), status: "sent" }; } },
}));
vi.mock("@/lib/comms/sender", () => ({
  resolveEmailSender: async (_tx: unknown, _t: string, id?: string) => (id === mail.noBox ? { source: "resend" } : { smtp: { host: "h", port: 1, secure: true, user: `${id}@box.test`, pass: "" }, source: "user-mailbox" }),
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
    process.env.DATABASE_URL = TEST_DB; process.env.APP_DATABASE_URL = TEST_DB;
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
      for (const t of ["insurance_mail_log", "insurance_mail_switches", "insurance_mail_settings", "notifications", "communications", "consents", "insurance_claims", "insurance_policies", "audit_log"]) {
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
