/**
 * From the approved quote to the policy, against the database (flag
 * "insuranceIssuance"): the process of one opportunity, the versions of its
 * quotation, the mails, and the documents. What each action does is decided in
 * ./core; the opportunity's own journey is moved on through runStepAction, so
 * nothing is recorded in two places.
 */

import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { withTenant, type Tx } from "@/db/client";
import {
  type ClientOpportunity, clientOpportunities, complianceDocuments, insuranceClientForms, insuranceIssuance, insuranceIssuanceSettings, insurancePolicies, insuranceQuotationVersions, insuranceRfqs,
} from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { loadTenantLicense } from "@/lib/auth/license";
import { can } from "@/lib/auth/rbac";
import type { SessionUser } from "@/lib/auth/session";
import { ensureInstanceFor } from "@/lib/blueprints/poly-engine";
import { insuranceSender, loadInsuranceBrand } from "../brand";
import { emailAdapter } from "@/lib/comms/adapters/resend";
import { composeAndSendEmail } from "@/lib/comms/compose";
import { loadViewableOpportunity } from "@/lib/opportunities/access";
import { INSURANCE_JOURNEY_PATHS, type InsuranceJourney, journeyOf } from "@/lib/opportunities/stages";
import { runStepAction, type StepInput } from "@/lib/opportunities/steps";
import { firmFolderName } from "@/lib/storage/firm-folder";
import { deleteObject, getObjectBytes, putObject, vaultKey } from "@/lib/storage/s3";
import { emailList } from "../claim-process/core";
import { policyFileKey, policyFileType, whyNotFile } from "../policy-care/files";
import { received, type RfqView, startingType } from "../rfq/core";
import { emailFor, insurerEmails, loadRfq } from "../rfq/service";
import {
  cameBack,
  type Action, applyAction, currentVersion, declinedBefore, type Facts, type FileRef, filesOf, fresh, ISSUANCE_FLAG, IssuanceError, isPaid, type MedicalStatus, type Next, nextOf, type PayMode,
  type Process, readProcess, type StepView, stepsOf, type Trip, tripOf, type UwStatus, VALID_DAYS, type VersionRow, withLog,
} from "./core";
import { carryFromForm, tripDetails } from "./carry";
import { answerBlocks, type AnswerBlock } from "./form-check";
import { changesIn, cleanChange, effectiveForm, type FormChange, type FormChanges, suggestForm } from "./forms";
import * as mails from "./mails";

export const scopeOf = (s: Pick<SessionUser, "userId" | "branchId" | "roles">) => ({ userId: s.userId, branchId: s.branchId ?? undefined, roles: s.roles });
export const istDay = (at: Date | string = new Date()): string => new Date(new Date(at).getTime() + 330 * 60_000).toISOString().slice(0, 10);
export const addDays = (day: string, n: number): string => new Date(Date.parse(day) + n * 864e5).toISOString().slice(0, 10);
export const hashToken = (token: string): string => createHash("sha256").update(token).digest("hex");
export const newToken = (): string => randomBytes(32).toString("base64url");
export const publicUrl = (path: string): string => `${process.env.APP_URL ?? process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000"}${path}`;
const iso = (v: Date | null): string | null => (v ? v.toISOString() : null);

export async function issuanceEnabled(s: Pick<SessionUser, "tenantId"> & { roles?: string[] }): Promise<boolean> {
  return (await loadTenantLicense(s.tenantId, s.roles)).featureFlags?.[ISSUANCE_FLAG] === true;
}

// ── The firm's choices ───────────────────────────────────────────────────

export type IssuanceSettings = { autoFormSince: string | null; autoRemindSince: string | null; autoInsurerSince: string | null; linkDays: number; forms: FormChanges };
export async function loadIssuanceSettings(tx: Tx, tenantId: string): Promise<IssuanceSettings> {
  const [r] = await tx.select().from(insuranceIssuanceSettings).where(eq(insuranceIssuanceSettings.tenantId, tenantId)).limit(1);
  return { autoFormSince: iso(r?.autoFormSince ?? null), autoRemindSince: iso(r?.autoRemindSince ?? null), autoInsurerSince: iso(r?.autoInsurerSince ?? null), linkDays: r?.linkDays ?? 30, forms: (r?.forms ?? {}) as FormChanges };
}

export async function saveIssuanceSettings(tx: Tx, s: SessionUser, v: { autoForm: boolean; autoRemind?: boolean; autoInsurer: boolean; linkDays: number } | { form: { key: string; change: FormChange } }): Promise<void> {
  const now = await loadIssuanceSettings(tx, s.tenantId), at = new Date();
  let set: Partial<typeof insuranceIssuanceSettings.$inferInsert>;
  if ("form" in v) {
    const change = cleanChange(v.form.key, v.form.change), forms = { ...now.forms };
    if (changesIn(change)) forms[v.form.key] = change; else delete forms[v.form.key];
    set = { forms };
  } else {
    const since = (on: boolean, was: string | null) => (on ? (was ? new Date(was) : at) : null);
    set = { autoFormSince: since(v.autoForm, now.autoFormSince), ...(v.autoRemind === undefined ? {} : { autoRemindSince: since(v.autoRemind, now.autoRemindSince) }), autoInsurerSince: since(v.autoInsurer, now.autoInsurerSince), linkDays: v.linkDays };
  }
  const row = { ...set, updatedBy: s.userId, updatedAt: at };
  await tx.insert(insuranceIssuanceSettings).values({ tenantId: s.tenantId, ...row }).onConflictDoUpdate({ target: insuranceIssuanceSettings.tenantId, set: row });
  await recordAudit(tx, { tenantId: s.tenantId, actorUserId: s.userId, action: "insurance_issuance.settings", entityType: "tenant", entityId: s.tenantId, after: "form" in v ? { form: v.form.key } : v });
}

// ── One opportunity ──────────────────────────────────────────────────────

type Quote = { insurer: string; plan: string | null; premium: number | null; sumInsured: number | null; recommended: boolean; covers: string[] };
export type Open = {
  opp: ClientOpportunity; journey: InsuranceJourney; stage: string; rfq: RfqView | null; policyType: string; quotes: Quote[]; chosen: Quote | null;
  /** The client has picked a quote: the policy is being made. */
  approved: boolean; facts: Facts; process: Process; alerts: Record<string, string>; versions: VersionRow[];
  confirm: { hash: string | null; expiresAt: Date | null };
};
export type Actor = { tenantId: string; userId: string; name: string };

