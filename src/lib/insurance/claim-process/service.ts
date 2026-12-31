/**
 * The claim process against the database (flag "insuranceClaimProcess"): open a
 * claim's process, record what was done, keep the claim itself in step, and send
 * the three mails a person sends from it. Rules are in ./core and ./fields.
 */

import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { withTenant, type Tx } from "@/db/client";
import { insuranceClaimInsurers, insuranceClaimProcess, insuranceClaims, insuranceClaimSettings, insurancePolicies, investors, type InsuranceClaim, users } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { loadTenantLicense } from "@/lib/auth/license";
import { can } from "@/lib/auth/rbac";
import type { SessionUser } from "@/lib/auth/session";
import { loadPdfBrand } from "@/lib/client-portal/pdf";
import { emailAdapter } from "@/lib/comms/adapters/resend";
import { composeAndSendEmail } from "@/lib/comms/compose";
import { resolveEmailSender } from "@/lib/comms/sender";
import { renderExportPdf } from "@/lib/export/pdf";
import { deleteObject, getObjectBytes, putObject } from "@/lib/storage/s3";
import { policyStatusForClaim } from "../claim-status";
import { loadViewableClaim } from "../register-access";
import {
  type Action, applyAction, billFlag, billTotal, CLAIM_PROCESS_FLAG, ClaimError, type ClaimFacts, cleanTimes, type Clock, clockOf, dmy, emailList, insurerKey, instant,
  isClosed, isHealthClaim, istNow, mailDraft, type MailKind, type Process, readProcess, type Route, ROUTE_LABEL, routeOfMode, seed, type Times, timesFor, valueOf, withFields,
} from "./core";
import { type ClaimForm, cleanFields, formOf } from "./fields";

type Row = Record<string, any>;
const scope = (s: SessionUser) => ({ userId: s.userId, branchId: s.branchId ?? undefined, roles: s.roles });

export async function claimProcessEnabled(s: Pick<SessionUser, "tenantId" | "roles">): Promise<boolean> {
  return (await loadTenantLicense(s.tenantId, s.roles)).featureFlags?.[CLAIM_PROCESS_FLAG] === true;
}
export const mayWriteClaims = (s: SessionUser) => can(s.roles, "insurance.claims.write", s.permissions);

// ── Settings ────────────────────────────────────────────────────────────────

export type InsurerRow = { id: string; insurer: string; claimEmail: string; phone: string; times: Partial<Times>; formName: string | null };
export type ClaimSettings = { times: Partial<Times>; needCheck: boolean; checkers: string[]; insurers: InsurerRow[] };

export async function loadSettings(tx: Tx, tenantId: string): Promise<ClaimSettings> {
  const [s] = await tx.select().from(insuranceClaimSettings).where(eq(insuranceClaimSettings.tenantId, tenantId)).limit(1);
  const rows = await tx.select().from(insuranceClaimInsurers).where(eq(insuranceClaimInsurers.tenantId, tenantId)).orderBy(asc(insuranceClaimInsurers.insurer));
  return {
    times: cleanTimes(s?.times), needCheck: s?.needCheck ?? true, checkers: s?.checkers ?? [],
    insurers: rows.map((r) => ({ id: r.id, insurer: r.insurer, claimEmail: r.claimEmail ?? "", phone: r.phone ?? "", times: cleanTimes(r.times), formName: r.formName })),
  };
}
const insurerIn = (s: ClaimSettings, name: string | null) => { const key = insurerKey(name); return key ? s.insurers.find((x) => insurerKey(x.insurer) === key) ?? null : null; };
const mayCheck = (s: SessionUser, set: ClaimSettings) => s.roles.includes("owner") || set.checkers.includes(s.userId);

