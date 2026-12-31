/**
 * Insurer quotes on an insurance opportunity (flag "insuranceRfq"): save what
 * is asked, mail the insurers, record each reply, mail the client the
 * comparison, and carry the quotes into the opportunity's Quotation step.
 */

import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { withTenant, type Tx } from "@/db/client";
import { type ClientOpportunity, complianceDocuments, insurancePolicies, insuranceRfqQuotes, insuranceRfqs, type InsuranceRfqQuote } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { loadTenantLicense } from "@/lib/auth/license";
import { can } from "@/lib/auth/rbac";
import type { SessionUser } from "@/lib/auth/session";
import { loadPdfBrand } from "@/lib/client-portal/pdf";
import { emailAdapter } from "@/lib/comms/adapters/resend";
import { composeAndSendEmail } from "@/lib/comms/compose";
import { resolveEmailSender } from "@/lib/comms/sender";
import { renderExportPdf } from "@/lib/export/pdf";
import { canWorkOpportunities, loadViewableOpportunity } from "@/lib/opportunities/access";
import { ensureInstanceFor } from "@/lib/blueprints/poly-engine";
import { insuranceJourneyFor, journeyOf } from "@/lib/opportunities/stages";
import { runStepAction, type StepResult } from "@/lib/opportunities/steps";
import { createNotification } from "@/lib/notifications/create";
import { getObjectBytes } from "@/lib/storage/s3";
import { clientMail, comparison, insurerMail, premiumOf, received, RFQ_FLAG, requestGroups, requestLines, type RfqNature, type RfqView, typeLabel, typesFor } from "./core";
import { binOn, putInBin } from "../bin";
import { missingToSend } from "./client-core";
import { cleanDetails, cleanSchedules, cleanTerms, type Priority, type Schedules } from "./form";
import { istToday } from "./renewal-core";

export const fail = (message: string, status = 400) => Object.assign(new Error(message), { status });
const num = (v: string | null) => (v == null ? null : Number(v));
const iso = (v: Date | null) => (v ? v.toISOString() : null);
export const scope = (s: SessionUser) => ({ userId: s.userId, branchId: s.branchId ?? undefined, roles: s.roles });
/** Mail boxes refuse more than this together. */
export const FILES_MAX_BYTES = 15 * 1024 * 1024;

export async function rfqEnabled(s: Pick<SessionUser, "tenantId" | "roles">): Promise<boolean> {
  return (await loadTenantLicense(s.tenantId, s.roles)).featureFlags?.[RFQ_FLAG] === true;
}

/** May this person raise one from a policy? The switch, the permission and opportunities. */
export const mayRaiseRfq = async (s: SessionUser): Promise<boolean> =>
  can(s.roles, "insurance.quotes.write", s.permissions) && canWorkOpportunities(s) && (await rfqEnabled(s));

export const sideOf = (opp: ClientOpportunity) => journeyOf(opp) ?? insuranceJourneyFor(opp.product);

/** The opportunity, when it takes quotes: an insurance one the person may see, still open if it is to change. */
export async function quotableOpportunity(tx: Tx, s: SessionUser, id: string, change = true): Promise<ClientOpportunity> {
  const opp = await loadViewableOpportunity(tx, s, id);
  if (opp.pipeline !== "insurance") throw fail("Not found", 404);
  if (change && opp.status !== "open") throw fail(`This opportunity is already ${opp.status}.`, 409);
  return opp;
}

const quoteView = (q: InsuranceRfqQuote): RfqView["quotes"][number] => ({
  id: q.id, insurer: q.insurer, email: q.email, status: q.status, askedAt: iso(q.askedAt), askedByMail: q.askedByMail, repliedAt: iso(q.repliedAt),
  plan: q.plan, sumInsured: num(q.sumInsured), netPremium: num(q.netPremium), gst: num(q.gst), premium: num(q.premium),
  covers: q.covers, notes: q.notes, declineReason: q.declineReason, recommended: q.recommended, terms: q.terms,
  document: q.documentId ? { id: q.documentId, name: q.documentName ?? "Quotation" } : null, offered: q.offered,
});