const num = (v: unknown): number | null => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
type StepDetails = Record<string, Record<string, unknown> | undefined>;
export const stepQuote = (q: Record<string, unknown> | null | undefined, rfq: RfqView | null): Quote | null => {
  const insurer = text(q?.insurer);
  if (!insurer) return null;
  const from = rfq?.quotes.find((x) => x.insurer.toLowerCase() === insurer.toLowerCase());
  return { insurer, plan: text(q!.plan) ?? from?.plan ?? null, premium: num(q!.premium), sumInsured: num(q!.sumAssured) ?? from?.sumInsured ?? rfq?.sumInsured ?? null, recommended: from?.recommended ?? false, covers: from?.covers ?? [] };
};

export const KEY = { ins_general: { proposal: "gi_boe", paid: "gi_payment", policy: "gi_insurer", sent: "gi_sent", quote: "gi_quotation" }, ins_life: { proposal: "li_submitted", paid: "li_decision", policy: "li_decision", sent: "li_post_issue", quote: "li_quotation" } } as const;
const reached = (j: InsuranceJourney, stage: string, key: string): number => (INSURANCE_JOURNEY_PATHS[j] as string[]).indexOf(stage) - (INSURANCE_JOURNEY_PATHS[j] as string[]).indexOf(key);

/** What the journey's stage says: has the client picked a quote, and which steps are behind it. */
export function standing(journey: InsuranceJourney, status: string, stage: string, chosen: boolean, started: boolean): { approved: boolean; facts: Facts } {
  const k = KEY[journey], closed = status !== "open", past = (key: string) => (closed ? status === "won" : reached(journey, stage, key) > 0);
  return {
    approved: chosen && (closed ? started : reached(journey, stage, k.proposal) >= 0),
    facts: { open: !closed, proposalDone: past(k.proposal), paidDone: past(k.paid), policyDone: past(k.policy), sentDone: past(k.sent) },
  };
}
/** The saved process, unless another quote was picked on the journey itself: then a new one, and what was done with the first insurer stays in the log. */
export function processFor(raw: unknown, insurer: string, policyType: string, approved: boolean, since: string): Process {
  const p = readProcess(raw, insurer, policyType, since);
  if (!approved || !insurer || p.insurer.toLowerCase() === insurer.toLowerCase() || p.policy || (p.paid && p.uw.status !== "rejected")) return p;
  return { ...fresh(insurer, policyType, since), rejections: p.rejections, refunds: p.refunds, log: p.log };
}

export async function openRaw(tx: Tx, tenantId: string, id: string, lock = false): Promise<Open> {
  // Two people working the same one take turns; the second sees what the first did.
  if (lock) await tx.execute(sql`SELECT 1 FROM client_opportunities WHERE id = ${id}::uuid AND tenant_id = ${tenantId}::uuid FOR UPDATE`);
  const [opp] = await tx.select().from(clientOpportunities).where(and(eq(clientOpportunities.id, id), eq(clientOpportunities.tenantId, tenantId))).limit(1);
  const journey = opp ? journeyOf(opp) : null;
  if (!opp || opp.pipeline !== "insurance" || !journey) throw new IssuanceError("Not found", 404);
  const stage = (await ensureInstanceFor(tx, tenantId, "opportunity", id)).currentStageKey, k = KEY[journey];
  const rfq = await loadRfq(tx, tenantId, id), sd = (opp.stepDetails ?? {}) as StepDetails;
  const [row] = await tx.select().from(insuranceIssuance).where(and(eq(insuranceIssuance.opportunityId, id), eq(insuranceIssuance.tenantId, tenantId))).limit(1);
  const versions = (await tx.select().from(insuranceQuotationVersions).where(and(eq(insuranceQuotationVersions.opportunityId, id), eq(insuranceQuotationVersions.tenantId, tenantId))).orderBy(desc(insuranceQuotationVersions.version)))
    .map((v): VersionRow => ({ version: v.version, status: v.status, reason: v.reason, sharedOn: v.sharedOn, validTill: v.validTill, at: v.createdAt.toISOString(), quotes: v.quotes }));
  const steps = (sd.gi_quotation?.quotes ?? sd.li_quotation?.quotes) as Array<Record<string, unknown>> | undefined;
  const fromRfq = received(rfq?.quotes ?? []).map((q): Quote => ({ insurer: q.insurer, plan: q.plan, premium: q.premium, sumInsured: q.sumInsured ?? rfq!.sumInsured, recommended: q.recommended, covers: q.covers }));
  const quotes = fromRfq.length ? fromRfq : (Array.isArray(steps) ? steps : []).flatMap((q) => stepQuote(q, rfq) ?? []);
  const chosen = stepQuote((sd.gi_review?.chosen ?? sd.li_quotation?.chosen) as Record<string, unknown> | undefined, rfq);
  const { approved, facts } = standing(journey, opp.status, stage, !!chosen, !!row);
  const policyType = rfq?.policyType ?? text(sd[k.policy]?.policyType) ?? startingType(opp.product);
  // Approved when the journey came to the proposal step.
  const [h] = approved ? (await tx.execute(sql`
    SELECT max(entered_at) AS at FROM blueprint_stage_history WHERE tenant_id = ${tenantId}::uuid AND subject_type = 'opportunity' AND subject_id = ${id}::uuid AND stage_key = ${k.proposal}`)).rows as Array<{ at: string | Date | null }> : [];
  const process = processFor(row?.process, chosen?.insurer ?? "", policyType, approved, new Date(h?.at ?? Date.now()).toISOString());
  return { opp, journey, stage, rfq, policyType, quotes, chosen, approved, facts, process, alerts: row?.alerts ?? {}, versions, confirm: { hash: row?.confirmHash ?? null, expiresAt: row?.confirmExpiresAt ?? null } };
}
/** The same, for a person: 404 when the client is not theirs to see. */
export async function open(tx: Tx, s: SessionUser, id: string, lock = false, closedToo = false): Promise<Open> {
  await loadViewableOpportunity(tx, s, id);
  const o = await openRaw(tx, s.tenantId, id, lock);
  if (lock && !closedToo && o.opp.status !== "open") throw new IssuanceError(`This opportunity is already ${o.opp.status}.`, 409);
  return o;
}

export type People = { client: string; email: string | null; phone: string | null; investorType: string | null; sender: string; senderEmail: string | null; firm: string };
export async function peopleOf(tx: Tx, tenantId: string, investorId: string, userId: string): Promise<People> {
  const r = (await tx.execute(sql`
    SELECT i.name AS client, i.email, i.phone, i.investor_category AS type, u.name AS sender, u.email AS sender_email FROM investors i LEFT JOIN users u ON u.id = ${userId}::uuid AND u.tenant_id = i.tenant_id
     WHERE i.id = ${investorId}::uuid AND i.tenant_id = ${tenantId}::uuid`)).rows[0] as Record<string, string | null> | undefined;
  const b = await loadInsuranceBrand(tx, tenantId);
  return {
    client: r?.client ?? "", email: text(r?.email), phone: text(r?.phone), investorType: r?.type ?? null, sender: r?.sender?.replace(/\s*\([^)]*\)\s*$/, "") ?? "", senderEmail: text(r?.sender_email), firm: b.displayName || b.legalName || "",
  };
}
export const mailFacts = (o: Open, who: People): mails.MailFacts => ({
  client: who.client, firm: who.firm, sender: who.sender, insurer: o.process.insurer || o.chosen?.insurer || "", policyType: o.policyType,
  plan: o.chosen?.plan ?? null, premium: o.chosen?.premium ?? null, sumInsured: o.chosen?.sumInsured ?? null, covers: o.chosen?.covers ?? [],
});

