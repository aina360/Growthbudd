/**
 * Quotations made on the Quotations page (flag "insuranceRfq"): typed in
 * directly, or picked from an RFQ's replies. Either way it is the
 * opportunity's own set of quotes, so the comparison, the mail to the client,
 * their choice and the policy work as they do for any other.
 */

import { and, eq, inArray, notInArray, sql } from "drizzle-orm";
import { withTenant, type Tx } from "@/db/client";
import { type ClientOpportunity, clientOpportunities, insuranceRfqQuotes, insuranceRfqs, investors, leads } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { assertActiveLicense, assertInvestorQuota } from "@/lib/auth/license";
import { can, requireAny } from "@/lib/auth/rbac";
import type { SessionUser } from "@/lib/auth/session";
import { ensureInstanceFor } from "@/lib/blueprints/poly-engine";
import { insuranceLeadStatus, isInsuranceLead, OPEN_STATUS_KEYS } from "@/lib/insurance/leads/core";
import { setInsuranceLeadStatus } from "@/lib/insurance/leads/service";
import { investorScopeSql, loadViewableInvestor } from "@/lib/investors/access";
import { loadEditableLead } from "@/lib/leads/access";
import { assertAssignable } from "@/lib/opportunities/assignees";
import { advanceOpportunity, createOpportunity } from "@/lib/opportunities/journey";
import { INSURANCE_JOURNEY_PATHS, journeyOf } from "@/lib/opportunities/stages";
import { typesFor, type RfqView } from "./core";
import { addClient } from "./create";
import { repeated, suggested, type DirectCreateInput, type DirectInput, type OfferInput } from "./direct-core";
import { cleanDetails, cleanTerms, productOfType } from "./form";
import { AFTER_CHOICE } from "./list-core";
import { istToday } from "./renewal-core";
import { audit, carryQuotes, fail, loadRfq, need, nextNo, quotableOpportunity, renewalLink, scope, sideOf } from "./service";
import { assertOwnType, ownTypeSql } from "../staff-line";

const EDIT_CLIENT = ["investor.edit.all", "investor.edit.assigned"] as const;
const text = (n: number | null | undefined) => (n ? String(n) : null);
const quotationStep = (opp: ClientOpportunity) => (journeyOf(opp) === "ins_life" ? "li_quotation" : "gi_quotation");
const stageOf = async (tx: Tx, s: SessionUser, opp: ClientOpportunity) => (await ensureInstanceFor(tx, s.tenantId, "opportunity", opp.id)).currentStageKey;

/** True while the client has not been given these quotes: later, "Revise" starts a new version. */
async function notYetGiven(tx: Tx, s: SessionUser, opp: ClientOpportunity, rfq: RfqView | null): Promise<boolean> {
  if (rfq?.sharedAt) return false;
  const journey = journeyOf(opp);
  if (!journey) return true;
  const path = INSURANCE_JOURNEY_PATHS[journey] as readonly string[];
  return path.indexOf(await stageOf(tx, s, opp)) <= path.indexOf(quotationStep(opp));
}

/** The need, the talk and the papers are behind a client who is being quoted. */
async function toQuotationStep(tx: Tx, s: SessionUser, opp: ClientOpportunity): Promise<void> {
  const journey = journeyOf(opp);
  if (!journey) return;
  const path = INSURANCE_JOURNEY_PATHS[journey] as readonly string[], target = path.indexOf(quotationStep(opp));
  for (let i = 0; i < path.length; i++) {
    const at = path.indexOf(await stageOf(tx, s, opp));
    if (at < 0 || at >= target) return;
    const r = await advanceOpportunity(tx, { tenantId: s.tenantId, userId: s.userId }, opp.id, { remarks: "Quotation entered" });
    if (!r.ok) throw fail(r.error, r.status);
  }
}

