/**
 * The private form a client fills after choosing a quote, and the link where
 * they check the insurer's proposal. The staff side runs as the person; the
 * public side is found by the token's hash and then works inside that firm.
 */

import { and, eq, inArray, sql } from "drizzle-orm";
import { withSystem, withTenant, type Tx } from "@/db/client";
import { insuranceClientForms, insuranceIssuance, investors, users } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth/session";
import { loadInsuranceBrand } from "../brand";
import { decrypt, encrypt } from "@/lib/crypto";
import { canNominate } from "@/lib/investors/client-types";
import { createNotification } from "@/lib/notifications/create";
import { CONSENT_REQUIRED_ERROR, recordFormConsent } from "@/lib/privacy/consent";
import { getObjectBytes } from "@/lib/storage/s3";
import { isAllowedDocType } from "@/lib/storage/file-sniff";
import { typeLabel } from "../rfq/core";
import { formStart } from "./carry";
import { IssuanceError, withLog } from "./core";
import { type Answers, checkAnswers, compareWithClient, type Conflict, fieldShown, type FileCount, keepAnswers, type OnFile, type Problem, rowsOf } from "./form-check";
import { effectiveForm, FORMS, type FormSection } from "./forms";
import * as mails from "./mails";
import {
  addDocuments, dropUploads, hashToken, istDay, issuanceEnabled, type IssuanceView, loadIssuanceSettings, mailClient, mailFacts, newToken, open, openRaw, type Open, peopleOf, perform, publicUrl, scopeOf, storeUploads,
  type Upload, viewOf, writeProcess,
} from "./service";

type FormRow = typeof insuranceClientForms.$inferSelect;
type InvestorRow = typeof investors.$inferSelect;
const LIVE = ["ready", "sent", "opened"] as const;
const formUrl = (token: string) => publicUrl(`/policy-form/${token}`);
const text = (v: unknown) => String(v ?? "").trim();

// ── Our side ─────────────────────────────────────────────────────────────

export type FormInput =
  | { do: "create"; formKey: string; mail: boolean }
  | { do: "send" | "link" | "cancel" | "review" | "reopen" }
  | { do: "apply"; maps: string[] };

const formOf = async (tx: Tx, tenantId: string, id: string): Promise<FormRow | undefined> =>
  (await tx.select().from(insuranceClientForms).where(and(eq(insuranceClientForms.tenantId, tenantId), eq(insuranceClientForms.opportunityId, id), sql`${insuranceClientForms.status} <> 'cancelled'`)).limit(1))[0];
async function logLine(tx: Tx, o: Open, by: string, log: string): Promise<void> {
  o.process = withLog(o.process, { at: new Date().toISOString(), by, text: log });
  await writeProcess(tx, o, o.process);
}

type Sender = Pick<SessionUser, "tenantId" | "userId" | "branchId" | "roles">;
/** Mails the form's link; a second time it reads as a reminder. */
export async function sendForm(s: Sender, id: string): Promise<string> {
  const p = await withTenant(s.tenantId, async (tx) => {
    const o = await openRaw(tx, s.tenantId, id), row = await formOf(tx, s.tenantId, id);
    if (!row || !(LIVE as readonly string[]).includes(row.status)) throw new IssuanceError("There is no form waiting to be filled.", 409);
    const settings = await loadIssuanceSettings(tx, s.tenantId), who = await peopleOf(tx, s.tenantId, o.opp.investorId, s.userId);
    // The same link stays good for its full time from the day it is sent.
    const till = new Date(Math.max(row.expiresAt.getTime(), Date.now() + settings.linkDays * 864e5));
    await tx.update(insuranceClientForms).set({ expiresAt: till, updatedAt: new Date() }).where(eq(insuranceClientForms.id, row.id));
    return { o, row, who, till, form: effectiveForm(row.formKey, settings.forms, who.firm) };
  }, scopeOf(s));
  const to = await mailClient(s, p.o.opp.investorId, p.who, mails.formMail(mailFacts(p.o, p.who), {
    url: formUrl(decrypt(p.row.tokenEnc)), till: istDay(p.till), minutes: p.form.minutes, needs: p.form.needs, again: !!p.row.sentAt,
  }));
  await withTenant(s.tenantId, async (tx) => {
    await tx.update(insuranceClientForms).set({ status: sql`CASE WHEN ${insuranceClientForms.status} = 'ready' THEN 'sent' ELSE ${insuranceClientForms.status} END`, sentAt: new Date(), sentTo: to, updatedAt: new Date() })
      .where(and(eq(insuranceClientForms.id, p.row.id), eq(insuranceClientForms.tenantId, s.tenantId)));
    await logLine(tx, await openRaw(tx, s.tenantId, id, true), p.who.sender, `${p.row.sentAt ? "Reminder for the form" : "Form"} sent to the client (${to})`);
  }, scopeOf(s));
  return to;
}