const latestForm = async (tx: Tx, tenantId: string, id: string) => (await tx.select().from(insuranceClientForms).where(and(
  eq(insuranceClientForms.tenantId, tenantId), eq(insuranceClientForms.opportunityId, id), sql`${insuranceClientForms.status} <> 'cancelled'`)).limit(1))[0];
const answered = (f: Awaited<ReturnType<typeof latestForm>>) => (f && (f.status === "submitted" || f.status === "reviewed") ? f : undefined);

export async function writeProcess(tx: Tx, o: Open, p: Process, extra: Partial<typeof insuranceIssuance.$inferInsert> = {}): Promise<void> {
  const n = nextOf(p, o.facts);
  const row = { process: p as unknown as Record<string, unknown>, nextStep: n.step ? n.text : "", waitingOn: n.on, waitingSince: n.since ? new Date(n.since) : null, updatedAt: new Date(), ...extra };
  await tx.insert(insuranceIssuance).values({ opportunityId: o.opp.id, tenantId: o.opp.tenantId, ...row }).onConflictDoUpdate({ target: insuranceIssuance.opportunityId, set: row });
}

// ── The opportunity's journey follows ────────────────────────────────────

const stageNow = async (tx: Tx, o: Open): Promise<string> => (await ensureInstanceFor(tx, o.opp.tenantId, "opportunity", o.opp.id)).currentStageKey;
async function step(tx: Tx, who: Actor, o: Open, input: StepInput): Promise<void> {
  const r = await runStepAction(tx, { tenantId: who.tenantId, userId: who.userId }, o.opp.id, input);
  if (!r.ok) throw new IssuanceError(r.error, r.status);
}
/** Back to an earlier stage, one step at a time, as a person would. */
async function backTo(tx: Tx, who: Actor, o: Open, key: string): Promise<void> {
  for (let i = 0; i < 10 && reached(o.journey, await stageNow(tx, o), key) > 0; i++) await step(tx, who, o, { action: "move_back" });
}
const isLic = (insurer: string) => /\blic\b|life insurance corporation/i.test(insurer);
async function followJourney(tx: Tx, who: Actor, o: Open, before: Process, p: Process): Promise<void> {
  const settled = !!p.finalAt || p.noProposal, was = !!before.finalAt || before.noProposal;
  let stage = await stageNow(tx, o);
  const go = async (input: StepInput) => { await step(tx, who, o, input); stage = await stageNow(tx, o); };
  if (stage === "gi_payment" && was && !settled && !p.paid) await go({ action: "move_back" });
  if (stage === "gi_boe" && settled) await go({ action: "proposal_ready" });
  if (stage === "gi_payment" && p.paid) await go({ action: "payment_collected", amount: p.paid.amount, payMode: p.paid.mode, reference: p.paid.ref || null, on: p.paid.on });
  if (stage === "li_submitted" && settled && p.paid) await go({ action: "proposal_submitted", route: isLic(p.insurer) ? "lic_online" : "private", on: p.paid.on });
  if (stage === "li_medicals" && (!p.medical.need || p.medical.status === "done")) await go({ action: "medicals_done", tests: [p.medical.need ? p.medical.note || "Done" : "Not required"] });
  o.stage = stage;
  const past = (key: string) => reached(o.journey, stage, key) > 0, k = KEY[o.journey];
  o.facts = { ...o.facts, proposalDone: past(k.proposal), paidDone: past(k.paid), policyDone: past(k.policy), sentDone: past(k.sent) };
}

// ── Documents ────────────────────────────────────────────────────────────

export type Upload = { name: string; bytes: Buffer };
export type Stored = FileRef & { key: string; type: string; size: number };
export const UPLOAD_MAX_BYTES = 10 * 1024 * 1024;
export const MAIL_MAX_BYTES = 15 * 1024 * 1024;
export async function storeUploads(tenantId: string, client: string, uploads: Upload[], by: string): Promise<Stored[]> {
  for (const u of uploads) {
    const no = u.bytes.length > UPLOAD_MAX_BYTES ? `${u.name} is larger than 10 MB.` : whyNotFile(u.name, u.bytes);
    if (no) throw new IssuanceError(no);
  }
  const firm = uploads.length ? await firmFolderName(tenantId) : "", out: Stored[] = [];
  try {
    for (const u of uploads) {
      const f = { id: randomUUID(), name: u.name, key: vaultKey(tenantId, "kyc", `${randomUUID().slice(0, 8)}-${u.name}`, { firm, uploader: by, client, docType: "insurance" }), type: policyFileType(u.name)!, size: u.bytes.length };
      await putObject(f.key, u.bytes, f.type);
      out.push(f);
    }
  } catch (e) {
    await dropUploads(out);
    throw e;
  }
  return out;
}
export const dropUploads = (files: Stored[]) => Promise.all(files.map((f) => deleteObject(f.key).catch(() => {})));
export async function addDocuments(tx: Tx, o: Pick<Open, "opp">, files: Stored[], label: (f: Stored, i: number) => string, tags: string[], userId: string | null): Promise<void> {
  if (!files.length) return;
  await tx.insert(complianceDocuments).values(files.map((f, i) => ({
    id: f.id, tenantId: o.opp.tenantId, category: "kyd" as const, name: label(f, i), storageKey: f.key, mimeType: f.type, sizeBytes: String(f.size),
    relatedEntityType: "investor", relatedEntityId: o.opp.investorId, tags: ["insurance", ...tags], uploadedByUserId: userId,
  })));
}
async function documentsOf(tx: Tx, o: Pick<Open, "opp">, ids: string[]) {
  if (!ids.length) return [];
  const rows = await tx.select({ id: complianceDocuments.id, name: complianceDocuments.name, key: complianceDocuments.storageKey, type: complianceDocuments.mimeType }).from(complianceDocuments).where(and(
    eq(complianceDocuments.tenantId, o.opp.tenantId), eq(complianceDocuments.relatedEntityType, "investor"), eq(complianceDocuments.relatedEntityId, o.opp.investorId), inArray(complianceDocuments.id, ids)));
  if (rows.length !== new Set(ids).size) throw new IssuanceError("A chosen document is no longer on this client.", 404);
  return rows;
}
type Attachment = { filename: string; content: Buffer };
const EXT: Record<string, string> = { "application/pdf": ".pdf", "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp" };
const named = (name: string, type: string | null) => (/\.[a-z0-9]{2,5}$/i.test(name) ? name : `${name}${EXT[type ?? ""] ?? ""}`);
async function attach(docs: Array<{ name: string; key: string; type: string | null }>): Promise<Attachment[]> {
  const out = await Promise.all(docs.map(async (d) => ({ filename: named(d.name, d.type), content: await getObjectBytes(d.key) })));
  if (out.reduce((n, x) => n + x.content.length, 0) > MAIL_MAX_BYTES) throw new IssuanceError("The documents are over 15 MB together.");
  return out;
}