/** Once the client has the quotation, the journey is at their review. A life quotation waits for their choice instead. */
export async function followShared(tx: Tx, s: SessionUser, opp: ClientOpportunity): Promise<void> {
  const rfq = await loadRfq(tx, s.tenantId, opp.id);
  if (rfq?.direct && rfq.sharedAt && journeyOf(opp) === "ins_general" && (await stageOf(tx, s, opp)) === "gi_quotation") {
    const r = await carryQuotes(tx, s, opp);
    if (!r.ok) throw fail(r.error, r.status);
  }
}

async function saveDirect(tx: Tx, s: SessionUser, opp: ClientOpportunity, input: DirectInput): Promise<void> {
  if (!typesFor(sideOf(opp)).some(([k]) => k === input.policyType)) throw fail("Life and general insurance need separate quotations. Pick a category of the same kind.");
  assertOwnType(s, input.policyType);
  const twice = repeated(input.options);
  if (twice) throw fail(`${twice} is there twice. Keep one quote for each insurer.`);
  if (input.validTill && input.validTill < istToday()) throw fail("Pick a valid-until date from today on.");
  const before = await loadRfq(tx, s.tenantId, opp.id);
  if (before && !before.direct) throw fail(`${before.rfqNo} is an RFQ. Edit it there.`, 409);
  if (!(await notYetGiven(tx, s, opp, before))) throw fail("The client already has this quotation. Press Revise first.", 409);

  const pick = suggested(input.options), now = new Date();
  const values = {
    policyType: input.policyType, nature: input.nature, plan: input.plan?.trim() || null, sumInsured: text(input.sumInsured),
    details: cleanDetails(input.policyType, { ...(input.line ? { line: input.line } : {}), ...(input.idv ? { idv: String(input.idv) } : {}) }),
    validTill: input.validTill || null, clientNote: input.clientNote?.trim() || null, alerts: {}, updatedAt: now,
    renewalOf: null, renewalDueOn: null,
    ...(input.renewalOf && input.nature === "renewal" ? await renewalLink(tx, s.tenantId, opp, input.renewalOf) : {}),
  };
  let id = before?.id;
  if (id) await tx.update(insuranceRfqs).set(values).where(and(eq(insuranceRfqs.id, id), eq(insuranceRfqs.tenantId, s.tenantId)));
  else {
    const [row] = await tx.insert(insuranceRfqs).values({ ...values, direct: true, tenantId: s.tenantId, opportunityId: opp.id, rfqNo: await nextNo(tx, s.tenantId, "QT"), createdBy: s.userId }).returning({ id: insuranceRfqs.id });
    id = row.id;
  }

  const old = new Map((before?.quotes ?? []).map((q) => [q.insurer.toLowerCase(), q.id])), kept: string[] = [];
  for (const [i, o] of input.options.entries()) {
    const row = {
      insurer: o.insurer.trim(), status: "quoted" as const, plan: o.plan?.trim() || null, premium: String(o.premium), sumInsured: text(o.sumInsured),
      // The insurer's own IDV; the same as asked when it is not given.
      terms: cleanTerms(input.policyType, { ...(input.idv && input.policyType === "motor" ? { idv: String(input.idv) } : {}), ...o.terms }),
      covers: [...new Set(o.covers.map((c) => c.trim()).filter(Boolean))], notes: o.notes?.trim() || null, recommended: o === pick, offered: true, updatedAt: now,
    };
    const had = old.get(row.insurer.toLowerCase());
    if (had) {
      // A premium typed over: the split before GST was for the old one.
      const same = Number(before!.quotes.find((q) => q.id === had)!.premium) === o.premium;
      await tx.update(insuranceRfqQuotes).set({ ...row, ...(same ? {} : { netPremium: null, gst: null }) }).where(and(eq(insuranceRfqQuotes.id, had), eq(insuranceRfqQuotes.tenantId, s.tenantId)));
      kept.push(had);
    } else {
      const [q] = await tx.insert(insuranceRfqQuotes).values({ ...row, tenantId: s.tenantId, rfqId: id, repliedAt: now, createdAt: new Date(now.getTime() + i) }).returning({ id: insuranceRfqQuotes.id });
      kept.push(q.id);
    }
  }
  await tx.delete(insuranceRfqQuotes).where(and(eq(insuranceRfqQuotes.tenantId, s.tenantId), eq(insuranceRfqQuotes.rfqId, id), notInArray(insuranceRfqQuotes.id, kept)));

  // The expected premium follows our suggestion unless someone typed their own.
  const was = before?.quotes.find((q) => q.recommended)?.premium;
  if (opp.expectedValue == null || Number(opp.expectedValue) === was) {
    await tx.update(clientOpportunities).set({ expectedValue: String(pick.premium), updatedAt: now }).where(and(eq(clientOpportunities.id, opp.id), eq(clientOpportunities.tenantId, s.tenantId)));
  }
  await audit(tx, s, opp.id, before ? "insurance_rfq.update" : "insurance_rfq.create", { direct: true, policyType: input.policyType, quotes: input.options.length });
}