/** A fresh form for the client. The caller has checked that a quote is approved. */
export async function makeForm(tx: Tx, o: Open, formKey: string, userId: string, by: string): Promise<string> {
  const { linkDays } = await loadIssuanceSettings(tx, o.opp.tenantId), token = newToken();
  await tx.update(insuranceClientForms).set({ status: "cancelled", updatedAt: new Date() }).where(and(eq(insuranceClientForms.tenantId, o.opp.tenantId), eq(insuranceClientForms.opportunityId, o.opp.id), inArray(insuranceClientForms.status, [...LIVE])));
  await tx.insert(insuranceClientForms).values({
    tenantId: o.opp.tenantId, opportunityId: o.opp.id, formKey, tokenHash: hashToken(token), tokenEnc: encrypt(token), expiresAt: new Date(Date.now() + linkDays * 864e5), createdBy: userId,
  });
  await logLine(tx, o, by, `Client form made: ${FORMS[formKey].label}`);
  return token;
}

export async function formAct(s: SessionUser, id: string, a: FormInput): Promise<{ view: IssuanceView; url?: string; warnings: string[] }> {
  let url: string | undefined;
  await withTenant(s.tenantId, async (tx) => {
    const o = await open(tx, s, id, true), row = await formOf(tx, s.tenantId, id), who = await peopleOf(tx, s.tenantId, o.opp.investorId, s.userId);
    if (!o.approved) throw new IssuanceError("The client has not picked a quote yet.", 409);
    const live = !!row && (LIVE as readonly string[]).includes(row.status), back = !!row && !live;
    const set = async (v: Partial<typeof insuranceClientForms.$inferInsert>, log: string) => {
      await tx.update(insuranceClientForms).set({ ...v, updatedAt: new Date() }).where(and(eq(insuranceClientForms.id, row!.id), eq(insuranceClientForms.tenantId, s.tenantId)));
      await logLine(tx, o, who.sender, log);
    };
    if (a.do === "create") {
      if (!FORMS[a.formKey]) throw new IssuanceError("Pick a form.");
      if (back) throw new IssuanceError("The client has already filled the form.", 409);
      url = formUrl(await makeForm(tx, o, a.formKey, s.userId, who.sender));
    } else if (!row) throw new IssuanceError("There is no form yet.", 409);
    else if (a.do === "link") {
      if (!live) throw new IssuanceError("The client has already filled the form.", 409);
      const { linkDays } = await loadIssuanceSettings(tx, s.tenantId);
      if (row.expiresAt.getTime() < Date.now()) await set({ expiresAt: new Date(Date.now() + linkDays * 864e5) }, "Form link renewed");
      url = formUrl(decrypt(row.tokenEnc));
    } else if (a.do === "cancel") {
      if (!live) throw new IssuanceError("The client has already filled the form.", 409);
      await set({ status: "cancelled" }, "Client form cancelled");
    } else if (a.do === "review") {
      if (!back) throw new IssuanceError("The client has not filled the form yet.", 409);
      await set({ status: "reviewed", reviewedAt: new Date(), reviewedBy: s.userId }, "Client form checked");
    } else if (a.do === "reopen") {
      if (!back) throw new IssuanceError("The form is already open.", 409);
      const { linkDays } = await loadIssuanceSettings(tx, s.tenantId);
      await set({ status: "opened", expiresAt: new Date(Date.now() + linkDays * 864e5), remindedAt: null }, "Form opened again for the client");
      url = formUrl(decrypt(row.tokenEnc));
    } else if (a.do === "apply") {
      const picked = row.conflicts.filter((c) => a.maps.includes(c.map));
      if (!picked.length) throw new IssuanceError("Pick what to change.");
      if (picked.some((c) => c.map === "pan")) throw new IssuanceError("Change the PAN on the client's own page.");
      await writeClient(tx, o, Object.fromEntries(picked.map((c) => [c.map, c.answer])) as OnFile, s.userId);
      await set({ conflicts: row.conflicts.filter((c) => !picked.includes(c)) }, `Client record updated from the form: ${picked.map((c) => c.label).join(", ")}`);
    }
  }, scopeOf(s));
  const warnings: string[] = [];
  if (a.do === "send") await sendForm(s, id);
  if (a.do === "create" && a.mail) {
    try { await sendForm(s, id); } catch (e) { warnings.push((e as Error).message); }
  }
  return { view: await withTenant(s.tenantId, async (tx) => viewOf(tx, s, await open(tx, s, id)), scopeOf(s)), url, warnings };
}