/** A document of this process or of the client's form, for a person who can see the opportunity. */
export async function readIssuanceFile(s: SessionUser, id: string, docId: string): Promise<{ name: string; type: string; bytes: Buffer }> {
  const d = await withTenant(s.tenantId, async (tx) => {
    const o = await open(tx, s, id), form = await latestForm(tx, s.tenantId, id);
    if (![...filesOf(o.process), ...(form?.files ?? [])].some((f) => f.id === docId)) throw new IssuanceError("Not found", 404);
    return (await documentsOf(tx, o, [docId]))[0];
  }, scopeOf(s));
  return { name: named(d.name, d.type), type: d.type ?? "application/octet-stream", bytes: await getObjectBytes(d.key) };
}

// ── Mails ────────────────────────────────────────────────────────────────

const NO_MAILBOX = "No mailbox is connected. Connect one in Settings, or tell them another way and record it here.";
const addresses = (raw: string | null | undefined): string[] => {
  const to = emailList(raw ?? "");
  if (!to?.length) throw new IssuanceError("Check the email address.");
  if (to.length > 5) throw new IssuanceError("Send it to five addresses at the most.");
  return to;
};
/** To the insurer, from the person's own mailbox. */
export async function mailInsurer(s: Pick<SessionUser, "tenantId" | "userId" | "branchId" | "roles">, to: string[], mail: mails.Mail, attachments: Attachment[], replyTo: string | null): Promise<void> {
  const sender = await withTenant(s.tenantId, (tx) => insuranceSender(tx, s.tenantId, s.userId), scopeOf(s));
  if (!sender.smtp && !sender.apiKey) throw new IssuanceError(NO_MAILBOX, 409);
  const [first, ...copy] = to;
  for (const recipient of [first, ...copy]) {
    try {
      await emailAdapter.send({
        tenantId: s.tenantId, recipient, category: "transactional", tokens: {}, rendered: { subject: mail.subject, text: mail.text, tokens: {} },
        inlineHtml: `<div style="font-family:Arial,sans-serif;font-size:14px;white-space:pre-wrap">${mail.text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</div>`,
        apiKey: sender.apiKey, smtp: sender.smtp, fromOverride: sender.fromEmail ?? sender.smtp?.user, fromNameOverride: sender.fromName, replyTo: sender.replyTo ?? replyTo ?? undefined,
        ...(attachments.length ? { attachments } : {}),
      });
    } catch (e) {
      throw new IssuanceError(`The mail to ${recipient} did not go: ${(e as Error).message.slice(0, 200)}`, 502);
    }
  }
}
/** To the client, with the consent and compliance checks every client mail gets. */
export async function mailClient(s: Pick<SessionUser, "tenantId" | "userId" | "branchId" | "roles">, investorId: string, who: People, mail: mails.Mail, attachments: Attachment[] = []): Promise<string> {
  if (!who.email) throw new IssuanceError("This client has no email. Share it another way.", 409);
  const out = await withTenant(s.tenantId, async (tx) => {
    const sender = await insuranceSender(tx, s.tenantId, s.userId);
    if (!sender.smtp && !sender.apiKey) throw new IssuanceError(NO_MAILBOX, 409);
    return composeAndSendEmail(tx, {
      tenantId: s.tenantId, subject: mail.subject, body: mail.text, about: "insurance", category: "transactional", recipient: who.email!, recipientName: who.client, investorId, actorUserId: s.userId, replyTo: who.senderEmail,
      ...(attachments.length ? { attachments } : {}),
    });
  }, scopeOf(s));
  // Thrown after the commit: the attempt stays on the client's mail record.
  if (out.status !== "sent" && out.status !== "queued") throw new IssuanceError(`The mail to the client did not go: ${String(out.reason ?? out.status).replace(/_/g, " ")}.`, 409);
  return who.email;
}

// ── What a person does ───────────────────────────────────────────────────

export type ActInput =
  | { do: "requested"; to?: string | null; note?: string | null; documentIds?: string[] }
  | { do: "proposal" } | { do: "no_proposal" } | { do: "need_proposal" } | { do: "final" } | { do: "uw_off" } | { do: "agreed" } | { do: "resubmit" } | { do: "undo_decline" }
  | { do: "changes"; note: string; to?: string | null }
  | { do: "check"; mail: boolean }
  | { do: "check_answer"; ok: boolean; note?: string | null }
  | { do: "link"; url?: string | null; dueOn?: string | null; mail: boolean; extra?: boolean }
  | { do: "paid"; on: string; amount: number; mode: PayMode; ref?: string | null; extra?: boolean; to?: string | null; mail: boolean }
  | { do: "medical"; need: boolean; status: MedicalStatus; on?: string | null; note?: string | null; mail: boolean }
  | { do: "underwriting"; status: UwStatus; note?: string | null; extra?: number | null; again?: string | null; refund?: number | null; mail: boolean }
  | { do: "answered"; note?: string | null }
  | { do: "refunded"; index: number; amount: number; on: string; ref?: string | null; mail: boolean }
  | { do: "another_insurer"; insurer: string }
  | { do: "policy"; no: string; startOn: string; renewalOn?: string | null; premium?: number | null; sumAssured?: number | null; frequency?: string | null; termYears?: number | null; payTermYears?: number | null; maturityOn?: string | null; checks: string[]; mail: boolean }
  | { do: "policy_sent"; mail: boolean };

const NEEDS_FILE = new Set<ActInput["do"]>(["proposal", "policy"]);
const TAKES_FILES = new Set<ActInput["do"]>(["proposal", "policy", "paid", "medical"]);