/** The client of a lead: the one it is already linked to, else a new record that converting the lead goes back to. */
async function clientOfLead(tx: Tx, s: SessionUser, given: { leadId: string; mobile?: string | null; email?: string | null }) {
  const lead = await loadEditableLead(tx, s, given.leadId);
  if (!isInsuranceLead(lead)) throw fail("This is an investment lead. Convert it to a client first.", 409);
  const linked = lead.convertedInvestorId ?? lead.clientInvestorId;
  if (!lead.convertedInvestorId && !OPEN_STATUS_KEYS.includes(insuranceLeadStatus(lead)?.key as (typeof OPEN_STATUS_KEYS)[number])) throw fail("This lead is closed. Open it again first.", 409);
  if (linked) return { lead, investorId: linked, made: false };
  requireAny(s.roles, [...EDIT_CLIENT], s.permissions);
  const investorId = await addClient(tx, s, { name: lead.name, mobile: given.mobile || lead.phone || "", email: given.email || lead.email }, { rmId: lead.ownerId, branchId: lead.branchId, from: "insurance_quotation" });
  await tx.update(leads).set({ clientInvestorId: investorId, updatedAt: new Date() }).where(and(eq(leads.id, lead.id), eq(leads.tenantId, s.tenantId)));
  return { lead, investorId, made: true };
}

const hasClient = (s: SessionUser, leadId: string): Promise<boolean> => withTenant(s.tenantId, async (tx) => {
  const [l] = await tx.select({ a: leads.convertedInvestorId, b: leads.clientInvestorId }).from(leads).where(and(eq(leads.id, leadId), eq(leads.tenantId, s.tenantId))).limit(1);
  return !!(l?.a ?? l?.b);
}, scope(s));

/** Fills a client's blank mobile or email with what was typed; what is on file stays. */
async function fillContact(tx: Tx, s: SessionUser, c: typeof investors.$inferSelect, given: { mobile?: string | null; email?: string | null }): Promise<void> {
  const mobile = (given.mobile ?? "").replace(/[^0-9]/g, "").slice(-10), email = given.email?.trim().toLowerCase();
  const set = { ...(!c.phone && mobile.length === 10 ? { phone: mobile } : {}), ...(!c.email && email ? { email } : {}) };
  if (!Object.keys(set).length || !EDIT_CLIENT.some((k) => can(s.roles, k, s.permissions))) return;
  await tx.update(investors).set({ ...set, updatedAt: new Date() }).where(and(eq(investors.id, c.id), eq(investors.tenantId, s.tenantId)));
  await recordAudit(tx, { tenantId: s.tenantId, actorUserId: s.userId, action: "investor.update", entityType: "investor", entityId: c.id, before: { phone: c.phone, email: c.email }, after: { ...set, from: "insurance_quotation" } });
}

export type SavedQuotation = { opportunityId: string; quotes: Array<{ id: string; insurer: string }> };
const saved = async (tx: Tx, s: SessionUser, opportunityId: string): Promise<SavedQuotation> =>
  ({ opportunityId, quotes: (await loadRfq(tx, s.tenantId, opportunityId))!.quotes.map(({ id, insurer }) => ({ id, insurer })) });