// ── The client's record ──────────────────────────────────────────────────

const onFileOf = (i: InvestorRow): OnFile => ({
  dob: text(i.dob).slice(0, 10), mobile: text(i.phone), email: text(i.email), pan: /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(text(i.pan)) ? text(i.pan) : "", aadhaar: text(i.aadhaarLast4), ckyc: text(i.ckycNumber), occupation: text(i.occupation),
  address: text(i.address?.line1), city: text(i.address?.city), state: text(i.address?.state), pincode: text(i.address?.pincode),
});
const investorOf = async (tx: Tx, o: Open): Promise<InvestorRow> => {
  const [i] = await tx.select().from(investors).where(and(eq(investors.id, o.opp.investorId), eq(investors.tenantId, o.opp.tenantId))).limit(1);
  if (!i) throw new IssuanceError("Not found", 404);
  return i;
};
async function writeClient(tx: Tx, o: Open, v: OnFile, actorUserId: string | null, extra: Partial<typeof investors.$inferInsert> = {}): Promise<void> {
  const i = await investorOf(tx, o), address: Record<string, string> = {};
  if (v.address) address.line1 = v.address.slice(0, 500);
  for (const k of ["city", "state", "pincode"] as const) if (v[k]) address[k] = v[k]!;
  const set: Partial<typeof investors.$inferInsert> = {
    ...(v.dob ? { dob: v.dob } : {}), ...(v.mobile ? { phone: v.mobile } : {}), ...(v.email ? { email: v.email.toLowerCase() } : {}), ...(v.pan ? { pan: v.pan } : {}), ...(v.aadhaar ? { aadhaarLast4: v.aadhaar.slice(-4) } : {}),
    ...(v.ckyc ? { ckycNumber: v.ckyc } : {}), ...(v.occupation ? { occupation: v.occupation } : {}), ...(Object.keys(address).length ? { address: { ...i.address, ...address } } : {}), ...extra,
  };
  if (!Object.keys(set).length) return;
  await tx.update(investors).set({ ...set, updatedAt: new Date() }).where(and(eq(investors.id, i.id), eq(investors.tenantId, i.tenantId)));
  await recordAudit(tx, { tenantId: i.tenantId, actorUserId, action: "investor.update", entityType: "investor", entityId: i.id, after: { from: "insurance_form", fields: Object.keys(set) } });
}
type Nominee = NonNullable<InvestorRow["nominees"]>[number];
function nomineesIn(answers: Answers): Nominee[] {
  const rows = rowsOf(answers.nominees).map((r) => ({ name: text(r.name), relation: text(r.relation), dob: text(r.dob), sharePct: Number(r.share) || undefined }));
  if (!rows.length && text(answers.nominee_name)) rows.push({ name: text(answers.nominee_name), relation: text(answers.nominee_relation), dob: text(answers.nominee_dob), sharePct: 100 });
  return rows.filter((r) => r.name).map((r) => ({ name: r.name, ...(r.relation ? { relation: r.relation } : {}), ...(r.dob ? { dob: r.dob } : {}), ...(r.sharePct ? { sharePct: r.sharePct } : {}) }));
}

// ── The client's side ────────────────────────────────────────────────────

/** The firm and the row a link belongs to; the token is the only credential. */
async function byToken(token: string): Promise<{ tenantId: string; opportunityId: string; id: string } | null> {
  if (!/^[\w-]{40,60}$/.test(token)) return null;
  const hash = hashToken(token);
  const [r] = await withSystem((tx) => tx.select({ tenantId: insuranceClientForms.tenantId, opportunityId: insuranceClientForms.opportunityId, id: insuranceClientForms.id }).from(insuranceClientForms).where(eq(insuranceClientForms.tokenHash, hash)).limit(1));
  return r && (await issuanceEnabled({ tenantId: r.tenantId })) ? r : null;
}