function toAction(a: ActInput, files: FileRef[], who: People, policyId = ""): Action {
  switch (a.do) {
    case "requested": return { do: "requested", to: a.to ?? "", note: a.note };
    case "proposal": return { do: "proposal", file: files[0] };
    case "changes": return { do: "changes", note: a.note, mailed: !!a.to };
    case "check": return { do: "check_sent", to: a.mail ? who.email ?? "" : "" };
    case "check_answer": return { do: "check_answer", ok: a.ok, note: a.note, by: `${who.client} (told to ${who.sender || "us"})` };
    case "link": return { do: "link", url: a.url, dueOn: a.dueOn, extra: a.extra, to: a.mail ? who.email ?? "" : "" };
    case "paid": return { do: "paid", on: a.on, amount: a.amount, mode: a.mode, ref: a.ref, extra: a.extra, files };
    case "medical": return { do: "medical", need: a.need, status: a.status, on: a.on, note: a.note, files };
    case "policy": return { do: "policy", id: policyId, no: a.no.trim(), file: files[0] };
    case "policy_sent": return { do: "policy_sent", to: a.mail ? who.email ?? "" : "" };
    default: return a;
  }
}

const ctxOf = (o: Open) => ({ now: new Date().toISOString(), today: istDay(), policyType: o.policyType, facts: o.facts });
const needApproved = (o: Open) => { if (!o.approved) throw new IssuanceError("The client has not picked a quote yet.", 409); };
const reference = (o: Open): string => o.rfq?.rfqNo ?? o.opp.id.slice(0, 8);

/** Writes one action: the process, the journey, the log. */
export async function perform(tx: Tx, who: Actor, o: Open, action: Action, extra: Partial<typeof insuranceIssuance.$inferInsert> = {}): Promise<void> {
  const before = o.process, r = applyAction(before, action, ctxOf(o));
  const p = withLog(r.process, { at: new Date().toISOString(), by: who.name, text: r.log });
  if (action.do === "another_insurer") await chooseAgain(tx, who, o, action.insurer);
  // The premium came back and is paid again: the journey returns to that step.
  if (action.do === "resubmit" && cameBack(before)) await backTo(tx, who, o, o.journey === "ins_life" ? KEY.ins_life.proposal : KEY.ins_general.paid);
  await followJourney(tx, who, o, before, p);
  o.process = p;
  await writeProcess(tx, o, p, extra);
  await recordAudit(tx, { tenantId: who.tenantId, actorUserId: who.userId, action: `insurance_issuance.${action.do}`, entityType: "opportunity", entityId: o.opp.id, after: { note: r.log } });
}
async function chooseAgain(tx: Tx, who: Actor, o: Open, insurer: string): Promise<void> {
  const q = o.quotes.find((x) => x.insurer.toLowerCase() === insurer.toLowerCase());
  if (!q || !(Number(q.premium) > 0)) throw new IssuanceError("There is no quote from that insurer. Revise the quotation first.", 409);
  if (o.journey === "ins_life") {
    await backTo(tx, who, o, "li_quotation");
    await step(tx, who, o, { action: "quote_eligibility", insurer: q.insurer, plan: q.plan, premium: q.premium, sumAssured: q.sumInsured });
  } else {
    const list = (((o.opp.stepDetails ?? {}) as StepDetails).gi_quotation?.quotes ?? []) as Array<{ insurer?: string }>;
    const index = list.findIndex((x) => x.insurer?.toLowerCase() === q.insurer.toLowerCase());
    if (index < 0) {
      await backTo(tx, who, o, "gi_quotation");
      await step(tx, who, o, { action: "quotes_ready", quotes: o.quotes.map((x) => ({ insurer: x.insurer, plan: x.plan, premium: x.premium, sumAssured: x.sumInsured })) });
      await step(tx, who, o, { action: "quote_chosen", quoteIndex: o.quotes.indexOf(q) });
    } else {
      await backTo(tx, who, o, "gi_review");
      await step(tx, who, o, { action: "quote_chosen", quoteIndex: index });
    }
  }
  o.chosen = q;
}

/** The people the client's form names, as the policy lists its insured. */
const insuredFrom = (answers: Record<string, unknown> | undefined): Array<Record<string, string>> => {
  const rows = (Array.isArray(answers?.members) ? answers.members : Array.isArray(answers?.travellers) ? answers.travellers : []) as Array<Record<string, unknown>>;
  const t = (v: unknown) => String(v ?? "").trim();
  if (rows.length) return rows.map((r) => ({ name: t(r.name), relation: t(r.relation), dob: t(r.dob), gender: t(r.gender) })).filter((r) => r.name);
  return answers && t(answers.full_name) ? [{ name: t(answers.full_name), relation: "Self", dob: t(answers.dob), gender: t(answers.gender) }] : [];
};
const PEOPLE_COVER = new Set(["health", "critical_illness", "personal_accident", "travel", "term", "endowment", "money_back", "ulip", "life_other"]);

async function issuePolicy(tx: Tx, s: SessionUser, who: Actor, o: Open, a: Extract<ActInput, { do: "policy" }>, file: Stored): Promise<string> {
  // Life: the medical and the decision are behind us once the policy is here.
  if (o.journey === "ins_life") {
    const p = o.process, seen: Process = { ...p, medical: { ...p.medical, need: p.medical.need && p.medical.status === "done" } };
    await followJourney(tx, who, o, seen, seen);
  }
  await step(tx, who, o, {
    action: "policy_issued", policyNo: a.no, insurer: o.process.insurer, plan: o.chosen?.plan ?? null, policyType: o.policyType, premium: a.premium ?? o.chosen?.premium ?? null, sumAssured: a.sumAssured ?? o.chosen?.sumInsured ?? null,
    frequency: a.frequency ?? null, startOn: a.startOn, renewalOn: a.renewalOn ?? null, maturityOn: a.maturityOn ?? null, termYears: a.termYears ?? null, payTermYears: a.payTermYears ?? null,
  });
  const [opp] = await tx.select({ d: clientOpportunities.stepDetails }).from(clientOpportunities).where(eq(clientOpportunities.id, o.opp.id)).limit(1);
  const policyId = text(((opp?.d ?? {}) as StepDetails)[KEY[o.journey].policy]?.policyId);
  if (!policyId) throw new IssuanceError("The policy was not recorded. Try again.", 500);
  if (o.journey === "ins_general") await step(tx, who, o, { action: "policy_verified", checks: a.checks });

  // The copy on the policy itself, and the people it covers.
  const form = answered(await latestForm(tx, s.tenantId, o.opp.id)), insured = PEOPLE_COVER.has(o.policyType) ? insuredFrom(form?.answers) : [];
  const fileId = randomUUID(), entry = { fileId, name: file.name, url: "", size: file.size, kind: "policy", uploadedAt: new Date().toISOString() };
  await putObject(policyFileKey(s.tenantId, policyId, fileId), await getObjectBytes(file.key), file.type);
  // Its vehicle, trip and nominee, as the client wrote them, where the policy has nothing yet.
  const [made] = await tx.select({ details: insurancePolicies.details, nominee: insurancePolicies.nomineeName }).from(insurancePolicies).where(and(eq(insurancePolicies.id, policyId), eq(insurancePolicies.tenantId, s.tenantId))).limit(1);
  const theirs = form ? carryFromForm(o.policyType, form.answers) : { details: {}, nominees: [] }, had = (made?.details ?? {}) as Record<string, unknown>;
  const blanks = Object.fromEntries(Object.entries(theirs.details).filter(([k]) => had[k] == null || had[k] === ""));
  const trip = o.policyType === "travel" ? tripDetails(form?.answers ?? null, o.rfq?.details ?? null) : {};
  const first = made?.nominee ? undefined : theirs.nominees[0];
  const more = { ...blanks, ...trip, ...(first ? { nominees: theirs.nominees.map((x) => ({ ...x, email: "" })) } : {}) };
  if (Object.keys(more).length) {
    await tx.update(insurancePolicies).set({
      details: { ...had, ...more }, ...(first ? { nomineeName: first.name, nomineeRelation: first.relation || null, nomineeDob: first.dob || null, nomineeShare: Number(first.share) || 100 } : {}),
    }).where(and(eq(insurancePolicies.id, policyId), eq(insurancePolicies.tenantId, s.tenantId)));
  }
  await tx.update(insurancePolicies).set({
    documents: sql`COALESCE(${insurancePolicies.documents}, '[]'::jsonb) || ${JSON.stringify([entry])}::jsonb`,
    ...(insured.length ? { details: sql`CASE WHEN jsonb_typeof(${insurancePolicies.details} -> 'insuredMembers') = 'array' AND ${insurancePolicies.details} -> 'insuredMembers' <> '[]'::jsonb THEN ${insurancePolicies.details}
      ELSE COALESCE(${insurancePolicies.details}, '{}'::jsonb) || ${JSON.stringify({ insuredMembers: insured })}::jsonb END` } : {}),
    updatedAt: new Date(),
  }).where(and(eq(insurancePolicies.id, policyId), eq(insurancePolicies.tenantId, s.tenantId)));
  return policyId;
}