export async function saveSettings(tx: Tx, s: SessionUser, v: { times: unknown; needCheck: boolean; checkers: string[] }): Promise<void> {
  const people = v.checkers.length
    ? (await tx.select({ id: users.id }).from(users).where(and(eq(users.tenantId, s.tenantId), inArray(users.id, v.checkers)))).map((u) => u.id) : [];
  const row = { times: cleanTimes(v.times) as Record<string, number>, needCheck: v.needCheck, checkers: people, updatedBy: s.userId, updatedAt: new Date() };
  await tx.insert(insuranceClaimSettings).values({ tenantId: s.tenantId, ...row }).onConflictDoUpdate({ target: insuranceClaimSettings.tenantId, set: row });
  await recordAudit(tx, { tenantId: s.tenantId, actorUserId: s.userId, action: "insurance_claim.settings", entityType: "tenant", entityId: s.tenantId, after: { times: row.times, needCheck: row.needCheck, checkers: people } });
}

export async function saveInsurer(tx: Tx, s: SessionUser, v: { id?: string; insurer: string; claimEmail: string; phone: string; times: unknown }): Promise<string> {
  const insurer = v.insurer.trim(), key = insurerKey(insurer), emails = emailList(v.claimEmail);
  if (!key) throw new ClaimError("Choose the insurer.");
  if (!emails) throw new ClaimError("Check the claims email. Separate two with a comma.");
  const row = { insurer, insurerKey: key, claimEmail: emails.join(", ") || null, phone: v.phone.trim() || null, times: cleanTimes(v.times) as Record<string, number>, updatedAt: new Date() };
  const [other] = await tx.select({ id: insuranceClaimInsurers.id }).from(insuranceClaimInsurers).where(and(eq(insuranceClaimInsurers.tenantId, s.tenantId), eq(insuranceClaimInsurers.insurerKey, key))).limit(1);
  if (other && other.id !== v.id) throw new ClaimError(`${insurer} is already on the list.`, 409);
  const id = v.id ?? randomUUID();
  if (!v.id) await tx.insert(insuranceClaimInsurers).values({ id, tenantId: s.tenantId, ...row });
  else if (!(await tx.update(insuranceClaimInsurers).set(row).where(and(eq(insuranceClaimInsurers.id, id), eq(insuranceClaimInsurers.tenantId, s.tenantId))).returning({ id: insuranceClaimInsurers.id })).length) throw new ClaimError("Not found", 404);
  await recordAudit(tx, { tenantId: s.tenantId, actorUserId: s.userId, action: "insurance_claim.insurer_saved", entityType: "insurance_claim_insurer", entityId: id, after: { insurer, claimEmail: row.claimEmail, phone: row.phone, times: row.times } });
  return id;
}

const formOfInsurer = async (tx: Tx, tenantId: string, id: string) =>
  (await tx.select({ name: insuranceClaimInsurers.formName, key: insuranceClaimInsurers.formKey, type: insuranceClaimInsurers.formType, insurer: insuranceClaimInsurers.insurer }).from(insuranceClaimInsurers)
    .where(and(eq(insuranceClaimInsurers.id, id), eq(insuranceClaimInsurers.tenantId, tenantId))).limit(1))[0] ?? null;

export async function removeInsurer(s: SessionUser, id: string): Promise<void> {
  const old = await withTenant(s.tenantId, async (tx) => {
    const row = await formOfInsurer(tx, s.tenantId, id);
    if (!row) throw new ClaimError("Not found", 404);
    await tx.delete(insuranceClaimInsurers).where(and(eq(insuranceClaimInsurers.id, id), eq(insuranceClaimInsurers.tenantId, s.tenantId)));
    await recordAudit(tx, { tenantId: s.tenantId, actorUserId: s.userId, action: "insurance_claim.insurer_removed", entityType: "insurance_claim_insurer", entityId: id, before: { insurer: row.insurer } });
    return row.key;
  }, scope(s));
  if (old) await deleteObject(old).catch(() => {});
}