export type PublicForm =
  | { state: "gone" | "expired" | "done"; firm: string; tenantId: string | null }
  | {
    state: "open"; firm: string; tenantId: string; label: string; blurb: string; minutes: number; needs: string[]; sections: FormSection[]; client: string; insurer: string; plan: string | null; policy: string; values: Answers;
    /** Questions already answered by the client's record; the number itself is not shown. */
    onFile: string[]; expiresOn: string;
  };
const shown = (sections: FormSection[]) => sections.flatMap((x) => x.fields);
const GENDER: Record<string, string> = { M: "Male", F: "Female", O: "Other" };
/** What the page starts with. A PAN or Aadhaar number we hold never leaves through a link. */
function startValues(sections: FormSection[], i: InvestorRow, had: Answers): { values: Answers; onFile: string[] } {
  const hold = onFileOf(i), values: Answers = {}, onFile: string[] = [];
  for (const f of shown(sections)) {
    if (f.map === "pan") { if (hold.pan) onFile.push(f.k); }
    else if (f.map && f.map !== "aadhaar" && f.map !== "ckyc" && hold[f.map] && (f.type !== "select" || f.options?.includes(hold[f.map]!))) values[f.k] = hold[f.map];
    else if (f.k === "full_name") values[f.k] = i.nameAsPerPan || i.name;
    else if (f.k === "gender" && i.gender) values[f.k] = GENDER[i.gender];
  }
  for (const f of shown(sections)) {
    const v = had[f.k];
    if (v === undefined || f.type === "declaration") continue;
    // Sent back to correct: their answers are there again, but the Aadhaar was kept only in part.
    values[f.k] = f.type === "repeat" ? rowsOf(v).map((row) => Object.fromEntries(Object.entries(row).filter(([, x]) => !/^XXXX/.test(text(x))))) : f.pattern === "aadhaar" ? "" : v;
  }
  return { values, onFile };
}

/** A choice the form does not offer is left for the client to make. */
const startFor = (sections: FormSection[], from: Answers): Answers => Object.fromEntries(shown(sections).flatMap((f) => (from[f.k] !== undefined && (f.type !== "select" || f.options?.includes(text(from[f.k]))) ? [[f.k, from[f.k]]] : [])));

export async function openPublicForm(token: string): Promise<PublicForm> {
  const at = await byToken(token);
  if (!at) return { state: "gone", firm: "", tenantId: null };
  return withTenant(at.tenantId, async (tx) => {
    const [row] = await tx.select().from(insuranceClientForms).where(and(eq(insuranceClientForms.id, at.id), eq(insuranceClientForms.tenantId, at.tenantId))).limit(1);
    const o = await openRaw(tx, at.tenantId, at.opportunityId), b = await loadInsuranceBrand(tx, at.tenantId), firm = b.displayName || b.legalName || "";
    const end = (state: "gone" | "expired" | "done"): PublicForm => ({ state, firm, tenantId: at.tenantId });
    if (row.status === "submitted" || row.status === "reviewed") return end("done");
    if (row.status === "cancelled" || !o.facts.open) return end("gone");
    if (row.expiresAt.getTime() < Date.now()) return end("expired");
    if (row.status !== "opened") await tx.update(insuranceClientForms).set({ status: "opened", openedAt: new Date(), updatedAt: new Date() }).where(eq(insuranceClientForms.id, row.id));
    const i = await investorOf(tx, o), def = effectiveForm(row.formKey, (await loadIssuanceSettings(tx, at.tenantId)).forms, firm);
    return {
      state: "open", firm, tenantId: at.tenantId, label: def.label, blurb: def.blurb, minutes: def.minutes, needs: def.needs, sections: def.sections, client: i.name, insurer: o.process.insurer, plan: o.chosen?.plan ?? null,
      policy: typeLabel(o.policyType), ...startValues(def.sections, i, { ...startFor(def.sections, formStart(o.policyType, o.rfq?.details)), ...row.answers }), expiresOn: istDay(row.expiresAt),
    };
  });
}