const LABEL: Partial<Record<ActInput["do"], (o: Open, f: Stored) => string>> = {
  proposal: (o) => `Proposal version ${(o.process.proposals.at(-1)?.v ?? 0) + 1} - ${o.process.insurer}`,
  paid: (o, f) => `Payment proof - ${o.process.insurer} - ${f.name}`,
  medical: (_o, f) => `Medical report - ${f.name}`,
  policy: (o) => `Policy - ${o.process.insurer}`,
};

export async function act(s: SessionUser, id: string, a: ActInput, uploads: Upload[] = []): Promise<{ view: IssuanceView; url?: string; warnings: string[] }> {
  if (NEEDS_FILE.has(a.do) && !uploads.length) throw new IssuanceError("Choose the file.");
  if (uploads.length > (NEEDS_FILE.has(a.do) ? 1 : TAKES_FILES.has(a.do) ? 5 : 0)) throw new IssuanceError(TAKES_FILES.has(a.do) ? "Too many files." : "No file is needed here.");
  if (a.do === "requested" && a.documentIds?.length && !can(s.roles, "document.view", s.permissions)) throw new IssuanceError("You can't open this client's documents.", 403);
  const insurerTo = "to" in a && a.to?.trim() ? addresses(a.to) : [];

  // Is it allowed? Nothing is stored or mailed when it is not.
  const plan = await withTenant(s.tenantId, async (tx) => {
    const o = await open(tx, s, id, true, a.do === "refunded");
    needApproved(o);
    const who = await peopleOf(tx, s.tenantId, o.opp.investorId, s.userId);
    applyAction(o.process, toAction(a, uploads.map((u) => ({ id: "", name: u.name })), who, "new"), ctxOf(o));
    const form = answered(await latestForm(tx, s.tenantId, id)), settings = await loadIssuanceSettings(tx, s.tenantId);
    const wanted = a.do === "requested" ? [...new Set([...(insurerTo.length ? (form?.files ?? []).map((f) => f.id) : []), ...(a.documentIds ?? [])])]
      : a.do === "check" && a.mail ? [o.process.proposals.at(-1)!.file.id] : a.do === "policy_sent" && a.mail ? [o.process.policy!.file.id] : [];
    const [policy] = a.do === "policy_sent" ? await tx.select({ from: insurancePolicies.policyStartDate, to: insurancePolicies.nextPremiumDueDate, premium: insurancePolicies.annualPremium, sum: insurancePolicies.sumAssured })
      .from(insurancePolicies).where(and(eq(insurancePolicies.id, o.process.policy!.id), eq(insurancePolicies.tenantId, s.tenantId))).limit(1) : [];
    const answers: AnswerBlock[] = form ? answerBlocks(effectiveForm(form.formKey, settings.forms, who.firm), form.answers) : [];
    return { o, who, answers, docs: await documentsOf(tx, o, wanted), policy, linkDays: settings.linkDays };
  }, scopeOf(s));
  const { o, who } = plan, f = mailFacts(o, who), ref = reference(o), me: Actor = { tenantId: s.tenantId, userId: s.userId, name: who.sender };

  // A mail that IS the step goes first: it is recorded only once it has gone.
  let url: string | undefined, extra: Partial<typeof insuranceIssuance.$inferInsert> = {};
  if (a.do === "requested" && insurerTo.length) {
    const files = await attach(plan.docs);
    await mailInsurer(s, insurerTo, mails.requestMail(f, { ref, answers: plan.answers, files: files.map((x) => x.filename), note: a.note?.trim() || undefined }), files, who.senderEmail);
  } else if (a.do === "changes" && insurerTo.length) {
    await mailInsurer(s, insurerTo, mails.correctionMail(f, { ref, version: o.process.proposals.at(-1)!.v, note: a.note.trim() }), [], who.senderEmail);
  } else if (a.do === "check") {
    const token = newToken(), till = new Date(Date.now() + plan.linkDays * 864e5);
    url = publicUrl(`/policy-check/${token}`);
    extra = { confirmHash: hashToken(token), confirmExpiresAt: till };
    if (a.mail) {
      // The link must work the moment the mail is read.
      await withTenant(s.tenantId, async (tx) => { const now = await open(tx, s, id, true); await writeProcess(tx, now, now.process, extra); }, scopeOf(s));
      await mailClient(s, o.opp.investorId, who, mails.checkMail(f, { url, till: istDay(till), version: o.process.proposals.at(-1)!.v }), await attach(plan.docs));
    }
  } else if (a.do === "link" && a.mail) {
    await mailClient(s, o.opp.investorId, who, mails.linkMail(f, { url: a.url?.trim() ?? "", dueOn: a.dueOn ?? "", extra: a.extra ? o.process.uw.extra : null }));
  } else if (a.do === "policy_sent" && a.mail) {
    await mailClient(s, o.opp.investorId, who, mails.policyMail({ ...f, premium: num(plan.policy?.premium) ?? f.premium, sumInsured: num(plan.policy?.sum) ?? f.sumInsured }, { no: o.process.policy!.no, from: plan.policy?.from ?? "", to: plan.policy?.to ?? "" }), await attach(plan.docs));
  }

  const stored = await storeUploads(s.tenantId, who.client, uploads, who.sender);
  let view: IssuanceView, after: Open;
  try {
    ({ view, after } = await withTenant(s.tenantId, async (tx) => {
      const now = await open(tx, s, id, true, a.do === "refunded");
      needApproved(now);
      await addDocuments(tx, now, stored, (x) => LABEL[a.do]?.(now, x) ?? x.name, [a.do], s.userId);
      const refs = stored.map(({ id: docId, name }) => ({ id: docId, name }));
      const policyId = a.do === "policy" ? await issuePolicy(tx, s, me, now, a, stored[0]) : "";
      await perform(tx, me, now, toAction(a, refs, who, policyId), extra);
      if (a.do === "policy_sent" && now.stage === "gi_sent") await step(tx, me, now, { action: "policy_sent", documentId: now.process.policy!.file.id });
      return { view: await viewOf(tx, s, a.do === "policy_sent" ? await open(tx, s, id) : now), after: now };
    }, scopeOf(s)));
  } catch (e) {
    await dropUploads(stored);
    throw e;
  }

  // The rest only tell someone about a step already recorded.
  const warnings: string[] = [], tell = async (send: () => Promise<unknown>) => { try { await send(); } catch (e) { warnings.push((e as Error).message); } };
  const toClient = (mail: mails.Mail) => tell(() => mailClient(s, o.opp.investorId, who, mail));
  const p = after.process;
  if (a.do === "paid") {
    const paid = a.extra ? p.uw.extraPaid! : p.paid!;
    if (insurerTo.length) await tell(async () => mailInsurer(s, insurerTo, mails.paidMail(f, { ref, paid, extra: a.extra }), await attach(stored), who.senderEmail));
    if (a.mail) await toClient(mails.thanksMail(f, { paid, extra: a.extra }));
  } else if (a.do === "medical" && a.mail && a.need) await toClient(mails.medicalMail(f, { on: a.on ?? "", note: a.note?.trim() ?? "" }));
  else if (a.do === "underwriting" && a.mail) {
    const note = a.note?.trim() ?? "";
    if (a.status === "query") await toClient(mails.queryMail(f, { note }));
    if (a.status === "conditions") await toClient(mails.termsMail(f, { note, extra: a.extra ?? null }));
    if (a.status === "postponed") await toClient(mails.postponedMail(f, { note, again: a.again ?? "" }));
  } else if (a.do === "refunded" && a.mail) await toClient(mails.refundMail(f, p.refunds[a.index]));
  else if (a.do === "policy" && a.mail) {
    try {
      const sent = await act(s, id, { do: "policy_sent", mail: true });
      view = sent.view;
    } catch (e) { warnings.push((e as Error).message); }
  }
  return { view, url, warnings };
}