export async function loadRfq(tx: Tx, tenantId: string, opportunityId: string): Promise<RfqView | null> {
  const [r] = await tx.select().from(insuranceRfqs).where(and(eq(insuranceRfqs.tenantId, tenantId), eq(insuranceRfqs.opportunityId, opportunityId))).limit(1);
  if (!r) return null;
  const quotes = await tx.select().from(insuranceRfqQuotes).where(and(eq(insuranceRfqQuotes.tenantId, tenantId), eq(insuranceRfqQuotes.rfqId, r.id)))
    .orderBy(asc(insuranceRfqQuotes.createdAt), asc(insuranceRfqQuotes.insurer));
  const [old] = r.renewalOf
    ? await tx.select({ id: insurancePolicies.id, policyNumber: insurancePolicies.policyNumber, insurer: insurancePolicies.insurer }).from(insurancePolicies)
      .where(and(eq(insurancePolicies.tenantId, tenantId), eq(insurancePolicies.id, r.renewalOf))).limit(1)
    : [];
  return {
    quoteDueOn: r.quoteDueOn, validTill: r.validTill, renews: old ? { ...old, dueOn: r.renewalDueOn } : null,
    id: r.id, rfqNo: r.rfqNo, policyType: r.policyType, nature: r.nature, sumInsured: num(r.sumInsured), details: r.details, covers: r.covers,
    notes: r.notes, replyBy: r.replyBy, sharedAt: iso(r.sharedAt), quotes: quotes.map(quoteView),
    schedules: r.schedules, priority: r.priority, internalNotes: r.internalNotes, files: r.files, listInsurers: r.listInsurers, paymentLink: r.paymentLink,
    direct: r.direct, plan: r.plan, clientNote: r.clientNote,
  };
}

/** Each insurer's address for motor and for everything else: where it was last asked, then the one Company Master holds. */
export type InsurerEmails = Record<string, { motor?: string; other?: string }>;
export async function insurerEmails(tx: Tx, tenantId: string): Promise<InsurerEmails> {
  const rows = (await tx.execute(sql`
    SELECT DISTINCT ON (lower(name), desk) lower(name) AS name, desk, email FROM (
      SELECT q.insurer AS name, CASE WHEN r.policy_type = 'motor' THEN 'motor' ELSE 'other' END AS desk, q.email, 0 AS rank, q.updated_at
        FROM insurance_rfq_quotes q JOIN insurance_rfqs r ON r.id = q.rfq_id AND r.tenant_id = q.tenant_id WHERE q.tenant_id = ${tenantId}::uuid AND q.email <> ''
      UNION ALL
      SELECT c.name, d.desk, c.email, 1, c.updated_at FROM company_master c CROSS JOIN (VALUES ('motor'), ('other')) d(desk)
       WHERE c.tenant_id = ${tenantId}::uuid AND c.company_type = 'insurance' AND c.deleted_at IS NULL AND c.email <> ''
    ) x ORDER BY lower(name), desk, rank, updated_at DESC`)).rows as Array<{ name: string; desk: "motor" | "other"; email: string }>;
  const out: InsurerEmails = {};
  for (const r of rows) (out[r.name] ??= {})[r.desk] = r.email;
  return out;
}
/** The desk's own address, else the other desk's. */
export const emailFor = (emails: InsurerEmails, insurer: string, policyType: string): string | null => {
  const e = emails[insurer.trim().toLowerCase()];
  return (policyType === "motor" ? e?.motor ?? e?.other : e?.other ?? e?.motor) ?? null;
};