export const FORM_MAX_BYTES = 8 * 1024 * 1024;
/** What a blank claim form may be, told from its first bytes, never from its name. */
export function formTypeOf(b: Buffer): { type: string; ext: string } | null {
  const head = b.subarray(0, 8).toString("latin1");
  if (head.startsWith("%PDF-")) return { type: "application/pdf", ext: "pdf" };
  if (head.startsWith("\x89PNG")) return { type: "image/png", ext: "png" };
  if (head.startsWith("\xff\xd8\xff")) return { type: "image/jpeg", ext: "jpg" };
  if (head.startsWith("PK\x03\x04") && b.includes("word/")) return { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", ext: "docx" };
  if (head.startsWith("\xd0\xcf\x11\xe0")) return { type: "application/msword", ext: "doc" };
  return null;
}
/** Replaces an insurer's blank claim form; null takes it off. */
export async function setInsurerForm(s: SessionUser, id: string, file: { name: string; bytes: Buffer } | null): Promise<void> {
  const kind = file ? formTypeOf(file.bytes) : null;
  if (file && !kind) throw new ClaimError("Add a PDF, Word file or picture.");
  if (file && file.bytes.length > FORM_MAX_BYTES) throw new ClaimError("The form is over 8 MB.");
  const before = await withTenant(s.tenantId, (tx) => formOfInsurer(tx, s.tenantId, id), scope(s));
  if (!before) throw new ClaimError("Not found", 404);
  const key = file ? `tenants/${s.tenantId}/claim-forms/${id}/${randomUUID()}.${kind!.ext}` : null;
  if (file) await putObject(key!, file.bytes, kind!.type);
  // The stored type decides the ending, so a misnamed file still opens at the other end.
  const name = file ? `${file.name.replace(/\.[a-z0-9]{1,5}$/i, "").replace(/[^\w .()-]+/g, "_").slice(0, 80) || "Claim form"}.${kind!.ext}` : null;
  await withTenant(s.tenantId, async (tx) => {
    await tx.update(insuranceClaimInsurers).set({ formName: name, formKey: key, formType: kind?.type ?? null, updatedAt: new Date() }).where(and(eq(insuranceClaimInsurers.id, id), eq(insuranceClaimInsurers.tenantId, s.tenantId)));
    await recordAudit(tx, { tenantId: s.tenantId, actorUserId: s.userId, action: "insurance_claim.form_changed", entityType: "insurance_claim_insurer", entityId: id, after: { insurer: before.insurer, form: name } });
  }, scope(s));
  if (before.key) await deleteObject(before.key).catch(() => {});
}
export async function readInsurerForm(s: SessionUser, id: string): Promise<{ name: string; type: string; bytes: Buffer }> {
  const f = await withTenant(s.tenantId, (tx) => formOfInsurer(tx, s.tenantId, id), scope(s));
  if (!f?.key || !f.name) throw new ClaimError("Not found", 404);
  return { name: f.name, type: f.type ?? "application/octet-stream", bytes: await getObjectBytes(f.key) };
}

// ── One claim ───────────────────────────────────────────────────────────────

const day = (v: string | null) => (v ? v.slice(0, 10) : null);
const facts = (c: InsuranceClaim): ClaimFacts => ({
  status: c.claimStatus, claimMode: c.claimMode, admissionDate: day(c.admissionDate), intimationDate: day(c.intimationDate), submissionDate: day(c.submissionDate), settlementDate: day(c.settlementDate),
  claimedAmount: Number(c.claimedAmount ?? 0), settledAmount: Number(c.settledAmount ?? 0), submittedMode: c.submittedMode, details: (c.details ?? {}) as Record<string, unknown>,
});

type Open = { claim: InsuranceClaim; facts: ClaimFacts; policyType: string | null; route: Route | null; process: Process; settings: ClaimSettings; insurerName: string | null; insurer: InsurerRow | null; times: Times; health: boolean };

/** The claim and everything its process needs; 404 when it is not this person's to see. */
async function open(tx: Tx, s: SessionUser, id: string, lock = false): Promise<Open> {
  const claim = await loadViewableClaim(tx, s, id);
  if (!claim) throw new ClaimError("Not found", 404);
  let row = claim;
  if (lock) {
    // Two people working the same claim take turns; the second sees what the first did.
    const [fresh] = await tx.select().from(insuranceClaims).where(and(eq(insuranceClaims.id, id), eq(insuranceClaims.tenantId, s.tenantId))).for("update");
    if (!fresh) throw new ClaimError("Not found", 404);
    row = fresh;
  }
  const [policy] = row.policyId
    ? await tx.select({ type: insurancePolicies.policyType, insurer: insurancePolicies.insurer }).from(insurancePolicies).where(and(eq(insurancePolicies.id, row.policyId), eq(insurancePolicies.tenantId, s.tenantId))).limit(1) : [];
  const [p] = await tx.select().from(insuranceClaimProcess).where(and(eq(insuranceClaimProcess.claimId, id), eq(insuranceClaimProcess.tenantId, s.tenantId))).limit(1);
  const settings = await loadSettings(tx, s.tenantId), insurerName = row.insurer ?? policy?.insurer ?? null, insurer = insurerIn(settings, insurerName), f = facts(row);
  // A claim whose mode is already recorded opens on that route, with what its own dates say ticked.
  const route = p?.route ?? routeOfMode(f.claimMode), process = p ? readProcess(p.process) : route ? seed(route, f, readProcess(null)) : readProcess(null);
  return {
    claim: row, facts: f, policyType: policy?.type ?? null, route, process, settings, insurerName, insurer, times: timesFor(settings.times, insurer?.times),
    health: !!p || isHealthClaim({ policyType: policy?.type, claimMode: row.claimMode, details: f.details }),
  };
}

export type ClaimProcessView = {
  route: Route | null; process: Process; clock: Clock; times: Times; needCheck: boolean; canCheck: boolean; canWrite: boolean; health: boolean; form: ClaimForm; now: string;
  claim: { status: string; client: string; phone: string | null; insurer: string | null; policyNumber: string | null; admissionDate: string | null; claimedAmount: number; settledAmount: number; details: Record<string, unknown> };
  insurer: { email: string; phone: string; formName: string | null } | null;
};
const viewOf = (o: Open, s: SessionUser): ClaimProcessView => ({
  route: o.route, process: o.process, clock: o.route ? clockOf(o.route, o.facts, o.process, o.times) : { waiting: "", kind: "", since: "", due: "" },
  times: o.times, needCheck: o.settings.needCheck, canCheck: mayCheck(s, o.settings), canWrite: mayWriteClaims(s), health: o.health, now: istNow(),
  form: formOf({ policyType: o.policyType, details: o.facts.details, health: o.health }),
  claim: {
    status: o.facts.status, client: o.claim.proposerName, phone: o.claim.phone, insurer: o.insurerName, policyNumber: o.claim.policyNumber, admissionDate: o.facts.admissionDate,
    claimedAmount: o.facts.claimedAmount, settledAmount: o.facts.settledAmount, details: o.facts.details,
  },
  insurer: o.insurer ? { email: o.insurer.claimEmail, phone: o.insurer.phone, formName: o.insurer.formName } : null,
});
export const loadClaimProcess = async (tx: Tx, s: SessionUser, id: string): Promise<ClaimProcessView> => viewOf(await open(tx, s, id), s);

/** The clock as the list and the reminders read it. */
export const clockColumns = (c: Clock) => ({ waitingOn: c.waiting, clockKind: c.kind, clockSince: c.since ? instant(c.since) : null, clockDue: c.due ? instant(c.due) : null });

/** Writes the changed claim fields, moves the linked policy as an edit of the claim does, and audits. */
async function writeClaim(tx: Tx, s: SessionUser, o: Open, set: Record<string, unknown>, note: string | undefined): Promise<void> {
  const changed = Object.entries(set).filter(([k, v]) => valueOf(o.facts, k) !== v);
  if (changed.length) {
    const next = withFields(o.facts, Object.fromEntries(changed)), cols: Row = { updatedAt: new Date() };
    for (const [k, v] of changed) {
      if (k.startsWith("details.")) cols.details = next.details;
      else if (k === "status") cols.claimStatus = v;
      else cols[k] = k === "claimedAmount" || k === "settledAmount" ? String(v ?? 0) : v;
    }
    await tx.update(insuranceClaims).set(cols).where(and(eq(insuranceClaims.id, o.claim.id), eq(insuranceClaims.tenantId, s.tenantId)));
    const policyStatus = next.status !== o.facts.status ? policyStatusForClaim(next.status) : null;
    if (o.claim.policyId && policyStatus) {
      await tx.update(insurancePolicies).set({ status: policyStatus, updatedAt: new Date() }).where(and(
        eq(insurancePolicies.id, o.claim.policyId), eq(insurancePolicies.tenantId, s.tenantId), inArray(insurancePolicies.status, ["active", "claim_filed", "claim_settled"])));
    }
    o.facts = next;
  }
  if (!changed.length && !note) return;
  // The claims dashboard dates a status from these rows: name it only when it moved.
  const moved = changed.some(([k]) => k === "status");
  await recordAudit(tx, {
    tenantId: s.tenantId, actorUserId: s.userId, action: "insurance_claim.update", entityType: "insurance_claim", entityId: o.claim.id,
    before: { ...(moved ? { claimStatus: o.claim.claimStatus } : {}), settledAmount: o.claim.settledAmount },
    after: { ...(note ? { process: note } : {}), ...Object.fromEntries(changed.map(([k, v]) => [k === "status" ? "claimStatus" : k.replace("details.", ""), v])) },
  });
}

async function writeProcess(tx: Tx, s: SessionUser, o: Open, log?: string): Promise<void> {
  if (!o.route) return;
  if (log) o.process.log = [{ at: istNow(), by: s.name ?? "", text: log }, ...o.process.log].slice(0, 200);
  const row = { route: o.route, process: o.process as unknown as Record<string, unknown>, ...clockColumns(clockOf(o.route, o.facts, o.process, o.times)), updatedAt: new Date() };
  await tx.insert(insuranceClaimProcess).values({ claimId: o.claim.id, tenantId: s.tenantId, ...row }).onConflictDoUpdate({ target: insuranceClaimProcess.claimId, set: row });
}

async function perform(tx: Tx, s: SessionUser, o: Open, action: Action): Promise<void> {
  const r = applyAction(o.route, o.facts, o.process, action, { name: s.name ?? "", canCheck: mayCheck(s, o.settings), needCheck: o.settings.needCheck, now: istNow(), id: () => randomUUID().slice(0, 8) });
  o.route = r.route; o.process = r.process;
  await writeClaim(tx, s, o, r.set, r.log);
  await writeProcess(tx, s, o, r.log);
}

export async function act(tx: Tx, s: SessionUser, id: string, action: Action): Promise<ClaimProcessView> {
  const o = await open(tx, s, id, true);
  if (action.do === "route" && !o.health) throw new ClaimError("This is not a hospital claim.");
  await perform(tx, s, o, action);
  return viewOf(o, s);
}

/** The claim's own details for its kind of claim; only what was posted changes. */
export async function saveDetails(tx: Tx, s: SessionUser, id: string, posted: Record<string, unknown>, admissionDate: string | null | undefined): Promise<ClaimProcessView> {
  const clean = cleanFields(posted);
  if ("error" in clean) throw new ClaimError(clean.error);
  const o = await open(tx, s, id, true);
  const set: Record<string, unknown> = Object.fromEntries(Object.entries(clean.set).map(([k, v]) => [`details.${k}`, v]));
  if (admissionDate !== undefined) set.admissionDate = admissionDate;
  const next = withFields(o.facts, set), dis = String(next.details.dischargeDate ?? "");
  if (dis && next.admissionDate && dis.slice(0, 10) < next.admissionDate) throw new ClaimError("The discharge cannot be before the admission.");
  await writeClaim(tx, s, o, set, undefined);
  if (o.route) await writeProcess(tx, s, o);
  return viewOf(o, s);
}

// ── Mails ───────────────────────────────────────────────────────────────────

async function mailParts(tx: Tx, s: SessionUser, id: string, kind: MailKind, queryId?: string) {
  const o = await open(tx, s, id);
  if (!o.route) throw new ClaimError("Choose the claim route first.");
  const query = kind === "query" ? o.process.queries.find((q) => q.id === queryId) : null;
  if (kind === "query" && !query) throw new ClaimError("That query is no longer there.", 404);
  const [inv] = o.claim.investorId
    ? await tx.select({ email: investors.email, phone: investors.phone }).from(investors).where(and(eq(investors.id, o.claim.investorId), eq(investors.tenantId, s.tenantId))).limit(1) : [];
  const brand = await loadPdfBrand(tx, s.tenantId), formName = kind === "query" ? null : o.insurer?.formName ?? null;
  const draft = mailDraft(kind, {
    client: o.claim.proposerName, insurer: o.insurerName ?? "the insurer", policyNo: o.claim.policyNumber, admissionDate: o.facts.admissionDate, details: o.facts.details,
    formName, sender: s.name ?? "", firm: brand.displayName || brand.legalName || "", query,
  });
  return { o, draft, formName, to: kind === "intimation" ? o.insurer?.claimEmail ?? "" : o.claim.email || inv?.email || "", phone: kind === "intimation" ? "" : o.claim.phone || inv?.phone || "" };
}
export async function draftClaimMail(tx: Tx, s: SessionUser, id: string, kind: MailKind, queryId?: string) {
  const { draft, to, phone, formName } = await mailParts(tx, s, id, kind, queryId);
  return { ...draft, to, phone, formName };
}

/** Sends one of the three, exactly as the person left it, then ticks what it was for. */
export async function sendClaimMail(s: SessionUser, id: string, m: { kind: MailKind; queryId?: string; to: string; subject: string; body: string; attachForm: boolean }): Promise<{ sent: string[]; failed: string | null; view: ClaimProcessView }> {
  const to = emailList(m.to);
  if (!to?.length) throw new ClaimError("Check the email address.");
  if (to.length > 5) throw new ClaimError("Send it to five addresses at the most.");
  if (/_{5,}/.test(`${m.subject}\n${m.body}`)) throw new ClaimError("Fill the blanks in the mail first.");
  const plan = await withTenant(s.tenantId, async (tx) => {
    const { o } = await mailParts(tx, s, id, m.kind, m.queryId);
    const sender = await resolveEmailSender(tx, s.tenantId, s.userId);
    if (!sender.smtp && !sender.apiKey) throw new ClaimError("No mailbox is connected. Connect one in Settings, or tell them another way and mark the step done.", 409);
    const form = m.attachForm && m.kind !== "query" && o.insurer?.formName ? await formOfInsurer(tx, s.tenantId, o.insurer.id) : null;
    const [me] = await tx.select({ email: users.email }).from(users).where(and(eq(users.id, s.userId), eq(users.tenantId, s.tenantId))).limit(1);
    return { sender, form, myEmail: me?.email, investorId: o.claim.investorId, client: o.claim.proposerName };
  }, scope(s));
  const attachments = plan.form?.key ? [{ filename: plan.form.name ?? "Claim form", content: await getObjectBytes(plan.form.key) }] : [];

  const sent: string[] = [];
  let why = "";
  for (const recipient of to) {
    try {
      if (m.kind === "intimation") {
        await emailAdapter.send({
          tenantId: s.tenantId, recipient, category: "transactional", tokens: {},
          rendered: { subject: m.subject, text: m.body, tokens: {} },
          inlineHtml: `<div style="font-family:Arial,sans-serif;font-size:14px;white-space:pre-wrap">${m.body.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</div>`,
          apiKey: plan.sender.apiKey, smtp: plan.sender.smtp, fromOverride: plan.sender.fromEmail ?? plan.sender.smtp?.user, fromNameOverride: plan.sender.fromName,
          replyTo: plan.sender.replyTo ?? plan.myEmail ?? undefined, ...(attachments.length ? { attachments } : {}),
        });
      } else {
        // To the client: with the consent and compliance checks every client mail gets.
        const r = await withTenant(s.tenantId, (tx) => composeAndSendEmail(tx, {
          tenantId: s.tenantId, subject: m.subject, body: m.body, about: "insurance", category: "transactional", recipient, recipientName: plan.client, investorId: plan.investorId, actorUserId: s.userId,
          replyTo: plan.myEmail, attachments,
        }), scope(s));
        if (r.status !== "sent" && r.status !== "queued") throw new Error((r.reason ?? r.status).replace(/_/g, " "));
      }
      sent.push(recipient);
    } catch (e) {
      why = (e as Error).message.slice(0, 200);
    }
  }
  if (!sent.length) throw new ClaimError(`The mail did not go: ${why}`, 502);

  const view = await withTenant(s.tenantId, async (tx) => {
    const o = await open(tx, s, id, true), step = m.kind === "intimation" ? "intimated" : "form_sent";
    const query = m.kind === "query" ? o.process.queries.find((q) => q.id === m.queryId) : null;
    if (query) await perform(tx, s, o, { do: "query_told", id: query.id });
    else if (m.kind !== "query" && o.route === "reimbursement" && !o.process.steps[step]) await perform(tx, s, o, { do: "step", key: step });
    const note = `${m.kind === "intimation" ? "Intimation" : m.kind === "form" ? "Claim form" : "Query"} mailed to ${sent.join(", ")}`;
    await writeProcess(tx, s, o, note);
    await recordAudit(tx, { tenantId: s.tenantId, actorUserId: s.userId, action: "insurance_claim.mailed", entityType: "insurance_claim", entityId: id, after: { kind: m.kind, to: sent, form: attachments.length > 0 } });
    return viewOf(o, s);
  }, scope(s));
  return { sent, failed: sent.length < to.length ? why : null, view };
}

/** The bill sheet that goes on top of the claim file. */
export async function billSheetPdf(s: SessionUser, id: string): Promise<{ pdf: Buffer; name: string }> {
  const { o, brand } = await withTenant(s.tenantId, async (tx) => ({ o: await open(tx, s, id), brand: await loadPdfBrand(tx, s.tenantId) }), scope(s));
  const { bills } = o.process, d = (k: string) => String(o.facts.details[k] ?? "").trim();
  if (!bills.length) throw new ClaimError("Add the bills first.");
  const flags = bills.map((b) => (o.route ? billFlag(o.route, b.date, o.facts.admissionDate, d("dischargeDate"), o.times) : ""));
  const pdf = await renderExportPdf({
    title: "Bill sheet",
    firm: { name: brand.displayName || brand.legalName || "", arn: null, logoUrl: brand.logoUrl, primaryColor: brand.primaryColor, secondaryColor: brand.secondaryColor },
    subtitles: [
      [d("patientName") || o.claim.proposerName, o.route ? ROUTE_LABEL[o.route] : ""].filter(Boolean).join(", "),
      [o.insurerName, o.claim.policyNumber && `Policy ${o.claim.policyNumber}`, d("claimNo") && `Claim ${d("claimNo")}`].filter(Boolean).join(", "),
      [d("hospitalName"), o.facts.admissionDate && `Admitted ${dmy(o.facts.admissionDate)}`, d("dischargeDate") && `Discharged ${dmy(d("dischargeDate").slice(0, 10))}`].filter(Boolean).join(", "),
    ].filter(Boolean),
    filters: [`${bills.length} bill${bills.length === 1 ? "" : "s"}`, `Total ₹${billTotal(bills).toLocaleString("en-IN")}`], filtersLabel: "Bills",
    columns: [{ label: "No." }, { label: "Date" }, { label: "Bill no." }, { label: "From" }, { label: "Type" }, { label: "Amount (₹)" }, ...(flags.some(Boolean) ? [{ label: "Note" }] : [])],
    rows: [
      ...bills.map((b, i) => [String(i + 1), dmy(b.date), b.no, b.from, b.type, b.amount.toLocaleString("en-IN", { minimumFractionDigits: 2 }), ...(flags.some(Boolean) ? [flags[i]] : [])]),
      ["", "", "", "", "Total", billTotal(bills).toLocaleString("en-IN", { minimumFractionDigits: 2 }), ...(flags.some(Boolean) ? [""] : [])],
    ],
  });
  return { pdf, name: "Bill-sheet.pdf" };
}

// ── The list ────────────────────────────────────────────────────────────────

export const QUEUES = [["overdue", "Overdue"], ["insurer", "Waiting on insurer"], ["client", "Waiting on client"], ["us", "To do by us"], ["route", "Not started"]] as const;
export type Queue = (typeof QUEUES)[number][0];
export const parseQueue = (v: string | undefined): Queue | null => QUEUES.find(([k]) => k === v)?.[0] ?? null;

const OPEN_SQL = sql`insurance_claims.claim_status NOT IN ('settled_fully', 'settled_partially', 'rejected', 'withdrawn')`;
/** Which queue an open claim is in, as a condition on insurance_claims. */
export function queueSql(q: Queue, tenantId: string) {
  const has = (cond: ReturnType<typeof sql>) => sql`EXISTS (SELECT 1 FROM insurance_claim_process cp WHERE cp.claim_id = insurance_claims.id AND cp.tenant_id = ${tenantId}::uuid AND ${cond})`;
  if (q === "overdue") return sql`(${OPEN_SQL} AND ${has(sql`cp.clock_due < now()`)})`;
  if (q !== "route") return sql`(${OPEN_SQL} AND ${has(sql`cp.waiting_on = ${q}`)})`;
  // A hospital claim nobody has started: isHealthClaim (core.ts) said in SQL.
  const product = sql`COALESCE(insurance_claims.details->>'productName', '')`;
  return sql`(${OPEN_SQL} AND NOT ${has(sql`TRUE`)} AND (insurance_claims.claim_mode IN ('cashless', 'reimbursement')
    OR EXISTS (SELECT 1 FROM insurance_policies qp WHERE qp.id = insurance_claims.policy_id AND qp.tenant_id = ${tenantId}::uuid AND qp.policy_type IN ('health', 'critical_illness', 'group_health'))
    OR (insurance_claims.policy_id IS NULL AND CASE WHEN trim(${product}) = '' THEN COALESCE(insurance_claims.details->>'vehicleNo', '') = '' ELSE ${product} ~* '(health|mediclaim|personal|(^|[^a-z])(ghi|gmc)([^a-z]|$))' END)))`;
}
export type ClockRow = { claimId: string; waiting: string; kind: string; due: string | null; route: Route };
export async function clocksOf(tx: Tx, tenantId: string, ids: string[]): Promise<Map<string, ClockRow>> {
  if (!ids.length) return new Map();
  const rows = await tx.select().from(insuranceClaimProcess).where(and(eq(insuranceClaimProcess.tenantId, tenantId), inArray(insuranceClaimProcess.claimId, ids)));
  return new Map(rows.map((r) => [r.claimId, { claimId: r.claimId, waiting: r.waitingOn, kind: r.clockKind, due: r.clockDue ? istNow(r.clockDue) : null, route: r.route }]));
}

/** Every running claim's clock worked out again; returns those that changed or are on a clock, for the reminders. */
export async function refreshClocks(tx: Tx, tenantId: string): Promise<Array<{ claimId: string; client: string; insurer: string | null; rmId: string | null; clock: Clock; alerts: Record<string, string> }>> {
  const settings = await loadSettings(tx, tenantId);
  const rows = await tx.select({ p: insuranceClaimProcess, c: insuranceClaims, policyInsurer: insurancePolicies.insurer }).from(insuranceClaimProcess)
    .innerJoin(insuranceClaims, and(eq(insuranceClaims.id, insuranceClaimProcess.claimId), eq(insuranceClaims.tenantId, tenantId)))
    .leftJoin(insurancePolicies, and(eq(insurancePolicies.id, insuranceClaims.policyId), eq(insurancePolicies.tenantId, tenantId)))
    .where(and(eq(insuranceClaimProcess.tenantId, tenantId), sql`(${OPEN_SQL} OR ${insuranceClaimProcess.waitingOn} <> '')`));
  const out = [];
  for (const { p, c, policyInsurer } of rows) {
    const insurer = c.insurer ?? policyInsurer, clock = clockOf(p.route, facts(c), readProcess(p.process), timesFor(settings.times, insurerIn(settings, insurer)?.times)), cols = clockColumns(clock);
    if (p.waitingOn !== cols.waitingOn || p.clockKind !== cols.clockKind || p.clockDue?.getTime() !== cols.clockDue?.getTime() || p.clockSince?.getTime() !== cols.clockSince?.getTime()) {
      await tx.update(insuranceClaimProcess).set(cols).where(and(eq(insuranceClaimProcess.claimId, p.claimId), eq(insuranceClaimProcess.tenantId, tenantId)));
    }
    if (clock.due && !isClosed(c.claimStatus)) out.push({ claimId: c.id, client: String((c.details as Row)?.patientName || c.proposerName), insurer, rmId: c.rmId, clock, alerts: p.alerts });
  }
  return out;
}
