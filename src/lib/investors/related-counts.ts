/**
 * Related List — Zoho-style counts on the client page (2026-12-16;
 * every firm since Design B).
 *
 * One line per kind of record about the client, with how many there are. A
 * click jumps to that list's folding card (`#rp-<key>`, ClientRelatedPanels;
 * design B1 of 2026-12-16) and opens it. The rows behind each card are
 * related-lists.ts, and every count here counts exactly those rows. Counts
 * are exact (Zoho stops at "10+").
 *
 * The page has already checked the viewer may open this client; every count
 * is of records about THIS client, the same rows its sections show.
 */
import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { taskIsAbout } from "@/lib/dashboard/my/window";
import { familyMeetingOfSql } from "@/lib/review-meetings/family";


export type RelatedCounts = {
  openTasks: number;
  closedTasks: number;
  serviceRequests: number;
  activity: number;
  /** Calls and visits only (the Calls list). */
  calls: number;
  meetings: number;
  openMeetings: number;
  closedMeetings: number;
  /** Open tasks already past their due time. */
  lateTasks: number;
  notes: number;
  opportunities: number;
  holdings: number;
  transactions: number;
  sips: number;
  businessEntries: number;
  fixedDeposits: number;
  expectedInflows: number;
  insurance: number;
  claims: number;
  /** Requests to insurers and what the client was offered; absent where the firm or the viewer has neither. */
  rfqs?: number;
  quotations?: number;
  riskProfiles: number;
  emails: number;
  whatsapp: number;
  documents: number;
  familyMembers: number;
};

export type RelatedItem = {
  key: string;
  group: "Work" | "Money" | "Profile" | "Contact";
  label: string;
  count: number;
  /** `#id` on the client page, or a module page filtered to this client. */
  href: string;
  /** How many need attention now (late tasks) — a red marker beside the count. */
  alert?: number;
  /** Where "+ New" goes, the client filled in where the form takes it. */
  newHref?: string;
  newLabel?: string;
};

/** The client page's own anchor for a section (RelatedListSection renders it). */
const sec = (key: string) => `#rl-sec-${key}`;

/**
 * The lines, in the order they show. `nominees` and `referrals` come from the
 * client record itself; `nominates` drops Nominees for a type that cannot
 * nominate (the section is not on the page then).
 */