export const FORM_FILE_MAX = 6 * 1024 * 1024, FORM_FILES_MAX = 15 * 1024 * 1024, FILES_PER_FIELD = 4;
export class FormProblems extends IssuanceError {
  constructor(public problems: Problem[]) { super(problems.length === 1 ? `${problems[0].label}: ${problems[0].msg}` : `${problems.length} answers need a look.`, 400); }
}

export async function submitPublicForm(token: string, raw: Answers, uploads: Array<Upload & { k: string }>, privacyConsent: boolean, headers: Headers): Promise<void> {
  const at = await byToken(token);
  if (!at) throw new IssuanceError("This link is no longer valid.", 404);
  if (!privacyConsent) throw new IssuanceError(CONSENT_REQUIRED_ERROR);
  const plan = await withTenant(at.tenantId, async (tx) => {
    const [row] = await tx.select().from(insuranceClientForms).where(eq(insuranceClientForms.id, at.id)).limit(1), o = await openRaw(tx, at.tenantId, at.opportunityId), i = await investorOf(tx, o);
    const b = await loadInsuranceBrand(tx, at.tenantId), form = effectiveForm(row.formKey, (await loadIssuanceSettings(tx, at.tenantId)).forms, b.displayName || b.legalName || "");
    return { row, o, i, form, onFile: startValues(form.sections, i, {}).onFile };
  });
  if (plan.row.status === "submitted" || plan.row.status === "reviewed") throw new IssuanceError("We already have your form. Thank you.", 409);
  if (plan.row.status === "cancelled" || !plan.o.facts.open) throw new IssuanceError("This link is no longer valid.", 410);
  if (plan.row.expiresAt.getTime() < Date.now()) throw new IssuanceError("This link has expired. Please ask us for a new one.", 410);

  // Files: only for the questions this form asked and showed.
  const wanted = new Map(shown(plan.form.sections).filter((f) => f.type === "file" && fieldShown(f, raw)).map((f) => [f.k, f])), count: FileCount = {};
  const labelOf = (k: string): string => {
    const [field, at_] = k.split("."), f = wanted.get(field);
    const row = f?.perMember ? rowsOf(raw[f.perMember])[Number(at_)] : undefined;
    if (!f || (f.perMember ? !row : at_ !== undefined)) throw new IssuanceError("A file does not belong to this form. Open the link again.");
    return row ? `${f.docName ?? f.label} - ${text(row.name) || `person ${Number(at_) + 1}`}` : f.docName ?? f.label;
  };
  const labels = uploads.map((u) => labelOf(u.k));
  uploads.forEach((u, n) => {
    count[u.k] = (count[u.k] ?? 0) + 1;
    if (count[u.k] > FILES_PER_FIELD) throw new IssuanceError(`${labels[n]}: at most ${FILES_PER_FIELD} files.`);
    if (u.bytes.length > FORM_FILE_MAX) throw new IssuanceError(`${labels[n]}: the file is larger than 6 MB.`);
    if (!isAllowedDocType(u.bytes)) throw new IssuanceError(`${labels[n]}: upload a photo or a PDF.`);
  });
  if (uploads.reduce((n, u) => n + u.bytes.length, 0) > FORM_FILES_MAX) throw new IssuanceError("The files are over 15 MB together. Please use smaller photos.");
  // What they gave the first time still counts when the form was opened again.
  const earlier = plan.row.files.filter((f) => !count[f.k]);
  for (const f of earlier) count[f.k] = (count[f.k] ?? 0) + 1;
  const problems = checkAnswers(plan.form, raw, count, plan.onFile);
  if (problems.length) throw new FormProblems(problems);

  const answers = keepAnswers(plan.form, raw), stored = await storeUploads(at.tenantId, plan.i.name, uploads.map(({ name, bytes }) => ({ name, bytes })), "client");
  const owner = plan.o.opp.ownerId ?? plan.row.createdBy;
  try {
    await withTenant(at.tenantId, async (tx) => {
      // Two taps on Send: only the first is taken.
      const [mine] = await tx.update(insuranceClientForms).set({ status: "submitted", submittedAt: new Date(), updatedAt: new Date() })
        .where(and(eq(insuranceClientForms.id, at.id), eq(insuranceClientForms.tenantId, at.tenantId), inArray(insuranceClientForms.status, [...LIVE]))).returning({ id: insuranceClientForms.id });
      if (!mine) throw new IssuanceError("We already have your form. Thank you.", 409);
      const o = await openRaw(tx, at.tenantId, at.opportunityId, true), i = await investorOf(tx, o);
      await recordFormConsent(tx, { tenantId: at.tenantId, subject: { type: "investor", id: i.id }, source: "insurance_form", headers });
      await addDocuments(tx, o, stored, (_f, n) => labels[n], ["client_uploaded"], null);

      const { fill, conflicts } = compareWithClient(plan.form, answers, onFileOf(i)), open: Conflict[] = [...conflicts];
      if (fill.pan) {
        // A PAN belongs to one client; who that is, a person decides.
        const taken = (await tx.execute(sql`SELECT 1 FROM investors WHERE tenant_id = ${at.tenantId}::uuid AND pan = ${fill.pan} AND id <> ${i.id}::uuid AND deleted_at IS NULL LIMIT 1`)).rows.length > 0;
        if (taken || i.isMinor || i.pan) { open.push({ map: "pan", label: taken ? "PAN (another client has it)" : "PAN", onFile: "", answer: fill.pan }); delete fill.pan; }
      }
      const nominees = canNominate(i.investorCategory) && !i.nominees?.length && !text(i.nomineeName) ? nomineesIn(answers) : [];
      await writeClient(tx, o, fill, null, nominees.length ? { nominees, nomineeName: nominees[0].name, nomineeRelation: nominees[0].relation ?? null, nomineeDob: nominees[0].dob ?? null } : {});
      await tx.update(insuranceClientForms).set({
        answers, conflicts: open, files: [...earlier, ...stored.map((f, n) => ({ k: uploads[n].k, id: f.id, name: f.name, label: labels[n] }))],
      }).where(eq(insuranceClientForms.id, at.id));
      await logLine(tx, o, i.name, "Filled the form");
      if (owner) {
        await createNotification(tx, {
          tenantId: at.tenantId, userId: owner, kind: "insurance_issuance.form", severity: "success", title: `${i.name} filled the ${plan.form.label.toLowerCase()} form`,
          body: open.length ? `${open.length} answer${open.length === 1 ? " differs" : "s differ"} from the client's record.` : null, linkUrl: `/dashboard/opportunities/${o.opp.id}`,
        });
      }
    });
  } catch (e) {
    await dropUploads(stored);
    throw e;
  }
  // A thank-you that does not go must not lose the form.
  try {
    if (!owner) return;
    const s = await personAs(at.tenantId, owner);
    if (s) await mailClient(s, plan.i.id, await withTenant(at.tenantId, (tx) => peopleOf(tx, at.tenantId, plan.i.id, owner)), mails.formReceivedMail({ ...mailFacts(plan.o, { client: plan.i.name, firm: "", sender: "", email: null, phone: null, investorType: null, senderEmail: null }) }));
  } catch (e) {
    console.warn("[insurance form] thank-you mail:", (e as Error).message);
  }
}