// ── The quotation's versions ─────────────────────────────────────────────

export type QuotationInput = { do: "revise" } | { do: "reject"; reason: string } | { do: "reopen" } | { do: "extend" };
export async function quotationAct(s: SessionUser, id: string, a: QuotationInput): Promise<IssuanceView> {
  return withTenant(s.tenantId, async (tx) => {
    const o = await open(tx, s, id, true), who = await peopleOf(tx, s.tenantId, o.opp.investorId, s.userId), me: Actor = { tenantId: s.tenantId, userId: s.userId, name: who.sender };
    if (!o.quotes.length) throw new IssuanceError("Enter at least one quote first.", 409);
    if (o.approved && (isPaid(o.process, o.facts) || o.process.policy)) throw new IssuanceError("The payment is already recorded.", 409);
    const at = currentVersion(o.versions), today = istDay(), mine = and(eq(insuranceQuotationVersions.tenantId, s.tenantId), eq(insuranceQuotationVersions.opportunityId, id), eq(insuranceQuotationVersions.version, at.version));
    const snapshot = {
      tenantId: s.tenantId, opportunityId: id, version: at.version, quotes: o.quotes.map(({ covers: _covers, ...q }) => q), sharedOn: o.rfq?.sharedAt ? istDay(o.rfq.sharedAt) : null, validTill: o.rfq?.validTill ?? null, createdBy: s.userId,
    };
    const rfqSet = (set: Partial<typeof insuranceRfqs.$inferInsert>) => tx.update(insuranceRfqs).set({ ...set, updatedAt: new Date() }).where(and(eq(insuranceRfqs.opportunityId, id), eq(insuranceRfqs.tenantId, s.tenantId)));
    let log: string;
    if (a.do === "reject") {
      if (o.approved) throw new IssuanceError("The client has already picked a quote. Revise the quotation instead.", 409);
      if (at.rejected != null) throw new IssuanceError("This version is already turned down.", 409);
      if (!a.reason.trim()) throw new IssuanceError("Pick why the client said no.");
      await tx.insert(insuranceQuotationVersions).values({ ...snapshot, status: "rejected", reason: a.reason.trim() });
      log = `Quotation v${at.version} turned down: ${a.reason.trim()}`;
    } else if (a.do === "extend") {
      if (!o.rfq || o.approved || at.rejected != null) throw new IssuanceError("This quotation can't be extended.", 409);
      const till = addDays(o.rfq.validTill && o.rfq.validTill > today ? o.rfq.validTill : today, VALID_DAYS);
      await rfqSet({ validTill: till, alerts: {} });
      log = `Quotation v${at.version} valid until ${till.split("-").reverse().join("-")}`;
    } else if (a.do === "reopen") {
      const expired = !!o.rfq?.validTill && o.rfq.validTill < today;
      if (o.approved || (at.rejected == null && !expired)) throw new IssuanceError("This quotation is already open.", 409);
      if (at.rejected != null) await tx.delete(insuranceQuotationVersions).where(mine);
      if (o.rfq && (expired || !o.rfq.validTill)) await rfqSet({ validTill: addDays(today, VALID_DAYS), alerts: {} });
      log = `Quotation v${at.version} open again`;
    } else {
      if (at.rejected != null) await tx.update(insuranceQuotationVersions).set({ status: "superseded", updatedAt: new Date() }).where(mine);
      else await tx.insert(insuranceQuotationVersions).values({ ...snapshot, status: "superseded" });
      await backTo(tx, me, o, KEY[o.journey].quote);
      await tx.execute(sql`UPDATE client_opportunities SET step_details = (COALESCE(step_details, '{}'::jsonb) #- '{gi_review,chosen}') #- '{li_quotation,chosen}', updated_at = now() WHERE id = ${id}::uuid AND tenant_id = ${s.tenantId}::uuid`);
      if (o.rfq) await rfqSet({ sharedAt: null, validTill: addDays(today, VALID_DAYS), alerts: {} });
      log = `Quotation v${at.version + 1} started`;
    }
    const line = { at: new Date().toISOString(), by: who.sender, text: log };
    const p = a.do === "revise" ? withLog({ ...fresh("", o.policyType, line.at), rejections: o.process.rejections, refunds: o.process.refunds, log: o.process.log }, line) : withLog(o.process, line);
    const now = await open(tx, s, id);
    await writeProcess(tx, now, p, a.do === "revise" ? { confirmHash: null, confirmExpiresAt: null } : {});
    await recordAudit(tx, { tenantId: s.tenantId, actorUserId: s.userId, action: `insurance_quotation.${a.do}`, entityType: "opportunity", entityId: id, after: { version: at.version, ...(a.do === "reject" ? { reason: a.reason } : {}) } });
    return viewOf(tx, s, await open(tx, s, id));
  }, scopeOf(s));
}