/** RFQ-2627-0001 (QT- for a direct quotation): the financial year, then a running number. */
export async function nextNo(tx: Tx, tenantId: string, series: "RFQ" | "QT" = "RFQ"): Promise<string> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`rfq:${tenantId}`}, 0))`);
  const now = new Date(Date.now() + 330 * 60_000), y = now.getUTCFullYear() - (now.getUTCMonth() < 3 ? 1 : 0);
  const prefix = `${series}-${String(y % 100).padStart(2, "0")}${String((y + 1) % 100).padStart(2, "0")}-`;
  const last = (await tx.execute(sql`
    SELECT COALESCE(MAX(substring(rfq_no FROM ${prefix.length + 1}::int)::int), 0) AS n FROM insurance_rfqs
     WHERE tenant_id = ${tenantId}::uuid AND rfq_no ~ ${`^${prefix}[0-9]+$`}`)).rows[0] as { n: number };
  return `${prefix}${String(Number(last.n) + 1).padStart(4, "0")}`;
}

export type RfqInput = {
  policyType: string; nature: RfqNature; sumInsured?: number | null; details?: Record<string, unknown>; covers?: string[]; notes?: string | null;
  replyBy?: string | null; quoteDueOn?: string | null; validTill?: string | null; insurers: Array<{ insurer: string; email?: string | null }>;
  schedules?: Schedules; priority?: Priority; internalNotes?: string | null; listInsurers?: boolean; paymentLink?: string | null;
  /** The client's policy this renews. */
  renewalOf?: string | null;
};

/** Saves the request. An insurer that has answered stays even when it is left out of the list. */
export async function saveRfq(tx: Tx, s: SessionUser, opp: ClientOpportunity, input: RfqInput): Promise<void> {
  if (!typesFor(sideOf(opp)).some(([k]) => k === input.policyType)) throw fail("Pick the policy type.");
  const wanted = new Map<string, { insurer: string; email: string | null }>();
  for (const x of input.insurers) {
    const insurer = x.insurer.trim();
    if (insurer && !wanted.has(insurer.toLowerCase())) wanted.set(insurer.toLowerCase(), { insurer, email: x.email?.trim() || null });
  }
  const values = {
    policyType: input.policyType, nature: input.nature, sumInsured: input.sumInsured ? String(input.sumInsured) : null,
    details: cleanDetails(input.policyType, input.details ?? {}), covers: [...new Set((input.covers ?? []).map((c) => c.trim()).filter(Boolean))],
    notes: input.notes?.trim() || null, replyBy: input.replyBy || null, quoteDueOn: input.quoteDueOn || null, validTill: input.validTill || null, updatedAt: new Date(),
    ...(input.schedules ? { schedules: cleanSchedules(input.policyType, input.schedules) } : {}), ...(input.priority ? { priority: input.priority } : {}),
    ...(input.internalNotes === undefined ? {} : { internalNotes: input.internalNotes?.trim() || null }), ...(input.listInsurers === undefined ? {} : { listInsurers: input.listInsurers }),
    ...(input.paymentLink === undefined ? {} : { paymentLink: input.paymentLink?.trim() || null }),
    ...(input.renewalOf && input.nature === "renewal" ? await renewalLink(tx, s.tenantId, opp, input.renewalOf) : {}),
  };
  const before = await loadRfq(tx, s.tenantId, opp.id);
  let id = before?.id;
  if (id) await tx.update(insuranceRfqs).set(values).where(and(eq(insuranceRfqs.id, id), eq(insuranceRfqs.tenantId, s.tenantId)));
  else {
    const [row] = await tx.insert(insuranceRfqs).values({ ...values, tenantId: s.tenantId, opportunityId: opp.id, rfqNo: await nextNo(tx, s.tenantId), createdBy: s.userId }).returning({ id: insuranceRfqs.id });
    id = row.id;
  }
  for (const q of before?.quotes ?? []) {
    const now = wanted.get(q.insurer.toLowerCase());
    wanted.delete(q.insurer.toLowerCase());
    if (now) await tx.update(insuranceRfqQuotes).set({ email: now.email, updatedAt: new Date() }).where(and(eq(insuranceRfqQuotes.id, q.id), eq(insuranceRfqQuotes.tenantId, s.tenantId)));
    else if (q.status === "awaited") await tx.delete(insuranceRfqQuotes).where(and(eq(insuranceRfqQuotes.id, q.id), eq(insuranceRfqQuotes.tenantId, s.tenantId)));
  }
  if (wanted.size) await tx.insert(insuranceRfqQuotes).values([...wanted.values()].map((x) => ({ ...x, tenantId: s.tenantId, rfqId: id! })));
  await audit(tx, s, opp.id, before ? "insurance_rfq.update" : "insurance_rfq.create", { policyType: input.policyType });
}

/** Ties the request to the policy it renews, unless another request already renews it this year. */
export async function renewalLink(tx: Tx, tenantId: string, opp: ClientOpportunity, policyId: string): Promise<{ renewalOf?: string; renewalDueOn?: string }> {
  const [p] = await tx.select({ id: insurancePolicies.id, dueOn: insurancePolicies.nextPremiumDueDate }).from(insurancePolicies)
    .where(and(eq(insurancePolicies.tenantId, tenantId), eq(insurancePolicies.id, policyId), eq(insurancePolicies.investorId, opp.investorId))).limit(1);
  if (!p?.dueOn) return {};
  const [other] = await tx.select({ rfqNo: insuranceRfqs.rfqNo }).from(insuranceRfqs)
    .where(and(eq(insuranceRfqs.tenantId, tenantId), eq(insuranceRfqs.renewalOf, p.id), eq(insuranceRfqs.renewalDueOn, p.dueOn), sql`${insuranceRfqs.opportunityId} <> ${opp.id}::uuid`)).limit(1);
  if (other) throw fail(`${other.rfqNo} is already raised for this renewal.`, 409);
  return { renewalOf: p.id, renewalDueOn: p.dueOn };
}

export const audit = (tx: Tx, s: SessionUser, opportunityId: string, action: string, after: Record<string, unknown>) =>
  recordAudit(tx, { tenantId: s.tenantId, actorUserId: s.userId, action, entityType: "opportunity", entityId: opportunityId, after });

export async function need(tx: Tx, s: SessionUser, opp: ClientOpportunity): Promise<RfqView> {
  const r = await loadRfq(tx, s.tenantId, opp.id);
  if (!r) throw fail("Not found", 404);
  return r;
}

export type QuoteInput = {
  status: "quoted" | "declined" | "awaited"; plan?: string | null; sumInsured?: number | null; netPremium?: number | null; gst?: number | null; premium?: number | null;
  covers?: string[]; notes?: string | null; declineReason?: string | null; terms?: Record<string, string>;
};

/** An insurer's reply. The first reply sets the time; correcting it later does not move it. */
export async function recordQuote(tx: Tx, s: SessionUser, opp: ClientOpportunity, quoteId: string, input: QuoteInput): Promise<void> {
  const r = await need(tx, s, opp), q = r.quotes.find((x) => x.id === quoteId);
  if (!q) throw fail("Not found", 404);
  const money = premiumOf(input), text = (n: number | null) => (n == null ? null : String(n));
  if (input.status === "quoted" && !(Number(money.premium) > 0)) throw fail("Enter the premium.");
  if (input.status === "declined" && !input.declineReason?.trim()) throw fail("Pick why they declined.");
  const quoted = input.status === "quoted", now = new Date();
  await tx.update(insuranceRfqQuotes).set({
    status: input.status,
    askedAt: q.askedAt ? new Date(q.askedAt) : input.status === "awaited" ? null : now,
    repliedAt: input.status === "awaited" ? null : q.repliedAt ? new Date(q.repliedAt) : now,
    plan: quoted ? input.plan?.trim() || null : null, sumInsured: quoted && input.sumInsured ? String(input.sumInsured) : null,
    netPremium: quoted ? text(money.netPremium) : null, gst: quoted ? text(money.gst) : null, premium: quoted ? text(money.premium) : null,
    covers: quoted ? [...new Set(input.covers ?? [])] : [], ...(input.terms || !quoted ? { terms: quoted ? cleanTerms(r.policyType, input.terms) : {} } : {}), notes: input.notes?.trim() || null,
    declineReason: input.status === "declined" ? input.declineReason!.trim() : null,
    ...(quoted ? {} : { recommended: false }), updatedAt: now,
  }).where(and(eq(insuranceRfqQuotes.id, quoteId), eq(insuranceRfqQuotes.tenantId, s.tenantId)));
  await audit(tx, s, opp.id, "insurance_rfq.reply", { insurer: q.insurer, status: input.status, premium: money.premium });
  // The last insurer has answered: the owner can compare, unless they typed it in themselves.
  const last = q.status === "awaited" && input.status !== "awaited" && r.quotes.every((x) => x.id === quoteId || x.status !== "awaited");
  if (last && opp.ownerId && opp.ownerId !== s.userId && (quoted || received(r.quotes).length)) {
    await createNotification(tx, {
      tenantId: s.tenantId, userId: opp.ownerId, kind: "insurance_rfq.all_in", severity: "success",
      title: `${r.rfqNo}: every insurer has replied`, body: (await people(tx, s, opp.investorId)).client, linkUrl: `/dashboard/opportunities/${opp.id}`,
    });
  }
}

/** Asked by phone, WhatsApp or the insurer's portal. */
export async function markAsked(tx: Tx, s: SessionUser, opp: ClientOpportunity, quoteId: string): Promise<void> {
  const r = await need(tx, s, opp), q = r.quotes.find((x) => x.id === quoteId);
  if (!q) throw fail("Not found", 404);
  if (q.askedAt) return;
  await tx.update(insuranceRfqQuotes).set({ askedAt: new Date(), updatedAt: new Date() }).where(and(eq(insuranceRfqQuotes.id, quoteId), eq(insuranceRfqQuotes.tenantId, s.tenantId)));
  await audit(tx, s, opp.id, "insurance_rfq.asked", { insurer: q.insurer });
}

/** Everyone on the request has been asked (the board: Draft → Sent). */
export async function markAllAsked(tx: Tx, s: SessionUser, opp: ClientOpportunity): Promise<void> {
  const r = await need(tx, s, opp), left = r.quotes.filter((q) => !q.askedAt);
  if (!r.quotes.length) throw fail("Add the insurers first.", 409);
  for (const q of left) await markAsked(tx, s, opp, q.id);
}

/** Removes the request and its quotes. The opportunity, its history and the client's documents stay. */
export async function deleteRfq(tx: Tx, s: SessionUser, opp: ClientOpportunity): Promise<void> {
  const r = await need(tx, s, opp);
  if (await binOn(s)) await putInBin(tx, s, "rfq", r.id, r.rfqNo, [(await people(tx, s, opp.investorId))?.client, typeLabel(r.policyType)].filter(Boolean).join(" · "));
  await tx.delete(insuranceRfqs).where(and(eq(insuranceRfqs.id, r.id), eq(insuranceRfqs.tenantId, s.tenantId)));
  await audit(tx, s, opp.id, "insurance_rfq.delete", { rfqNo: r.rfqNo, quotes: received(r.quotes).length });
}

/** Our suggestion to the client: one quote at most. */
export async function suggestQuote(tx: Tx, s: SessionUser, opp: ClientOpportunity, quoteId: string): Promise<void> {
  const r = await need(tx, s, opp);
  // Suggesting a quote that was left out puts it back in.
  if (!received(r.quotes.map((q) => ({ ...q, offered: true }))).some((q) => q.id === quoteId)) throw fail("Enter the premium first.");
  await tx.update(insuranceRfqQuotes).set({ recommended: sql`${insuranceRfqQuotes.id} = ${quoteId}::uuid`, offered: sql`${insuranceRfqQuotes.offered} OR ${insuranceRfqQuotes.id} = ${quoteId}::uuid`, updatedAt: new Date() })
    .where(and(eq(insuranceRfqQuotes.rfqId, r.id), eq(insuranceRfqQuotes.tenantId, s.tenantId)));
}

export const people = async (tx: Tx, s: SessionUser, investorId: string) => (await tx.execute(sql`
  SELECT i.name AS client, i.email AS client_email, COALESCE(NULLIF(i.whatsapp_phone, ''), i.phone) AS client_mobile, u.name AS sender, u.email AS sender_email FROM investors i, users u
   WHERE i.id = ${investorId}::uuid AND i.tenant_id = ${s.tenantId}::uuid AND u.id = ${s.userId}::uuid AND u.tenant_id = ${s.tenantId}::uuid`)).rows[0] as
  { client: string; client_email: string | null; client_mobile: string | null; sender: string; sender_email: string | null };
export const firmName = (b: { displayName: string | null; legalName: string | null }) => b.displayName || b.legalName || "";
const NO_MAILBOX = "No mailbox is connected. Connect one in Settings, or ask them another way and press Mark asked.";

/** One mail per insurer, so none sees who else was asked. Says who it reached and who it did not. */
export async function sendToInsurers(s: SessionUser, opportunityId: string, quoteIds: string[], fileIds: string[]): Promise<{ sent: string[]; failed: Array<{ insurer: string; why: string }> }> {
  const plan = await withTenant(s.tenantId, async (tx) => {
    const opp = await quotableOpportunity(tx, s, opportunityId), rfq = await need(tx, s, opp);
    if (fileIds.some((id) => !rfq.files?.some((x) => x.documentId === id)) && !can(s.roles, "document.view", s.permissions)) throw fail("You can't open this client's documents.", 403);
    const missing = missingToSend(rfq);
    if (missing) throw fail(missing, 409);
    const targets = rfq.quotes.filter((q) => quoteIds.includes(q.id) && q.email);
    if (!targets.length) throw fail("Add the insurer's email first.");
    const sender = await resolveEmailSender(tx, s.tenantId, s.userId);
    if (!sender.smtp && !sender.apiKey) throw fail(NO_MAILBOX, 409);
    const docs = fileIds.length
      ? await tx.select({ id: complianceDocuments.id, name: complianceDocuments.name, key: complianceDocuments.storageKey, size: complianceDocuments.sizeBytes }).from(complianceDocuments).where(and(
        eq(complianceDocuments.tenantId, s.tenantId), eq(complianceDocuments.relatedEntityType, "investor"), eq(complianceDocuments.relatedEntityId, opp.investorId),
        isNull(complianceDocuments.supersededById), inArray(complianceDocuments.id, fileIds)))
      : [];
    const brand = await loadPdfBrand(tx, s.tenantId);
    if (docs.length !== new Set(fileIds).size) throw fail("A chosen document is no longer on this client.", 404);
    return { rfq, targets, sender, docs, who: await people(tx, s, opp.investorId), brand, firm: firmName(brand) };
  }, scope(s));

  const files = await Promise.all(plan.docs.map(async (d) => ({ filename: d.name, content: await getObjectBytes(d.key) })));
  if (files.reduce((n, x) => n + x.content.length, 0) > FILES_MAX_BYTES) throw fail("The documents are over 15 MB together.");
  const request = await requestPdf(plan.rfq, plan.who.client, plan.brand, false);
  files.unshift({ filename: `${plan.rfq.rfqNo}.pdf`, content: request });
  const mail = insurerMail({ rfq: plan.rfq, client: plan.who.client, firm: plan.firm, sender: plan.who.sender, files: files.map((x) => x.filename) });
  const sent: string[] = [], failed: Array<{ insurer: string; why: string }> = [];
  for (const q of plan.targets) {
    try {
      // A desk can have several addresses: the first gets it, the others are copied.
      const [to, ...cc] = q.email!.split(/[,;]/).map((x) => x.trim()).filter(Boolean);
      await emailAdapter.send({
        tenantId: s.tenantId, recipient: to, ...(cc.length ? { cc } : {}), category: "transactional", tokens: {}, rendered: { ...mail, tokens: {} },
        apiKey: plan.sender.apiKey, smtp: plan.sender.smtp, fromOverride: plan.sender.fromEmail ?? plan.sender.smtp?.user, fromNameOverride: plan.sender.fromName,
        replyTo: plan.sender.replyTo ?? plan.who.sender_email ?? undefined, ...(files.length ? { attachments: files } : {}),
      });
      sent.push(q.insurer);
      // Marked one by one: a later failure must not lose the ones that went.
      await withTenant(s.tenantId, async (tx) => {
        await tx.update(insuranceRfqQuotes).set({ askedAt: sql`COALESCE(${insuranceRfqQuotes.askedAt}, now())`, askedByMail: true, updatedAt: new Date() })
          .where(and(eq(insuranceRfqQuotes.id, q.id), eq(insuranceRfqQuotes.tenantId, s.tenantId)));
        await audit(tx, s, opportunityId, "insurance_rfq.asked", { insurer: q.insurer, by: "email", documents: plan.docs.map((d) => d.id) });
      }, scope(s));
    } catch (e) {
      if (!sent.includes(q.insurer)) failed.push({ insurer: q.insurer, why: (e as Error).message.slice(0, 200) });
      else throw e;
    }
  }
  return { sent, failed };
}

type Brand = Awaited<ReturnType<typeof loadPdfBrand>>;
const letterhead = (b: Brand) => ({ name: firmName(b), arn: null, logoUrl: b.logoUrl, primaryColor: b.primaryColor, secondaryColor: b.secondaryColor });
const dated = () => new Date().toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" });

/** The request on the firm's letterhead. Who else was asked is printed only on the team's own copy, and only when they want it. */
export async function requestPdf(rfq: RfqView, client: string, brand: Brand, own: boolean): Promise<Buffer> {
  return renderExportPdf({
    title: "Request for quotation", firm: letterhead(brand), subtitles: [client, `${typeLabel(rfq.policyType)} insurance`, `${rfq.rfqNo}, ${dated()}`],
    filters: rfq.replyBy ? [rfq.replyBy.split("-").reverse().join("-")] : [], filtersLabel: "Reply needed by",
    columns: [{ label: "Section" }, { label: "Item" }, { label: "Details" }],
    rows: [
      ...requestGroups(rfq).flatMap((g) => g.lines.map(([k, v], i) => [i ? "" : g.title, k, v])),
      ...(own && rfq.listInsurers ? rfq.quotes.map((q, i) => [i ? "" : "Insurers asked", String(i + 1), q.insurer]) : []),
    ],
  });
}

/** The team's own copy of the request. */
export async function ownRequestPdf(s: SessionUser, opportunityId: string): Promise<{ pdf: Buffer; name: string }> {
  const d = await withTenant(s.tenantId, async (tx) => {
    const opp = await quotableOpportunity(tx, s, opportunityId, false);
    return { rfq: await need(tx, s, opp), brand: await loadPdfBrand(tx, s.tenantId), who: await people(tx, s, opp.investorId) };
  }, scope(s));
  return { pdf: await requestPdf(d.rfq, d.who.client, d.brand, true), name: `${d.rfq.rfqNo}.pdf` };
}

export async function comparisonPdf(s: SessionUser, opportunityId: string): Promise<{ pdf: Buffer; name: string; rfq: RfqView; investorId: string }> {
  const d = await withTenant(s.tenantId, async (tx) => {
    const opp = await quotableOpportunity(tx, s, opportunityId, false), rfq = await need(tx, s, opp);
    return { opp, rfq, brand: await loadPdfBrand(tx, s.tenantId), who: await people(tx, s, opp.investorId) };
  }, scope(s));
  if (!received(d.rfq.quotes).length) throw fail("Enter at least one quote first.", 409);
  const table = comparison(d.rfq);
  const pdf = await renderExportPdf({
    title: "Quotation comparison",
    firm: letterhead(d.brand),
    subtitles: [d.who.client, `${typeLabel(d.rfq.policyType)} insurance${d.rfq.plan ? `, ${d.rfq.plan}` : ""}`, `${d.rfq.rfqNo}, ${dated()}`],
    filtersLabel: "Quoted for",
    filters: [
      ...requestLines(d.rfq).filter(([k]) => !["Policy", "Covers wanted", "Notes", ...(d.rfq.direct ? ["Requested IDV"] : [])].includes(k)).map(([k, v]) => `${k}: ${v.replace(/\s+/g, " ")}`),
      ...(d.rfq.validTill ? [`Valid until: ${d.rfq.validTill.split("-").reverse().join("-")}`] : []),
      ...(d.rfq.clientNote ? [`Note: ${d.rfq.clientNote.replace(/\s+/g, " ")}`] : []),
    ],
    columns: table.columns.map((label) => ({ label })), rows: table.rows,
  });
  return { pdf, name: `Quotation-${d.rfq.rfqNo}.pdf`, rfq: d.rfq, investorId: d.opp.investorId };
}

/** The insurers' own quotations, when they fit one mail with the comparison. Names the ones that stay out. */
async function originals(s: SessionUser, rfq: RfqView, investorId: string, room: number): Promise<{ files: Array<{ filename: string; content: Buffer }>; left: string[] }> {
  const wanted = received(rfq.quotes).filter((q) => q.document);
  if (!wanted.length) return { files: [], left: [] };
  const docs = await withTenant(s.tenantId, (tx) => tx.select({ id: complianceDocuments.id, name: complianceDocuments.name, key: complianceDocuments.storageKey }).from(complianceDocuments).where(and(
    eq(complianceDocuments.tenantId, s.tenantId), eq(complianceDocuments.relatedEntityType, "investor"), eq(complianceDocuments.relatedEntityId, investorId),
    inArray(complianceDocuments.id, wanted.map((q) => q.document!.id)))), scope(s));
  const files = await Promise.all(wanted.map(async (q) => {
    const d = docs.find((x) => x.id === q.document!.id), content = d ? await getObjectBytes(d.key).catch(() => null) : null;
    return { insurer: q.insurer, filename: d?.name ?? "", content };
  }));
  const readable = files.filter((x): x is typeof x & { content: Buffer } => !!x.content);
  if (readable.reduce((n, x) => n + x.content.length, 0) > room) return { files: [], left: wanted.map((q) => q.insurer) };
  return { files: readable.map(({ filename, content }) => ({ filename, content })), left: files.filter((x) => !x.content).map((x) => x.insurer) };
}

/** Mails the client the comparison and the insurers' own quotations, with the consent and compliance checks every client mail gets. */
export async function shareWithClient(s: SessionUser, opportunityId: string, terms: { validTill?: string | null; clientNote?: string | null } = {}): Promise<{ to: string; left: string[] }> {
  if (terms.validTill && terms.validTill < istToday()) throw fail("Pick a valid-until date from today on.");
  if (terms.validTill !== undefined || terms.clientNote !== undefined) {
    await withTenant(s.tenantId, async (tx) => {
      const r = await need(tx, s, await quotableOpportunity(tx, s, opportunityId));
      await tx.update(insuranceRfqs).set({
        ...(terms.validTill === undefined ? {} : { validTill: terms.validTill || null, ...(terms.validTill === r.validTill ? {} : { alerts: {} }) }),
        ...(terms.clientNote === undefined ? {} : { clientNote: terms.clientNote?.trim() || null }), updatedAt: new Date(),
      }).where(and(eq(insuranceRfqs.id, r.id), eq(insuranceRfqs.tenantId, s.tenantId)));
    }, scope(s));
  }
  const { pdf, name, rfq, investorId } = await comparisonPdf(s, opportunityId);
  const own = await originals(s, rfq, investorId, FILES_MAX_BYTES - pdf.length);
  return withTenant(s.tenantId, async (tx) => {
    const opp = await quotableOpportunity(tx, s, opportunityId), who = await people(tx, s, investorId);
    if (!who.client_email) throw fail("This client has no email. Download the PDF and send it yourself.", 409);
    const sender = await resolveEmailSender(tx, s.tenantId, s.userId);
    if (!sender.smtp && !sender.apiKey) throw fail("No mailbox is connected. Download the PDF and send it yourself.", 409);
    const mail = clientMail({ rfq, client: who.client, firm: firmName(await loadPdfBrand(tx, s.tenantId)), sender: who.sender, originals: own.files.length });
    const out = await composeAndSendEmail(tx, {
      tenantId: s.tenantId, subject: mail.subject, body: mail.text, category: "transactional", recipient: who.client_email, recipientName: who.client,
      investorId, actorUserId: s.userId, attachments: [{ filename: name, content: pdf }, ...own.files],
    });
    if (out.status !== "sent" && out.status !== "queued") return { to: "", why: out.reason ?? out.status };
    await tx.update(insuranceRfqs).set({ sharedAt: new Date(), updatedAt: new Date() }).where(and(eq(insuranceRfqs.id, rfq.id), eq(insuranceRfqs.tenantId, s.tenantId)));
    await audit(tx, s, opp.id, "insurance_rfq.shared", { quotes: received(rfq.quotes).length, originals: own.files.length });
    return { to: who.client_email, why: null };
  }, scope(s)).then((r) => {
    // Thrown here, after the commit: the attempt stays on the client's mail record.
    if (!r.to) throw fail(`The mail did not go: ${String(r.why).replace(/_/g, " ")}. Download the PDF and send it yourself.`, 409);
    return { to: r.to, left: own.left };
  });
}

/** The client got it another way (WhatsApp, by hand): it is with them from today. */
export async function markShared(tx: Tx, s: SessionUser, opp: ClientOpportunity): Promise<void> {
  const r = await need(tx, s, opp);
  if (!received(r.quotes).length) throw fail("Enter at least one quote first.", 409);
  if (r.sharedAt) return;
  await tx.update(insuranceRfqs).set({ sharedAt: new Date(), updatedAt: new Date() }).where(and(eq(insuranceRfqs.id, r.id), eq(insuranceRfqs.tenantId, s.tenantId)));
  await audit(tx, s, opp.id, "insurance_rfq.shared", { quotes: received(r.quotes).length, to: "Outside the CRM" });
}

/** Records the quotes as the Quotation step's own and moves the opportunity on. */
export async function carryQuotes(tx: Tx, s: SessionUser, opp: ClientOpportunity): Promise<StepResult> {
  const r = await need(tx, s, opp), quotes = received(r.quotes);
  if (!quotes.length) throw fail("Enter at least one quote first.");
  const stage = (await ensureInstanceFor(tx, s.tenantId, "opportunity", opp.id)).currentStageKey;
  const actor = { tenantId: s.tenantId, userId: s.userId };
  const asStep = (q: (typeof quotes)[number]) => ({ insurer: q.insurer, plan: q.plan, premium: q.premium, sumAssured: q.sumInsured ?? r.sumInsured });
  if (stage === "gi_quotation") return runStepAction(tx, actor, opp.id, { action: "quotes_ready", quotes: quotes.map(asStep) });
  if (stage === "li_quotation") return runStepAction(tx, actor, opp.id, { action: "quote_eligibility", ...asStep(quotes.find((q) => q.recommended) ?? quotes[0]) });
  throw fail("Bring the opportunity to its Quotation step first.", 409);
}