export function relatedItems(
  investorId: string,
  c: RelatedCounts,
  extra: {
    nominees: number; referrals: number; nominates: boolean;
    /** Notes jump to the page's own Notes card (with its Add box) instead of a card of their own (Design B). */
    notesInline?: boolean;
    /** The viewer may raise an RFQ or a quotation. */
    canQuote?: boolean;
  },
): RelatedItem[] {
  const p = (key: string) => (key === "notes" && extra.notesInline ? "#rl-sec-notes" : `#rp-${key}`);
  const items: RelatedItem[] = [
    { key: "open_tasks", group: "Work", label: "Open tasks", count: c.openTasks, href: p("open_tasks"), alert: c.lateTasks, newHref: `/dashboard/tasks/new?investorId=${investorId}&from=client`, newLabel: "New task" },
    { key: "closed_tasks", group: "Work", label: "Closed tasks", count: c.closedTasks, href: p("closed_tasks") },
    { key: "service_requests", group: "Work", label: "Service requests", count: c.serviceRequests, href: p("service_requests"), newHref: "/dashboard/service-requests/new", newLabel: "New request" },
    { key: "calls", group: "Work", label: "Calls and visits", count: c.calls, href: p("calls"), newHref: `/dashboard/calls/new?investorId=${investorId}`, newLabel: "Log call" },
    { key: "open_meetings", group: "Work", label: "Open meetings", count: c.openMeetings, href: p("open_meetings"), newHref: `/dashboard/review-meetings/new?investorId=${investorId}`, newLabel: "Schedule" },
    { key: "closed_meetings", group: "Work", label: "Closed meetings", count: c.closedMeetings, href: p("closed_meetings") },
    { key: "notes", group: "Work", label: "Notes", count: c.notes, href: p("notes") },
    { key: "opportunities", group: "Work", label: "Opportunities", count: c.opportunities, href: p("opportunities") },
    { key: "holdings", group: "Money", label: "Holdings (folios)", count: c.holdings, href: p("holdings") },
    { key: "transactions", group: "Money", label: "MF transactions", count: c.transactions, href: p("transactions") },
    { key: "sips", group: "Money", label: "Active SIPs", count: c.sips, href: p("sips") },
    { key: "business_entries", group: "Money", label: "Business entries", count: c.businessEntries, href: p("business_entries"), newHref: `/dashboard/business-entries/new?investorId=${investorId}`, newLabel: "New entry" },
    { key: "insurance", group: "Money", label: "Insurance", count: c.insurance, href: p("insurance"), newHref: "/dashboard/insurance/new", newLabel: "New policy" },
    ...(c.rfqs == null ? [] : [{ key: "rfqs", group: "Money" as const, label: "RFQs", count: c.rfqs, href: p("rfqs"), ...(extra.canQuote ? { newHref: `/dashboard/insurance/rfq/new?investorId=${investorId}&nature=new`, newLabel: "New RFQ" } : {}) }]),
    ...(c.quotations == null ? [] : [{ key: "quotations", group: "Money" as const, label: "Quotations", count: c.quotations, href: p("quotations"), ...(extra.canQuote ? { newHref: `/dashboard/insurance/quotations/new?investorId=${investorId}`, newLabel: "New quotation" } : {}) }]),
    { key: "claims", group: "Money", label: "Claims", count: c.claims, href: p("claims"), newHref: "/dashboard/insurance-claims/new", newLabel: "New claim" },
    { key: "fixed_deposits", group: "Money", label: "Fixed deposits", count: c.fixedDeposits, href: p("fixed_deposits"), newHref: `/dashboard/fixed-deposits/new?investorId=${investorId}`, newLabel: "New FD" },
    { key: "expected_inflows", group: "Money", label: "Expected inflows", count: c.expectedInflows, href: p("expected_inflows") },
    { key: "risk_profiles", group: "Profile", label: "Risk profiles", count: c.riskProfiles, href: p("risk_profiles"), newHref: `/dashboard/risk-profiles/new?investorId=${investorId}`, newLabel: "New profile" },
    ...(extra.nominates
      ? [{ key: "nominees", group: "Profile" as const, label: "Nominees", count: extra.nominees, href: p("nominees") }]
      : []),
    { key: "family", group: "Profile", label: "Family members", count: c.familyMembers, href: p("family") },
    { key: "referrals", group: "Profile", label: "Referrals", count: extra.referrals, href: p("referrals") },
    { key: "emails", group: "Contact", label: "Emails", count: c.emails, href: p("emails") },
    { key: "whatsapp", group: "Contact", label: "WhatsApp", count: c.whatsapp, href: p("whatsapp") },
    { key: "documents", group: "Contact", label: "Attachments", count: c.documents, href: p("documents") },
  ];
  return items;
}