export async function createDirect(s: SessionUser, input: DirectCreateInput): Promise<SavedQuotation> {
  await assertActiveLicense(s.tenantId, s.roles);
  const who = input.client;
  if ("name" in who || ("leadId" in who && !(await hasClient(s, who.leadId)))) await assertInvestorQuota(s.tenantId, s.roles, 1);
  if ("name" in who) requireAny(s.roles, [...EDIT_CLIENT], s.permissions);
  return withTenant(s.tenantId, async (tx) => {
    const from = "leadId" in who ? await clientOfLead(tx, s, who) : null;
    const investorId = from?.investorId ?? ("id" in who ? who.id : await addClient(tx, s, who as { name: string; mobile: string; email?: string | null }, { from: "insurance_quotation" }));
    const client = await loadViewableInvestor(tx, s, investorId);
    if (!client || client.mergedIntoId) throw fail("Client not found", 404);
    if (!("name" in who) && !from?.made) await fillContact(tx, s, client, who);
    if (input.ownerId && input.ownerId !== s.userId) await assertAssignable(tx, s, investorId, input.ownerId);
    const { opportunity } = await createOpportunity(tx, { tenantId: s.tenantId, userId: s.userId }, {
      investorId, product: productOfType(input.policyType), ownerId: input.ownerId || s.userId, source: "manual", alwaysNew: true,
      expectedValue: suggested(input.options).premium, sourceLeadId: from?.lead.id ?? null,
    });
    const opp = await quotableOpportunity(tx, s, opportunity.id);
    await saveDirect(tx, s, opp, input);
    await toQuotationStep(tx, s, opp);
    if (from && !from.lead.convertedInvestorId) await setInsuranceLeadStatus(tx, s, { ...from.lead, clientInvestorId: investorId }, { status: "proposal_sent", reason: null }, {});
    return saved(tx, s, opp.id);
  }, scope(s));
}

export async function updateDirect(s: SessionUser, opportunityId: string, input: DirectInput): Promise<SavedQuotation> {
  await assertActiveLicense(s.tenantId, s.roles);
  return withTenant(s.tenantId, async (tx) => {
    // Two people saving at once take turns.
    await tx.execute(sql`SELECT 1 FROM client_opportunities WHERE id = ${opportunityId}::uuid AND tenant_id = ${s.tenantId}::uuid FOR UPDATE`);
    const opp = await quotableOpportunity(tx, s, opportunityId);
    if (!(await need(tx, s, opp)).direct) throw fail("Not found", 404);
    await saveDirect(tx, s, opp, input);
    return saved(tx, s, opp.id);
  }, scope(s));
}