// ── What the card shows ──────────────────────────────────────────────────

export type FormView = {
  id: string; formKey: string; label: string; status: "ready" | "sent" | "opened" | "submitted" | "reviewed"; expired: boolean; expiresOn: string; sentAt: string | null; sentTo: string | null; openedAt: string | null; submittedAt: string | null;
  answers: AnswerBlock[]; conflicts: Array<{ map: string; label: string; onFile: string; answer: string }>; files: Array<{ id: string; name: string; label: string }>;
};
export type IssuanceView = {
  open: boolean; approved: boolean; journey: InsuranceJourney; policyType: string; client: { name: string; email: string | null; phone: string | null }; insurerEmail: string;
  chosen: { insurer: string; plan: string | null; premium: number | null; sumInsured: number | null } | null;
  /** Insurers the client may still go to after a refusal. */
  others: string[];
  process: Process; next: Next; steps: StepView[]; files: Array<FileRef & { what: string }>; trip: Trip | null;
  quotation: { version: number; status: "draft" | "client" | "expired" | "rejected" | "approved"; reason: string | null; sharedOn: string | null; validTill: string | null; canRevise: boolean; earlier: VersionRow[] } | null;
  /** The one kept with the request for quotes. */
  paymentLink: string;
  form: FormView | null; formKey: string; documents: Array<{ id: string; name: string }>; today: string;
};

/** The form that fits what was bought. */
export function suggestedForm(o: Open): string {
  const d = o.rfq?.details ?? {}, m = String(d.members ?? "");
  const members = o.rfq?.schedules?.health_members?.length || Number(/[0-9]+/.exec(m)?.[0] ?? 0) || m.split(/[,\n]+/).filter((x) => x.trim()).length;
  const kind = [o.chosen?.plan, d.plan_type, d.line, ...(o.policyType === "fire" ? [d.cover_type, d.occupancy] : [])].filter(Boolean).join(" ");
  return suggestForm({ policyType: o.policyType, product: o.opp.product, plan: kind, members, vehicle: d.vehicle_class });
}

export async function viewOf(tx: Tx, s: SessionUser, o: Open): Promise<IssuanceView> {
  const who = await peopleOf(tx, s.tenantId, o.opp.investorId, s.userId), f = await latestForm(tx, s.tenantId, o.opp.id), settings = await loadIssuanceSettings(tx, s.tenantId), done = answered(f), today = istDay();
  const at = currentVersion(o.versions), insurer = o.process.insurer || o.chosen?.insurer || "";
  const documents = can(s.roles, "document.view", s.permissions)
    ? await tx.select({ id: complianceDocuments.id, name: complianceDocuments.name }).from(complianceDocuments).where(and(
      eq(complianceDocuments.tenantId, s.tenantId), eq(complianceDocuments.relatedEntityType, "investor"), eq(complianceDocuments.relatedEntityId, o.opp.investorId), isNull(complianceDocuments.supersededById)))
      .orderBy(desc(complianceDocuments.createdAt), asc(complianceDocuments.name)).limit(60)
    : [];
  return {
    open: o.facts.open, approved: o.approved, journey: o.journey, policyType: o.policyType, client: { name: who.client, email: who.email, phone: who.phone },
    insurerEmail: insurer ? o.rfq?.quotes.find((q) => q.insurer.toLowerCase() === insurer.toLowerCase())?.email || emailFor(await insurerEmails(tx, s.tenantId), insurer, o.policyType) || "" : "",
    chosen: o.chosen && { insurer: o.chosen.insurer, plan: o.chosen.plan, premium: o.chosen.premium, sumInsured: o.chosen.sumInsured },
    others: o.quotes.filter((q) => Number(q.premium) > 0 && q.insurer.toLowerCase() !== insurer.toLowerCase() && !declinedBefore(o.process, q.insurer)).map((q) => q.insurer),
    process: o.process, next: o.approved ? nextOf(o.process, o.facts) : { step: "", on: "", since: null, text: "" }, steps: o.approved ? stepsOf(o.process, o.facts) : [], files: filesOf(o.process),
    trip: tripOf(o.policyType, done?.answers ?? null, o.rfq?.details ?? null),
    quotation: o.quotes.length ? {
      version: at.version, reason: at.rejected, sharedOn: o.rfq?.sharedAt ? istDay(o.rfq.sharedAt) : null, validTill: o.rfq?.validTill ?? null,
      status: o.approved ? "approved" : at.rejected != null ? "rejected" : o.rfq?.validTill && o.rfq.validTill < today ? "expired" : o.rfq?.sharedAt || o.stage === "gi_review" ? "client" : "draft",
      canRevise: o.facts.open && !(o.approved && isPaid(o.process, o.facts)) && !o.process.policy, earlier: o.versions.filter((v) => v.status === "superseded"),
    } : null,
    form: f ? {
      id: f.id, formKey: f.formKey, label: effectiveForm(f.formKey, settings.forms).label, status: f.status as FormView["status"], expired: f.expiresAt.getTime() < Date.now(), expiresOn: istDay(f.expiresAt),
      sentAt: iso(f.sentAt), sentTo: f.sentTo, openedAt: iso(f.openedAt), submittedAt: iso(f.submittedAt), answers: done ? answerBlocks(effectiveForm(f.formKey, settings.forms, who.firm), f.answers) : [],
      conflicts: f.conflicts, files: f.files.map(({ id, name, label }) => ({ id, name, label })),
    } : null,
    paymentLink: /^https:/i.test(o.rfq?.paymentLink ?? "") ? o.rfq!.paymentLink! : "",
    formKey: suggestedForm(o),
    // What came with the form goes to the insurer anyway.
    documents: done ? documents.filter((d) => !done.files.some((x) => x.id === d.id)) : documents, today,
  };
}
export const loadIssuance = async (tx: Tx, s: SessionUser, id: string): Promise<IssuanceView> => viewOf(tx, s, await open(tx, s, id));