/** Someone's own scope and mailbox, for what goes out on their behalf without them. */
export async function personAs(tenantId: string, userId: string): Promise<SessionUser | null> {
  const [u] = await withTenant(tenantId, (tx) => tx.select({ branchId: users.branchId, roles: users.roles, email: users.email, name: users.name, permissions: users.permissions }).from(users)
    .where(and(eq(users.id, userId), eq(users.tenantId, tenantId), eq(users.status, "active"))).limit(1));
  return u ? { tenantId, userId, branchId: u.branchId ?? undefined, roles: (u.roles ?? []) as string[], email: u.email, name: u.name, permissions: (u.permissions ?? undefined) as string[] | undefined } : null;
}

// ── Checking the proposal ────────────────────────────────────────────────

export type PublicCheck =
  | { state: "gone" | "expired"; firm: string; tenantId: string | null }
  | { state: "open" | "confirmed" | "asked"; firm: string; tenantId: string; client: string; insurer: string; plan: string | null; policy: string; premium: number | null; sumInsured: number | null; version: number; note: string };

async function checkAt(token: string): Promise<{ tenantId: string; opportunityId: string } | null> {
  if (!/^[\w-]{40,60}$/.test(token)) return null;
  const hash = hashToken(token);
  const [r] = await withSystem((tx) => tx.select({ tenantId: insuranceIssuance.tenantId, opportunityId: insuranceIssuance.opportunityId }).from(insuranceIssuance).where(eq(insuranceIssuance.confirmHash, hash)).limit(1));
  return r && (await issuanceEnabled({ tenantId: r.tenantId })) ? r : null;
}
/** Is the link still about the newest proposal? */
function checkState(o: Open): "open" | "confirmed" | "asked" | "gone" | "expired" {
  const v = o.process.proposals.at(-1), c = o.process.check;
  // A link made and not yet recorded opens too: its mail goes out first.
  if (!v || !o.facts.open || o.process.changes.some((x) => x.at > v.at)) return "gone";
  if (c && c.v === v.v && c.answeredAt) return c.ok ? "confirmed" : "asked";
  if (o.process.paid || o.facts.paidDone) return "gone";
  return o.confirm.expiresAt && o.confirm.expiresAt.getTime() > Date.now() ? "open" : "expired";
}
export async function openPublicCheck(token: string): Promise<PublicCheck> {
  const at = await checkAt(token);
  if (!at) return { state: "gone", firm: "", tenantId: null };
  return withTenant(at.tenantId, async (tx) => {
    const o = await openRaw(tx, at.tenantId, at.opportunityId), b = await loadInsuranceBrand(tx, at.tenantId), firm = b.displayName || b.legalName || "", state = checkState(o);
    if (state === "gone" || state === "expired") return { state, firm, tenantId: at.tenantId };
    const i = await investorOf(tx, o);
    return { state, firm, tenantId: at.tenantId, client: i.name, insurer: o.process.insurer, plan: o.chosen?.plan ?? null, policy: typeLabel(o.policyType), premium: o.chosen?.premium ?? null, sumInsured: o.chosen?.sumInsured ?? null,
      version: o.process.proposals.at(-1)!.v, note: o.process.check?.note ?? "" };
  });
}
export async function publicProposalFile(token: string): Promise<{ name: string; type: string; bytes: Buffer }> {
  const at = await checkAt(token);
  if (!at) throw new IssuanceError("This link is no longer valid.", 404);
  const d = await withTenant(at.tenantId, async (tx) => {
    const o = await openRaw(tx, at.tenantId, at.opportunityId), state = checkState(o);
    if (state === "gone" || state === "expired") throw new IssuanceError("This link is no longer valid.", 410);
    const r = (await tx.execute(sql`SELECT name, storage_key, mime_type FROM compliance_documents WHERE id = ${o.process.proposals.at(-1)!.file.id}::uuid AND tenant_id = ${at.tenantId}::uuid`)).rows[0] as { name: string; storage_key: string; mime_type: string } | undefined;
    if (!r) throw new IssuanceError("Not found", 404);
    return r;
  });
  return { name: d.name, type: d.mime_type, bytes: await getObjectBytes(d.storage_key) };
}
export async function answerPublicCheck(token: string, ok: boolean, note: string): Promise<void> {
  const at = await checkAt(token);
  if (!at) throw new IssuanceError("This link is no longer valid.", 404);
  await withTenant(at.tenantId, async (tx) => {
    const o = await openRaw(tx, at.tenantId, at.opportunityId, true), state = checkState(o), i = await investorOf(tx, o);
    if (state === "confirmed" || state === "asked") throw new IssuanceError("We already have your answer. Thank you.", 409);
    if (state !== "open") throw new IssuanceError("This link is no longer valid.", 410);
    const owner = o.opp.ownerId ?? i.rmId;
    if (!owner) throw new IssuanceError("Please call us to confirm.", 409);
    if (!o.process.check || o.process.check.v !== o.process.proposals.at(-1)!.v) await perform(tx, { tenantId: at.tenantId, userId: owner, name: i.name }, o, { do: "check_sent", to: "" });
    await perform(tx, { tenantId: at.tenantId, userId: owner, name: i.name }, o, { do: "check_answer", ok, note, by: i.name });
    await createNotification(tx, {
      tenantId: at.tenantId, userId: owner, kind: "insurance_issuance.check", severity: ok ? "success" : "warning", title: ok ? `${i.name} confirmed the proposal` : `${i.name} asked for a correction in the proposal`,
      body: ok ? null : note.slice(0, 300), linkUrl: `/dashboard/opportunities/${o.opp.id}`,
    });
  });
}