/** A quotation from an RFQ: which replies go to the client, our suggestion, until when, and a note. */
export async function offerFromRfq(s: SessionUser, input: OfferInput): Promise<{ opportunityId: string }> {
  await assertActiveLicense(s.tenantId, s.roles);
  return withTenant(s.tenantId, async (tx) => {
    const opp = await quotableOpportunity(tx, s, input.opportunityId), rfq = await need(tx, s, opp);
    if (rfq.direct) throw fail("Not found", 404);
    if (!(await notYetGiven(tx, s, opp, rfq))) throw fail("The client already has this quotation. Press Revise first.", 409);
    if (input.validTill && input.validTill < istToday()) throw fail("Pick a valid-until date from today on.");
    const priced = rfq.quotes.filter((q) => q.status === "quoted" && Number(q.premium) > 0), chosen = priced.filter((q) => input.quoteIds.includes(q.id));
    if (!chosen.length) throw fail("Tick at least one quote.");
    const pick = suggested(chosen.map((q) => ({ id: q.id, premium: Number(q.premium), recommended: q.id === input.recommendedId }))), now = new Date(), ids = chosen.map((q) => q.id);
    const mine = and(eq(insuranceRfqQuotes.tenantId, s.tenantId), eq(insuranceRfqQuotes.rfqId, rfq.id));
    await tx.update(insuranceRfqQuotes).set({ offered: true, recommended: sql`${insuranceRfqQuotes.id} = ${pick.id}::uuid`, updatedAt: now }).where(and(mine, inArray(insuranceRfqQuotes.id, ids)));
    const out = priced.filter((q) => !ids.includes(q.id)).map((q) => q.id);
    if (out.length) await tx.update(insuranceRfqQuotes).set({ offered: false, recommended: false, updatedAt: now }).where(and(mine, inArray(insuranceRfqQuotes.id, out)));
    await tx.update(insuranceRfqs).set({ validTill: input.validTill || null, clientNote: input.clientNote?.trim() || null, alerts: {}, updatedAt: now }).where(and(eq(insuranceRfqs.id, rfq.id), eq(insuranceRfqs.tenantId, s.tenantId)));
    await audit(tx, s, opp.id, "insurance_rfq.offer", { insurers: chosen.map((q) => q.insurer) });
    await toQuotationStep(tx, s, opp);
    return { opportunityId: opp.id };
  }, scope(s));
}

export type OfferableRfq = {
  opportunityId: string; rfqNo: string; client: string; policyType: string; validTill: string | null; clientNote: string | null;
  quotes: Array<{ id: string; insurer: string; plan: string | null; premium: number; recommended: boolean; offered: boolean }>;
};
const GIVEN = ["gi_review", ...AFTER_CHOICE];
/** Open RFQs with a premium in, that the client has not been given: newest first, quotes cheapest first. */
export async function offerableRfqs(tx: Tx, s: SessionUser): Promise<OfferableRfq[]> {
  const visible = await investorScopeSql(tx, s, "i");
  const rows = (await tx.execute(sql`
    SELECT r.opportunity_id, r.rfq_no, i.name AS client, r.policy_type, r.valid_till::text AS valid_till, r.client_note, x.quotes
      FROM insurance_rfqs r
      JOIN client_opportunities o ON o.id = r.opportunity_id AND o.tenant_id = r.tenant_id
      JOIN investors i ON i.id = o.investor_id AND i.tenant_id = o.tenant_id
      LEFT JOIN blueprint_instances bi ON bi.tenant_id = o.tenant_id AND bi.subject_type = 'opportunity' AND bi.subject_id = o.id
      JOIN LATERAL (
        SELECT jsonb_agg(jsonb_build_object('id', q.id, 'insurer', q.insurer, 'plan', q.plan, 'premium', q.premium, 'recommended', q.recommended, 'offered', q.offered) ORDER BY q.premium, q.insurer) AS quotes
          FROM insurance_rfq_quotes q WHERE q.tenant_id = r.tenant_id AND q.rfq_id = r.id AND q.status = 'quoted' AND q.premium > 0) x ON x.quotes IS NOT NULL
     WHERE r.tenant_id = ${s.tenantId}::uuid AND NOT r.direct AND r.shared_at IS NULL AND o.status = 'open' AND i.deleted_at IS NULL AND ${visible} AND ${ownTypeSql(s, sql`r.policy_type`)}
       AND COALESCE(bi.current_stage_key, 'identified') NOT IN (${sql.join(GIVEN.map((k) => sql`${k}`), sql`, `)})
     ORDER BY r.created_at DESC LIMIT 300`)).rows as Array<Record<string, any>>;
  return rows.map((r) => ({
    opportunityId: r.opportunity_id, rfqNo: r.rfq_no, client: r.client, policyType: r.policy_type, validTill: r.valid_till, clientNote: r.client_note,
    quotes: (r.quotes as Array<Record<string, any>>).map((q) => ({ id: q.id, insurer: q.insurer, plan: q.plan, premium: Number(q.premium), recommended: q.recommended === true, offered: q.offered !== false })),
  }));
}