/** Every count in one round trip. */
export async function loadRelatedCounts(tx: Tx, tenantId: string, investorId: string): Promise<RelatedCounts> {
  const t = sql`${tenantId}::uuid`;
  const i = sql`${investorId}::uuid`;
  const res = await tx.execute(sql`
    SELECT
      (SELECT count(*) FROM tasks t WHERE t.tenant_id = ${t} AND t.deleted_at IS NULL AND ${taskIsAbout("t", i)}
         AND t.status NOT IN ('completed','cancelled'))::int AS open_tasks,
      (SELECT count(*) FROM tasks t WHERE t.tenant_id = ${t} AND t.deleted_at IS NULL AND ${taskIsAbout("t", i)}
         AND t.status IN ('completed','cancelled'))::int AS closed_tasks,
      (SELECT count(*) FROM service_requests s WHERE s.tenant_id = ${t} AND s.investor_id = ${i} AND s.type IS DISTINCT FROM 'feedback')::int AS service_requests,
      (SELECT count(*) FROM activities a WHERE a.tenant_id = ${t} AND a.subject_type = 'investor' AND a.subject_id = ${i})::int AS activity,
      ((SELECT count(*) FROM activities a WHERE a.tenant_id = ${t} AND a.subject_type = 'investor' AND a.subject_id = ${i}
         AND a.kind IN ('call','visit'))
       + (SELECT count(*) FROM tasks t WHERE t.tenant_id = ${t} AND t.deleted_at IS NULL AND t.type = 'call'
         AND t.status NOT IN ('completed','cancelled') AND ${taskIsAbout("t", i)}))::int AS calls,
      (SELECT count(*) FROM review_meetings m WHERE m.tenant_id = ${t}
         AND (m.investor_id = ${i} OR m.attendees @> jsonb_build_array(jsonb_build_object('kind', 'client', 'refId', ${investorId}::text)) OR ${familyMeetingOfSql(investorId)}))::int AS meetings,
      (SELECT count(*) FROM review_meetings m WHERE m.tenant_id = ${t}
         AND (m.investor_id = ${i} OR m.attendees @> jsonb_build_array(jsonb_build_object('kind', 'client', 'refId', ${investorId}::text)) OR ${familyMeetingOfSql(investorId)})
         AND m.status IN ('scheduled','confirmed','in_progress','rescheduled'))::int AS open_meetings,
      (SELECT count(*) FROM tasks t WHERE t.tenant_id = ${t} AND t.deleted_at IS NULL AND ${taskIsAbout("t", i)}
         AND t.status NOT IN ('completed','cancelled') AND t.due_at IS NOT NULL AND t.due_at < now())::int AS late_tasks,
      (SELECT count(*) FROM activities a WHERE a.tenant_id = ${t} AND a.subject_type = 'investor' AND a.subject_id = ${i}
         AND NULLIF(btrim(COALESCE(a.notes, '')), '') IS NOT NULL)::int AS notes,
      (SELECT count(*) FROM client_opportunities o WHERE o.tenant_id = ${t} AND o.investor_id = ${i})::int AS opportunities,
      (SELECT count(*) FROM folios f WHERE f.tenant_id = ${t} AND f.investor_id = ${i})::int AS holdings,
      (SELECT count(*) FROM transactions x WHERE x.tenant_id = ${t} AND x.investor_id = ${i})::int AS transactions,
      (SELECT count(*) FROM sips p WHERE p.tenant_id = ${t} AND p.investor_id = ${i} AND p.status = 'active')::int AS sips,
      (SELECT count(*) FROM business_entries b WHERE b.tenant_id = ${t} AND b.investor_id = ${i} AND b.status NOT IN ('cancelled','rejected'))::int AS business_entries,
      (SELECT count(*) FROM fixed_deposits d WHERE d.tenant_id = ${t} AND d.investor_id = ${i} AND d.deleted_at IS NULL)::int AS fixed_deposits,
      (SELECT count(*) FROM expected_inflows e WHERE e.tenant_id = ${t} AND e.investor_id = ${i})::int AS expected_inflows,
      (SELECT count(*) FROM insurance_policies p WHERE p.tenant_id = ${t} AND p.investor_id = ${i})::int AS insurance,
      (SELECT count(*) FROM insurance_claims c WHERE c.tenant_id = ${t} AND c.investor_id = ${i})::int AS claims,
      (SELECT count(*) FROM risk_profile_responses r WHERE r.tenant_id = ${t} AND r.investor_id = ${i})::int AS risk_profiles,
      (SELECT count(*) FROM communications m WHERE m.tenant_id = ${t} AND m.investor_id = ${i} AND m.channel = 'email')::int AS emails,
      (SELECT count(*) FROM communications m WHERE m.tenant_id = ${t} AND m.investor_id = ${i} AND m.channel = 'whatsapp')::int AS whatsapp,
      (SELECT count(*) FROM compliance_documents d WHERE d.tenant_id = ${t} AND d.related_entity_type = 'investor'
         AND d.related_entity_id = ${i} AND d.superseded_by_id IS NULL)::int AS documents,
      (SELECT count(*) FROM investors m, investors me WHERE me.tenant_id = ${t} AND me.id = ${i} AND me.family_id IS NOT NULL
         AND m.tenant_id = ${t} AND m.family_id = me.family_id AND m.id <> me.id
         AND m.deleted_at IS NULL AND m.merged_into_id IS NULL)::int AS family_members
  `);
  const r = ((res.rows ?? [])[0] ?? {}) as Record<string, unknown>;
  const n = (k: string) => Number(r[k] ?? 0) || 0;
  return {
    openTasks: n("open_tasks"), closedTasks: n("closed_tasks"), serviceRequests: n("service_requests"),
    activity: n("activity"), calls: n("calls"), meetings: n("meetings"),
    openMeetings: n("open_meetings"), closedMeetings: Math.max(0, n("meetings") - n("open_meetings")), lateTasks: n("late_tasks"), notes: n("notes"), opportunities: n("opportunities"),
    holdings: n("holdings"), transactions: n("transactions"), sips: n("sips"), businessEntries: n("business_entries"),
    fixedDeposits: n("fixed_deposits"), expectedInflows: n("expected_inflows"), insurance: n("insurance"),
    claims: n("claims"), riskProfiles: n("risk_profiles"), emails: n("emails"), whatsapp: n("whatsapp"),
    documents: n("documents"), familyMembers: n("family_members"),
  };
}
