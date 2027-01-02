import { RecordPager } from "@/components/common/RecordPager";
import { TagsEditor } from "@/components/tags/TagsEditor";
import { readTags } from "@/lib/tags/core";
import { mayTagRecord } from "@/lib/tags/server";
import { isKycDone } from "@/lib/kyc/status";
import { MapClientActions } from "@/components/families/MapClientActions";
import { riskProfileLapsed } from "@/lib/risk-profile/expiry";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { and, desc, eq, isNull, or, sql } from "drizzle-orm";
import { attendeeIs } from "@/lib/review-meetings/attendees";
import { familyMeetingOfSql } from "@/lib/review-meetings/family";
import { Suspense } from "react";
import {
  Phone, Mail, MessageCircle, MessagesSquare, MapPin, AlertTriangle, User2, ShieldCheck, ArrowRight, Wallet,
  Download, FileText, Receipt, CalendarPlus, ListPlus, Plus, TrendingUp, PieChart, Percent, Sparkles,
  Home, ChevronRight,
} from "lucide-react";
import { DownloadButton } from "@/components/common/SecureLinkButtons";
import { withTenant } from "@/db/client";
import { loadClientCategories } from "@/lib/investors/client-categories-server";
import { categoryIsAuto } from "@/lib/investors/category-rules-server";
import { categoryText } from "@/lib/investors/client-categories";
import {
  investors,
  folios,
  sips,
  goals,
  transactions,
  communications,
  tasks,
  serviceRequests,
  consents,
  auditLog,
  users,
  families,
  reviewMeetings,
  riskProfileResponses,
  activities,
} from "@/db/schema";
import { requireSession } from "@/lib/auth/session";
import { loadViewableInvestor } from "@/lib/investors/access";
import { formatINR, formatDate, formatRelative, formatPhone } from "@/lib/utils";
import { formatMoney, formatPercent } from "@/lib/format";
import { fromActivities, fromCommunications, fromMeetings, fromServiceRequests, fromTasks, mergeTimeline } from "@/lib/timeline";
import { TASK_DEAD } from "@/lib/metrics/tasks";
import { SR_CLOSED } from "@/lib/metrics/service";
import { CheckInButton } from "@/components/activities/ActivityLogger";
import { ChangeLogButton } from "@/components/common/ChangeLog";
import { ClientMasterDownload } from "@/components/investors/ClientMasterDownload";
import { RecordProvenance } from "@/components/common/RecordProvenance";
import { RowActions } from "@/components/common/RowActions";
import { RecordMenu, RecordMenuSeparator } from "@/components/common/RecordMenu";
import { RecordTimeline } from "@/components/common/RecordTimeline";
import { VerifyContact } from "@/components/investors/VerifyContact";
import { AiClientBrief } from "@/components/investors/AiClientBrief";
import { BestTimeBadge } from "@/components/investors/BestTimeBadge";
import { OnboardingWizardButton } from "@/components/investors/OnboardingWizard";
import { SendTemplateButtons } from "@/components/comms/SendTemplateButtons";
import { NomineeSection } from "@/components/investors/NomineeSection";
import { ReferralSection, type ReferredLead } from "@/components/investors/ReferralSection";
import { ReferredBySection } from "@/components/investors/ReferredBySection";
import { loadDirectReferrals, loadReferrer } from "@/lib/investors/referred-by";
import { REFERRAL_DETAILS_FLAG, loadPeopleDetails } from "@/lib/investors/referral-details";
import { CLIENT_FULL_ADDRESS_FLAG, profilePlace } from "@/lib/investors/full-address";
import { displayPan } from "@/lib/investors/pan-display";
import { loadClientHeaderFields } from "@/lib/custom-fields/header";
import { ClientSipList } from "@/components/investors/ClientSipList";
import { CustomFieldsCard } from "@/components/common/CustomFieldsCard";
import { RiskProfilePdfButtons } from "@/components/risk-profile/RiskProfileName";
import { SendRiskProfileLinkButton } from "@/components/risk-profile/SendRiskProfileLinkButton";
import { UploadRiskProfileButton } from "@/components/risk-profile/UploadRiskProfileButton";
import { loadTenantLicense } from "@/lib/auth/license";
import { GroupCodeField } from "@/components/investors/GroupCodeField";
import { GROUP_CODE_FAMILY_FLAG } from "@/lib/families/group-code";
import { loadGroupCodeDetails } from "@/lib/families/group-code-view";
import { isFieldAllowed } from "@/lib/auth/field-gate";
import { ClientTimelineButton } from "@/components/investors/ClientTimelineButton";
import { InvestorBlueprintStageBar } from "@/components/investors/InvestorBlueprintStageBar";
import { blueprintVisible } from "@/lib/blueprints/visibility";
import { ClientGifts } from "@/components/investors/ClientGifts";
import { plainFactor } from "@/lib/investors/health-plain";
import { PortfolioAllocation } from "@/components/investors/PortfolioAllocation";
import { FamilySnapshot } from "@/components/investors/FamilySnapshot";
import { StatementActions } from "@/components/investors/StatementActions";
import { WealthStoryButton } from "@/components/investors/WealthStoryButton";
import { valueInvestor } from "@/lib/finance/valuation";
import { loadExposureBook } from "@/lib/investors/exposure-book";
import { ChurnRiskCard } from "@/components/investors/ChurnRiskCard";
import { churnForInvestor } from "@/lib/churn/scan";
import { TransactionLedger } from "@/components/investors/TransactionLedger";
import { SipHealthCard, type SipHealth } from "@/components/investors/SipHealthCard";
import { ExpectedInflowsCard } from "@/components/investors/ExpectedInflowsCard";
import { ClientInsuranceTiles } from "@/components/investors/ClientInsuranceTiles";
import { InsuranceCrossSell } from "@/components/investors/InsuranceCrossSell";
import { INSURANCE_LEADS_FLAG } from "@/lib/insurance/leads/core";
import { loadInsuranceCrossSell } from "@/lib/insurance/leads/cross-sell";
import { loadClientRfqs } from "@/lib/insurance/rfq/list";
import { loadClientQuotations } from "@/lib/insurance/rfq/quotations";
import { mayRaiseRfq, seesQuotes } from "@/lib/insurance/rfq/service";
import { CrossSellCard } from "@/components/investors/CrossSellCard";
import { OpportunitiesPanel } from "@/components/opportunities/OpportunitiesPanel";
import { ClientFdPanel } from "@/components/fixed-deposits/ClientFdPanel";
import { ClientNsePanel } from "@/components/nse/ClientNsePanel";
import { canEditFds } from "@/lib/fixed-deposits/service";
import { InvestorDocumentsSection } from "@/components/investors/InvestorDocumentsSection";
import { RecordNotes } from "@/components/common/RecordNotes";
import { InvestorAvatarEditor } from "@/components/investors/InvestorAvatarEditor";
import { EmailRelatedList } from "@/components/comms/EmailRelatedList";
import { can } from "@/lib/auth/rbac";
import { canMergeClients, MERGE_FORBIDDEN } from "@/lib/investors/merge-access";
import { ClientExitButton } from "@/components/investors/ClientExitButton";
import { KycCheckButton } from "@/components/investors/KycCheckButton";
import { WhatsAppRelatedList } from "@/components/comms/WhatsAppRelatedList";
import { InvestorDetailTabs } from "@/components/investors/InvestorDetailTabs";
import { EditClientDetailsLink } from "@/components/investors/EditClientDetailsLink";
import { InlineEditField, type InlineEditSpec } from "@/components/investors/InlineEditField";
import { BlueprintStatusKV } from "@/components/investors/BlueprintStatusKV";
import { ReviewCadenceEditor } from "@/components/investors/ReviewCadenceEditor";
import { PortalAccessButton } from "@/components/investors/PortalAccessButton";
import { ClientLoginButton } from "@/components/client-portal/staff/ClientLoginButton";
import { RecordBusinessImpact } from "@/components/investors/RecordBusinessImpact";
import { ClientActiveToggle } from "@/components/investors/ClientActiveToggle";
import { ClientReportButton } from "@/components/investors/ClientReportButton";
import { CLIENT_REPORT_FLAG } from "@/lib/investors/client-report-sections";
import { ClientHeadlineTiles } from "@/components/investors/ClientHeadlineTiles";
import { ClientNeedsAttention } from "@/components/investors/ClientNeedsAttention";
import { needsAttention } from "@/lib/investors/needs-attention";
import { SummaryInlineEdit } from "@/components/investors/SummaryInlineEdit";
import { ClientMergeNotice } from "@/components/investors/ClientMergeNotice";
import { loadMergeLinks } from "@/lib/investors/merge-links";
import { StickyClientBar } from "@/components/investors/StickyClientBar";
import { Card } from "@/components/ui/Card";
import { ROUND_BUTTON } from "@/components/ui/round-button-class";
import { PanReveal } from "@/components/investors/PanReveal";
import { HoldingsTable } from "@/components/investors/HoldingsTable";
import { computeHoldingsTotals } from "@/lib/finance/holdings-totals";
import { SuitabilityCard } from "@/components/investors/SuitabilityCard";
import { ClientBusinessEntries } from "@/components/investors/ClientBusinessEntries";
import { loadClientBusinessEntries } from "@/lib/business/client-entries";
import { loadProductLabels } from "@/lib/business/dropdowns-server";
import { KycDataViewer } from "@/components/investors/KycDataViewer";
import { Stat } from "@/components/dashboards/DashboardShared";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { buttonClass } from "@/components/ui/button-class";
import { MENU_ICON, MENU_ITEM } from "@/components/ui/menu-item-class";
import { clientCompleteness } from "@/lib/investors/completeness";
import { assetClassExposure } from "@/lib/investors/asset-class";
import { assessSuitability } from "@/lib/investors/suitability";
import { getClientHealth } from "@/lib/metrics/health";
import {
  CLIENT_GSTIN_FLAG, CLIENT_TYPE_KEYS, FATCA_ENTITY_CLASSES, GUARDIAN_RELATIONS, NRI_ACCOUNT_TYPES, canNominate, clientTypeDef, clientTypeLabel,
  hasAdultDetails, hasPersonalDetails, majorityDate, singleHoldingOnly, type ClientTypeDetails,
} from "@/lib/investors/client-types";
import {
  RelatedListsContainer,
  RelatedListsManager,
  RelatedListSection,
  type RelatedListDef,
} from "@/components/common/RelatedLists";
import { contactLogAttrs } from "@/lib/activities/contact-log";
import { amountFields, MONEY_LISTS } from "@/lib/investors/amounts";
import { loadRelatedCounts, relatedItems, type RelatedItem } from "@/lib/investors/related-counts";
import { ClientRelatedList } from "@/components/investors/ClientRelatedList";
import { ClientRelatedPanels } from "@/components/investors/ClientRelatedPanels";
import { WhatsAppChatLink } from "@/components/comms/WhatsAppChatLink";
import { reviewCountedSql } from "@/lib/investors/review-clients";
import { phoneProblem } from "@/lib/phone";

/**
 * The Related List's counts, loaded once and streamed into both the side
 * list and the folding cards, so the page never waits for them. Lists whose
 * field the firm has switched off are left out (the rows API refuses them too).
 */
async function loadRelatedListItems(props: {
  tenantId: string; investorId: string; nominees: number; nominates: boolean; referrals: number;
  showRisk: boolean; showSip: boolean; amounts: boolean; seesClaims: boolean; notesInline?: boolean; quotes: boolean; canQuote: boolean;
}): Promise<RelatedItem[]> {
  const counts = await withTenant(props.tenantId, async (tx) => {
    const c = await loadRelatedCounts(tx, props.tenantId, props.investorId);
    if (!props.quotes) return c;
    return { ...c, rfqs: (await loadClientRfqs(tx, props.tenantId, props.investorId)).length, quotations: (await loadClientQuotations(tx, props.tenantId, props.investorId)).length };
  });
  return relatedItems(props.investorId, counts, props).filter(
    (i) => (i.key !== "risk_profiles" || props.showRisk) && (i.key !== "sips" || props.showSip)
      && (props.amounts || !MONEY_LISTS.includes(i.key)) && (i.key !== "claims" || props.seesClaims),
  );
}
async function RelatedListLoader({ items, userId }: { items: Promise<RelatedItem[]>; userId: string }) {
  return <ClientRelatedList items={await items} userId={userId} />;
}
async function RelatedPanelsLoader({ items, userId, investorId }: { items: Promise<RelatedItem[]>; userId: string; investorId: string }) {
  return <ClientRelatedPanels items={await items} userId={userId} investorId={investorId} />;
}

/**
 * The page's sections, in default order, grouped by the tab that shows them.
 * "Customize page" (in the More menu) hides and reorders them per browser.
 */
const INVESTOR_DETAIL_SECTIONS: RelatedListDef[] = [
  // Overview
  { key: "attention", label: "Needs attention" },
  { key: "opportunities", label: "Opportunities — products the client wants next" },
  { key: "insurance_cross_sell", label: "Insurance cross-sell" },
  { key: "notes", label: "Notes" },
  { key: "recent", label: "Recent activity" },
  { key: "summary", label: "Review schedule" },
  // Portfolio
  { key: "valuation", label: "Portfolio summary, statements & reports" },
  { key: "holdings", label: "Holdings" },
  { key: "allocation", label: "Portfolio allocation & suitability" },
  { key: "transactions", label: "Transaction history" },
  { key: "churn", label: "Churn risk" },
  { key: "fixed_deposits", label: "Fixed deposits" },
  { key: "nse", label: "NSE MF Invest" },
  { key: "expected_inflows", label: "Expected inflows" },
  { key: "cross_sell", label: "Cross-sell / holdings elsewhere" },
  // SIPs & goals
  { key: "sips_goals", label: "SIPs & goals" },
  { key: "sip_health", label: "SIP health" },
  // KYC & profile
  { key: "master", label: "Client details" },
  { key: "nominees", label: "Nominees" },
  { key: "risk_history", label: "Risk profile history" },
  { key: "kyc_data", label: "Details captured at onboarding" },
  { key: "custom_fields", label: "Custom fields" },
  // Activity
  { key: "related", label: "Activity timeline" },
  { key: "related_lists", label: "Related lists" },
  { key: "emails", label: "Emails" },
  { key: "whatsapp", label: "WhatsApp" },
  { key: "family", label: "Family snapshot" },
  { key: "referrals", label: "Referrals" },
  { key: "gifts", label: "Birthday gifts & budget" },
  // Documents
  { key: "documents", label: "Documents & attachments" },
];

/**
 * Tab groups for Client 360. The Portfolio count is the holdings behind it; a
 * zero is left off because most clients on a CSV-only book have none loaded,
 * and "Portfolio 0" beside a ₹1.8 Cr AUM read as a contradiction.
 */
function investorDetailTabs(counts: { holdings: number }, amounts: boolean) {
  const tabs = [
    { key: "overview", label: "Overview", sections: ["attention", "opportunities", "insurance_cross_sell", "notes", "recent", "summary"] },
    {
      key: "portfolio",
      label: "Portfolio",
      sections: ["valuation", "holdings", "allocation", "transactions", "churn", "fixed_deposits", "nse", "expected_inflows", "cross_sell"],
      count: counts.holdings > 0 ? counts.holdings : undefined,
    },
    { key: "sips", label: "SIPs & goals", sections: ["sips_goals", "sip_health"] },
    { key: "profile", label: "KYC & profile", sections: ["master", "nominees", "risk_history", "kyc_data", "custom_fields"] },
    { key: "activity", label: "Activity", sections: ["related", "related_lists", "emails", "whatsapp", "family", "referrals", "gifts"] },
    { key: "documents", label: "Documents", sections: ["documents"] },
  ];
  // Someone who may not see investment amounts has no Portfolio or SIP tab at all.
  return amounts ? tabs : tabs.filter((t) => t.key !== "portfolio" && t.key !== "sips");
}

/** One line of the details card: the label left, the value right. */
function DetailRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 py-2.5">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 flex-1 text-right font-medium">{children}</dd>
    </div>
  );
}

/** Status beside the name: colour only where the status asks for attention. */
function statusTone(status: string | null | undefined): BadgeTone {
  switch (status) {
    case "active": return "success";
    case "dormant":
    case "inactive": return "warning";
    case "redemption_risk": return "danger";
    default: return "neutral";
  }
}

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function InvestorDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // Guard against malformed links (e.g. /dashboard/investors/undefined produced
  // by an empty-state dashboard widget): bounce to the clients list instead of a
  // dead-end 404 (and avoid the "invalid uuid" DB error a non-uuid id would throw).
  if (!id || !UUID_RE.test(id)) {
    redirect("/dashboard/investors");
  }
  const session = await requireSession();
  const license = await loadTenantLicense(session.tenantId, session.roles);
  const showBlueprint = await blueprintVisible(session);

  const showPan = isFieldAllowed(license, "investor", "pan");
  const showDob = isFieldAllowed(license, "investor", "dob");
  const showPhone = isFieldAllowed(license, "investor", "phone");
  const showEmail = isFieldAllowed(license, "investor", "email");
  const showCity = isFieldAllowed(license, "investor", "city");
  const showState = isFieldAllowed(license, "investor", "state");
  const showPincode = isFieldAllowed(license, "investor", "pincode");
  const showAddress = isFieldAllowed(license, "investor", "address") || showCity || showState || showPincode;
  // Referrals / Referred By with PAN, mobile, relationship and a profile link (a firm switch).
  const referralDetails = license.featureFlags?.[REFERRAL_DETAILS_FLAG] === true;
  const insuranceLeads = license.featureFlags?.[INSURANCE_LEADS_FLAG] === true;
  const canEditClient =
    can(session.roles, "investor.edit.all", session.permissions) || can(session.roles, "investor.edit.assigned", session.permissions);
  const showSegment = isFieldAllowed(license, "investor", "segment_tag") || isFieldAllowed(license, "investor", "segment");
  const showStatus = isFieldAllowed(license, "investor", "status");
  // The firm's field switches and the person's own "See clients' investment amounts".
  const { amounts, showAum, showSip, showInflow } = amountFields(license, session);
  const seesClaims = can(session.roles, "insurance.claims.view", session.permissions);
  const showKyc = isFieldAllowed(license, "investor", "kyc_status") || isFieldAllowed(license, "investor", "kyc");
  const showRisk = isFieldAllowed(license, "investor", "risk_profile") || isFieldAllowed(license, "investor", "risk");
  const showNominee = isFieldAllowed(license, "investor", "nominee_name") || isFieldAllowed(license, "investor", "nominee");
  const showBank = isFieldAllowed(license, "investor", "bank_account_number_masked") || isFieldAllowed(license, "investor", "bank");
  const showRm = isFieldAllowed(license, "investor", "rm_id") || isFieldAllowed(license, "investor", "rm");

  // The firm's NSE MF Invest connection: the KYC status can be fetched from the KRA (lib/kyc/).
  const nseKyc = showKyc
    ? await withTenant(session.tenantId, async (tx) => {
        const r = await tx.execute(sql`SELECT 1 FROM tenant_integrations
           WHERE tenant_id = ${session.tenantId}::uuid AND provider = 'nse_mf' AND user_id IS NULL AND is_active LIMIT 1`);
        return r.rows.length > 0;
      })
    : false;
  const canCheckKyc = can(session.roles, "investor.edit.all", session.permissions) || can(session.roles, "investor.edit.assigned", session.permissions);

  const data = await withTenant(session.tenantId, async (tx) => {
    // Data scope: a client outside the viewer's book (or no client capability
    // at all) reads as not found — never confirm it exists.
    const inv = await loadViewableInvestor(tx, session, id)
      .catch((e: any) => { if (e?.status === 403) return null; throw e; });
    if (!inv) return null;
    // Soft-deleted clients live in the Trash bin, not on the detail page.
    if ((inv as any).deletedAt) return null;
    // Score live and keep the stored score equal (lib/metrics/health.ts): the
    // Clients list and the preview drawer read the same number.
    const health = await getClientHealth(tx, session.tenantId, id);

    const [foliosRows, sipsRows, goalsRows, commsRows, tasksRows, srRows, consentsRows, rmRow, familyRow, lumpsumSum, valuation, reviewMeetingsRows, riskHistoryRows, recentTxRows, txCountRow, sipBouncesRow, activityRows] = await Promise.all([
      tx.select().from(folios).where(eq(folios.investorId, id)),
      tx.select().from(sips).where(eq(sips.investorId, id)),
      tx.select().from(goals).where(eq(goals.investorId, id)),
      tx
        .select()
        .from(communications)
        .where(eq(communications.investorId, id))
        .orderBy(desc(communications.createdAt))
        .limit(50),
      // A task reaches a client through two links (CLAUDE.md): the task form's
      // related_investor_id, or subject_type/subject_id from rejections and
      // onboarding. Read both, newest first.
      tx
        .select()
        .from(tasks)
        .where(and(
          or(eq(tasks.relatedInvestorId, id), and(eq(tasks.subjectId, id), eq(tasks.subjectType, "investor"))),
          isNull(tasks.deletedAt),
        ))
        .orderBy(desc(tasks.createdAt))
        .limit(50),
      tx.select().from(serviceRequests).where(eq(serviceRequests.investorId, id)).orderBy(desc(serviceRequests.createdAt)).limit(50),
      tx.select().from(consents).where(eq(consents.investorId, id)),
      inv.rmId
        ? tx.select({ id: users.id, name: users.name, email: users.email }).from(users).where(eq(users.id, inv.rmId)).limit(1).then((r) => r[0] ?? null)
        : Promise.resolve(null),
      inv.familyId
        ? tx.select().from(families).where(eq(families.id, inv.familyId)).limit(1).then((r) => r[0] ?? null)
        : Promise.resolve(null),
      tx.execute(sql`
        SELECT COALESCE(SUM(amount::numeric), 0)::numeric AS total
        FROM transactions
        WHERE investor_id = ${id} AND type = 'lumpsum' AND status IN ('processed', 'successful')
      `).then((r) => Number((r.rows[0] as any)?.total ?? 0)),
      // Live portfolio valuation (units × latest AMFI NAV + XIRR).
      valueInvestor(tx, id),
      // Meetings about this client, and meetings they attended.
      tx.select().from(reviewMeetings).where(or(eq(reviewMeetings.investorId, id), attendeeIs("client", id, sql`${reviewMeetings.attendees}`), familyMeetingOfSql(id, "review_meetings"))).orderBy(desc(reviewMeetings.meetingDate)).limit(50),
      tx
        .select()
        .from(riskProfileResponses)
        .where(eq(riskProfileResponses.investorId, id))
        .orderBy(desc(riskProfileResponses.signedAt)),
      // Recent transaction ledger — most-recent first (order_date, then booked).
      tx
        .select()
        .from(transactions)
        .where(eq(transactions.investorId, id))
        .orderBy(sql`${transactions.orderDate} desc nulls last`, desc(transactions.createdAt))
        .limit(30),
      // Total transaction count (for the "latest N of M" label).
      tx
        .execute(sql`SELECT count(*)::int AS c FROM transactions WHERE investor_id = ${id}`)
        .then((r) => Number((r.rows[0] as any)?.c ?? 0)),
      // SIP bounces in the last 6 months (rejected/failed SIP installments).
      tx
        .execute(sql`
          SELECT count(*)::int AS c FROM transactions
          WHERE investor_id = ${id} AND type = 'sip'
            AND status IN ('rejected','failed')
            AND created_at >= now() - interval '180 days'
        `)
        .then((r) => Number((r.rows[0] as any)?.c ?? 0)),
      // The interaction log — calls, visits and notes logged for this client
      // (from "Log call / visit", check-ins and the mobile call sync).
      tx
        .select({
          id: activities.id,
          kind: activities.kind,
          direction: activities.direction,
          status: activities.status,
          subject: activities.subject,
          notes: activities.notes,
          occurredAt: activities.occurredAt,
          durationSec: activities.durationSec,
          locationLabel: activities.locationLabel,
          nextFollowupAt: activities.nextFollowupAt,
          ownerName: users.name,
        })
        .from(activities)
        .leftJoin(users, eq(users.id, activities.ownerUserId))
        .where(and(eq(activities.subjectType, "investor"), eq(activities.subjectId, id)))
        .orderBy(desc(activities.occurredAt))
        .limit(100),
    ]);

    // SIP health — combine recent bounces with the worst consecutive-failure
    // streak across the client's live SIPs (consecutiveFailures is text "0".."n").
    const activeSips = sipsRows.filter((s) => s.status === "active").length;
    const maxConsecutiveFailures = sipsRows.reduce(
      (m, s) => Math.max(m, parseInt((s.consecutiveFailures as any) ?? "0", 10) || 0),
      0
    );
    const monthlyCommitted = sipsRows
      .filter((s) => s.status === "active")
      .reduce((sum, s) => sum + Number(s.amount ?? 0), 0);
    const sipHealth: SipHealth = {
      activeSips,
      bounces6mo: sipBouncesRow,
      maxConsecutiveFailures,
      monthlyCommitted,
    };

    // The actual leads this client referred — not just a count. The Referrals
    // card used to render ONLY the hand-typed `investors.referrals` jsonb, so a
    // client who had genuinely referred people still read "No referrals recorded
    // for this client yet". Worse, a referral that CONVERTED disappeared from the
    // referrer's page entirely, which is exactly the one you most want to see.
    // LEFT JOIN the converted client so a converted referral keeps showing, now
    // pointing at the client record it became.
    const referredLeadRows = (await tx.execute(sql`
      SELECT l.id, l.name, l.stage, l.created_at, l.converted_at,
             l.converted_investor_id,
             ci.name AS converted_name,
             ci.aum::numeric AS converted_aum
        FROM leads l
        LEFT JOIN investors ci ON ci.id = l.converted_investor_id AND ci.deleted_at IS NULL
       WHERE l.referred_by_investor_id = ${id}
       ORDER BY l.created_at DESC
       LIMIT 50
    `)).rows as Array<{
      id: string; name: string | null; stage: string | null;
      created_at: string | null; converted_at: string | null;
      converted_investor_id: string | null;
      converted_name: string | null; converted_aum: string | null;
    }>;

    const referrer = await loadReferrer(tx, session.tenantId, inv.referredByInvestorId);
    const directReferrals = await loadDirectReferrals(tx, session.tenantId, id);
    // The people the Referrals and Referred By cards name: their PAN (masked) and mobile, read from
    // their own record, only for those the viewer may open and the fields the licence shows.
    const manual = ((inv.referrals ?? []) as Array<{ kind?: string; refId?: string }>).filter((r) => r.refId);
    const people = referralDetails
      ? await loadPeopleDetails(tx, session, {
          clients: [...manual.filter((r) => r.kind === "client").map((r) => r.refId!), ...(referrer && !referrer.removed ? [referrer.id] : [])],
          leads: manual.filter((r) => r.kind === "lead").map((r) => r.refId!),
        }, { pan: showPan, phone: showPhone })
      : {};

    // PII access log (DPDP)
    await tx.insert(auditLog).values({
      tenantId: session.tenantId,
      actorUserId: session.userId,
      actorType: "user",
      action: "investor.view",
      entityType: "investor",
      entityId: id,
      piiAccessed: { pan: true, dob: !!inv.dob, address: !!inv.address } as any,
      reason: "Investor 360 view",
    } as any);

    // Business Entries booked for this client (the card beside SIPs).
    const businessEntriesRows = await loadClientBusinessEntries(tx, session, id);
    const businessProductLabels = businessEntriesRows.length ? await loadProductLabels(tx) : {};

    return {
      investor: inv,
      folios: foliosRows,
      sips: sipsRows,
      businessEntries: businessEntriesRows,
      businessProductLabels,
      goals: goalsRows,
      communications: commsRows,
      tasks: tasksRows,
      serviceRequests: srRows,
      health,
      consents: consentsRows,
      rm: rmRow,
      family: familyRow,
      totalLumpsum: lumpsumSum,
      valuation,
      // Churn risk reuses the valuation's XIRR for the performance signal.
      churn: await churnForInvestor(tx, id, valuation.xirr),
      reviewMeetings: reviewMeetingsRows,
      riskHistory: riskHistoryRows,
      referrer,
      people,
      referredLeads: [...referredLeadRows.map((r): ReferredLead => ({
        id: String(r.id),
        name: r.name ?? "Unnamed lead",
        stage: r.stage ?? null,
        createdAt: r.created_at ? String(r.created_at) : null,
        convertedAt: r.converted_at ? String(r.converted_at) : null,
        convertedInvestorId: r.converted_investor_id ? String(r.converted_investor_id) : null,
        convertedName: r.converted_name ?? null,
        convertedAum: r.converted_aum != null ? Number(r.converted_aum) : null,
      })), ...directReferrals
        // A client already on the hand-kept list (picked from Clients) is shown there, not twice.
        .filter((d) => !(inv.referrals ?? []).some((m) => m.kind === "client" && m.refId === d.id))
        .map((d): ReferredLead => ({
        id: d.id, name: d.name, stage: null, createdAt: null, convertedAt: null,
        convertedInvestorId: d.id, convertedName: d.name, convertedAum: d.aum, direct: true,
      }))],
      recentTransactions: recentTxRows,
      txCount: txCountRow,
      sipHealth,
      activityRows,
      insuranceCrossSell: insuranceLeads ? await loadInsuranceCrossSell(tx, session, inv) : null,
    };
  }, { userId: session.userId, branchId: session.branchId, roles: session.roles });

  if (!data) notFound();
  // Merged into another record, or others merged into this one — with Unmerge (the "Merge and unmerge
  // clients" permission, the same rule as POST /api/investors/unmerge).
  const mergeLinks = await withTenant(session.tenantId, (tx) => loadMergeLinks(tx, session.tenantId, id));
  const canUnmerge = canMergeClients(session);

  const inv = data.investor;
  const insuranceCrossSell = data.insuranceCrossSell;
  const canAddLead = can(session.roles, "lead.edit.all", session.permissions) || can(session.roles, "lead.edit.assigned", session.permissions);
  // The client type decides which details this page shows (lib/investors/client-types.ts):
  // a company has no gender, a minor no employer, only an individual nominates.
  const typeKind = clientTypeDef(inv.investorCategory).kind;
  const personal = hasPersonalDetails(inv.investorCategory);
  const adult = hasAdultDetails(inv.investorCategory);
  const nominates = canNominate(inv.investorCategory);
  // Related List counts: one load, shared by the side list and the cards.
  const relatedItemsPromise = loadRelatedListItems({
        tenantId: session.tenantId,
        investorId: inv.id,
        nominees: showNominee ? Math.max((Array.isArray(inv.nominees) ? inv.nominees.length : 0), inv.nomineeName ? 1 : 0) : 0,
        nominates: showNominee && nominates,
        referrals: (Array.isArray(inv.referrals) ? inv.referrals.length : 0) + data.referredLeads.length,
        showRisk,
        showSip,
        amounts,
        seesClaims,
        notesInline: true,
        quotes: await seesQuotes(session),
        canQuote: await mayRaiseRfq(session),
      });
  // A failed count load shows no list; it never breaks the page.
  relatedItemsPromise.catch(() => {});
  const typeDetails = ((inv as any).typeDetails ?? {}) as ClientTypeDetails;
  // Derived client-360 insights (all from already-loaded data).
  const completeness = clientCompleteness(inv as any);
  // Holdings stored without a category take it from the AMFI master, so this
  // equity share matches the suitability email and the proposal builder.
  const exposure = assetClassExposure(
    (await withTenant(session.tenantId, (tx) => loadExposureBook(tx, session.tenantId, id, data.valuation))) as any
  );
  const suitability = assessSuitability((inv as any).riskProfile ?? null, exposure.equityPct, exposure.classifiedPct);
  // The firm's names for the client categories (Master settings), for the picker and the label.
  const clientCategories = await withTenant(session.tenantId, async (tx) => ({
    ...(await loadClientCategories(tx, (inv as any).clientCategory)),
    // Graded automatically from family AUM / SIP: shown, not edited.
    auto: await categoryIsAuto(tx, session.tenantId),
  }));
  // Custom fields the firm ticked "Show in Header" (Settings → Custom fields), drawn beside the PAN.
  const headerFields = await withTenant(session.tenantId, (tx) => loadClientHeaderFields(tx, session.tenantId, inv.customFields ?? null));
  // Group Code (firm switch): the Family (lookup) field and the family's head, at the top of Identity.
  const groupCode = license.featureFlags?.[GROUP_CODE_FAMILY_FLAG] === true
    ? await withTenant(session.tenantId, (tx) => loadGroupCodeDetails(tx, session.tenantId, inv.familyId ?? null, inv.customFields ?? null))
    : null;
  const isRiskProfileMissing = !inv.riskProfile;
  const isRiskProfileExpired = riskProfileLapsed(inv);

  // Profile fields still blank, beyond the compliance items the checklist
  // already tracks as pills (KYC, risk profile, nominee, bank).
  const PILL_KEYS = new Set(["kyc", "risk_profile", "nominee", "bank"]);
  const missingFields = completeness.missing.filter((m) => !PILL_KEYS.has(m.key)).map((m) => m.label);

  // Open work, on the same definitions the summary strip counts with
  // (lib/metrics): a task is open until completed or cancelled, a service
  // request until resolved or closed.
  const openTasks = data.tasks.filter((t: any) => !(TASK_DEAD as readonly string[]).includes(String(t.status)));
  const openRequests = data.serviceRequests.filter((s: any) => !(SR_CLOSED as readonly string[]).includes(String(s.status)));

  // Everything that happened with this client, newest first.
  const timeline = mergeTimeline(
    fromActivities(data.activityRows),
    fromTasks(data.tasks, { href: (t) => `/dashboard/tasks?focus=${t.id}` }),
    fromCommunications(data.communications),
    fromServiceRequests(data.serviceRequests),
    fromMeetings(data.reviewMeetings),
  );

  // Portfolio sections need holdings or a transaction history to say
  // anything. A booked AUM alone (a CSV import) is shown in the summary strip;
  // it does not make five empty ₹0 cards worth drawing.
  const holdingsCount = data.valuation?.holdings?.length ?? 0;
  const hasPortfolio = holdingsCount > 0 || data.txCount > 0 || data.folios.length > 0;
  const v = data.valuation;
  // When some holding's cost is unknown the book-wide Invested / Gain / XIRR are blank. The cards then show
  // the same partial totals as the holdings table's Total row: the schemes with a cost on record, marked "≈".
  const openHoldings = (v?.holdings ?? []).filter((h) => h.netUnits > 0.0005 || (h.currentValue ?? 0) > 0);
  const part = computeHoldingsTotals(openHoldings);
  const partNote = `Covers ${part.costRows} of ${part.rows} schemes whose cost is on record`;

  // A tap on Call / Email / WhatsApp asks "how did it go?" (ActivityLauncher).
  const logAttrs = contactLogAttrs({ type: "investor", id: inv.id, name: inv.name });
  const place = showAddress
    ? profilePlace(inv.address, license.featureFlags?.[CLIENT_FULL_ADDRESS_FLAG] === true)
    : "";

  // Needs attention — one list of what is wrong or missing, blockers first
  // (lib/investors/needs-attention). It replaces the setup checklist and the
  // health card; the score stays as a chip on it.
  const istDay = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);
  const today = istDay(new Date());
  const lateTasks = openTasks.filter((t: any) => t.dueAt && new Date(t.dueAt).getTime() < Date.now()).length;
  const reviewPast = !!inv.nextReviewAt && istDay(new Date(inv.nextReviewAt)) < today;
  // A family member's own review may not be counted (the firm reviews the family through its head).
  const reviewCounted = reviewPast && inv.familyId
    ? (await withTenant(session.tenantId, (tx) => tx.execute(sql`
        SELECT ${reviewCountedSql("investors")} AS counted FROM investors
         WHERE id = ${inv.id}::uuid AND tenant_id = ${session.tenantId}::uuid`))).rows[0]?.counted === true
    : reviewPast;
  const reviewOverdueSince = reviewCounted ? new Date(inv.nextReviewAt!).toISOString() : null;
  const attention = needsAttention({
    investorId: inv.id,
    risk: showRisk ? (isRiskProfileMissing ? "missing" : isRiskProfileExpired ? "expired" : "ok") : null,
    kyc: showKyc ? isKycDone(inv.kycStatus) : null,
    nominee: showNominee && nominates
      ? !!inv.nomineeName || ((inv.nominees as any[] | null)?.length ?? 0) > 0 || !!typeDetails.nominationOptOut
      : null,
    bank: showBank ? !!(inv.bankAccountNumberMasked || inv.bankName) : null,
    emailVerified: inv.email ? !!inv.emailVerifiedAt : null,
    phoneVerified: inv.phone ? !!inv.phoneVerifiedAt : null,
    missingFields,
    lateTasks,
    reviewOverdueSince,
    sipWithoutValue: showAum && showSip && Number(inv.activeSipAmount ?? 0) > 0 && !(Number(inv.aum ?? 0) > 0),
    healthFactors: (data.health?.factors ?? []).map(plainFactor),
    formatDate: (iso) => formatDate(iso),
  });

  // The risk profile's state beside its category in the details card.
  const riskChip = !showRisk ? null
    : isRiskProfileMissing ? { text: "Not done", tone: "danger" as const }
    : isRiskProfileExpired ? { text: "Due", tone: "warning" as const }
    : (inv as any).riskProfileProvisional ? { text: "Provisional", tone: "warning" as const }
    : null;
  const categoryLabel = inv.clientCategory ? categoryText(inv.clientCategory, clientCategories.labels) : null;
  const notSet = <span className="text-muted-foreground">Not set</span>;

  return (
    <div className="max-w-7xl space-y-4">
      {/* Design B (2026-12-16, every firm). Who on the left — the profile, the
          relationship's details and the related lists; the record on the right
          — the headline figures, the journey and the tabs. Two columns from xl
          (1280px): at 1024px the sidebar leaves ~770px, too narrow for both. */}
      {/* Below xl the two columns melt into one (display: contents) so a phone
          reads profile → the four figures → details → the rest. */}
      <style>{`.client-b{display:flex;flex-direction:column;gap:1rem}.client-b-side,.client-b-main{display:contents}.cb-profile{order:1}.cb-tiles{order:2}.cb-details{order:3}.cb-related{order:4}.client-b-main>*{order:5}.client-b-main>.cb-tiles{order:2}@media (min-width:1280px){.client-b{display:grid;grid-template-columns:20rem minmax(0,1fr);gap:1.25rem;align-items:start}.client-b-side{display:flex;flex-direction:column;gap:1rem;align-self:stretch}.cb-related{flex:1}.client-b-main{display:block;min-width:0}.client-b-main>*+*{margin-top:1rem}}`}</style>

      <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-xs print:hidden">
        <Link href="/dashboard" className="inline-flex items-center gap-1.5 text-muted-foreground hover:text-foreground">
          <Home className="size-3.5" aria-hidden /> Dashboard
        </Link>
        <ChevronRight aria-hidden className="size-3 shrink-0 text-muted-foreground/60" />
        <Link href="/dashboard/investors" className="text-muted-foreground hover:text-foreground">Clients</Link>
        <ChevronRight aria-hidden className="size-3 shrink-0 text-muted-foreground/60" />
        <span aria-current="page" className="truncate font-semibold text-foreground">{inv.name}</span>
        <span className="ml-auto"><RecordPager module="investor" id={inv.id} /></span>
      </nav>

      {/* The everyday actions, kept in view once the profile scrolls away. */}
      <StickyClientBar name={inv.name}>
        <Link href={`/dashboard/calls/new?investorId=${inv.id}`} className={buttonClass("primary", "sm")}>
          <Plus className="size-4" aria-hidden /> Log call / visit
        </Link>
        <SendTemplateButtons iconOnly type="investor" id={inv.id} name={inv.name} email={inv.email} phone={inv.whatsappPhone || inv.phone} />
      </StickyClientBar>

      <ClientMergeNotice into={mergeLinks.into} from={mergeLinks.from} canUnmerge={canUnmerge} />

      {inv.dateOfDemise && (
        <div role="status" className="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm">
          <span className="font-semibold text-destructive">Deceased — {formatDate(inv.dateOfDemise)}.</span>{" "}
          <span className="text-muted-foreground">
            The client is Inactive; their SIPs were stopped and pending orders cancelled when the date was recorded.
            Processed transactions stay as the registrar's history.
          </span>
        </div>
      )}

      <div className="client-b">
      <aside className="client-b-side">
        {/* Who: photo, name, status, how to reach them, and the one action. */}
        <Card className="cb-profile px-5 py-5">
          <div className="flex flex-col items-center text-center">
            <InvestorAvatarEditor investorId={inv.id} name={inv.name} hasAvatar={!!inv.avatarUrl} size={72} />
            <h1 className="mt-3 text-lg font-semibold leading-tight">{inv.name}</h1>
            {showStatus && inv.status && (
              <Badge tone={statusTone(inv.status)} className="mt-1.5 text-xs font-medium">{inv.status}</Badge>
            )}
            <div className="mt-4 flex items-center justify-center gap-2">
              {showPhone && inv.phone && (
                <a {...logAttrs} href={`tel:${inv.phone}`} className={ROUND_BUTTON} aria-label="Call" title="Call">
                  <Phone className="size-4" aria-hidden />
                </a>
              )}
              {showPhone && (inv.whatsappPhone || inv.phone) && (
                <WhatsAppChatLink target={{ type: "investor", id: inv.id, name: inv.name, phone: inv.whatsappPhone || inv.phone }} className={ROUND_BUTTON} title="WhatsApp chat">
                  <MessagesSquare className="size-4" aria-hidden />
                </WhatsAppChatLink>
              )}
              <SendTemplateButtons iconOnly type="investor" id={inv.id} name={inv.name} email={inv.email} phone={inv.whatsappPhone || inv.phone} />
              <RecordMenu iconOnly align="center" label="More actions">
                <Link href={`/dashboard/review-meetings/new?investorId=${inv.id}`} className={MENU_ITEM}>
                  <CalendarPlus className={MENU_ICON} /> Schedule review meeting
                </Link>
                <Link href={`/dashboard/tasks/new?investorId=${inv.id}&from=client`} className={MENU_ITEM}>
                  <ListPlus className={MENU_ICON} /> Add task
                </Link>
                <CheckInButton subject={{ type: "investor", id: inv.id, name: inv.name, phone: inv.phone }} triggerClassName={MENU_ITEM} />
                <RecordBusinessImpact investorId={inv.id} triggerClassName={MENU_ITEM} />
                {license.featureFlags?.[CLIENT_REPORT_FLAG] === true && (
                  <ClientReportButton investorId={inv.id} clientName={inv.name} triggerClassName={MENU_ITEM} />
                )}
                <RecordMenuSeparator />
                <AiClientBrief investorId={inv.id} name={inv.name} phone={inv.phone} triggerClassName={MENU_ITEM} />
                <PortalAccessButton investorId={inv.id} triggerClassName={MENU_ITEM} />
                <ClientLoginButton investorId={inv.id} canEdit={canEditClient} triggerClassName={MENU_ITEM} />
                <ChangeLogButton entityType="investor" entityId={inv.id} triggerClassName={MENU_ITEM} />
                <ClientMasterDownload investorId={inv.id} name={inv.name} triggerClassName={MENU_ITEM} />
                <RelatedListsManager moduleKey="investors-detail" sections={INVESTOR_DETAIL_SECTIONS.filter((x) => insuranceLeads || x.key !== "insurance_cross_sell")} triggerClassName={MENU_ITEM} />
                <RecordMenuSeparator />
                {canEditClient && <ClientActiveToggle menuItem investorId={inv.id} name={inv.name} status={inv.status ?? null} />}
                {canEditClient && <ClientExitButton investorId={inv.id} name={inv.name} status={inv.status ?? null} />}
                <RowActions
                  menuItem
                  deleteUrl={`/api/investors/${inv.id}`}
                  itemLabel="client"
                  itemName={inv.name}
                  verb="Delete"
                  redirectTo="/dashboard/investors"
                  confirmNote="A deleted client is erased for good after 30 days in the Trash. If they may come back, use Mark as exited instead — nothing is lost."
                />
              </RecordMenu>
            </div>
          </div>
          {/* A grid cell stretches its button to the card's width. */}
          <div className="mt-4 grid gap-2">
            <Link href={`/dashboard/calls/new?investorId=${inv.id}`} className={buttonClass("primary", "md", "w-full")}>
              <Plus className="size-4" aria-hidden /> Log call / visit
            </Link>
            <ClientTimelineButton id={inv.id} />
          </div>
          {((showPhone && inv.phone) || (showEmail && inv.email) || place) && (
            <ul className="mt-4 space-y-2 border-t border-border pt-4 text-sm">
              {showPhone && inv.phone && (
                <li>
                  <a {...logAttrs} href={`tel:${inv.phone}`} className="flex items-center gap-2 text-muted-foreground hover:text-foreground">
                    <Phone className="size-4 shrink-0" aria-hidden /> {formatPhone(inv.phone)}
                    {phoneProblem(inv.phone) && (
                      <span title={phoneProblem(inv.phone) ?? undefined} className="text-warning-foreground">
                        <AlertTriangle className="size-3.5" />
                      </span>
                    )}
                  </a>
                </li>
              )}
              {showEmail && inv.email && (
                <li>
                  <a {...logAttrs} href={`mailto:${inv.email}`} className="flex min-w-0 items-center gap-2 text-muted-foreground hover:text-foreground">
                    <Mail className="size-4 shrink-0" aria-hidden /> <span className="truncate">{inv.email}</span>
                  </a>
                </li>
              )}
              {place && (
                <li className="flex items-start gap-2 text-muted-foreground">
                  <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden /> <span className="min-w-0 break-words">{place}</span>
                </li>
              )}
            </ul>
          )}
          <div className="mt-4 border-t border-border pt-4 empty:hidden">
            <TagsEditor subject="investor" id={inv.id} tags={readTags(inv.tags)} canEdit={mayTagRecord(session, "investor", { personId: inv.rmId, branchId: inv.branchId })} />
          </div>
        </Card>

        {/* The relationship: who looks after them and how they are classed.
            RM and Category change in place for anyone who may edit the client. */}
        <Card className="cb-details px-5 py-2">
          <dl className="divide-y divide-border text-sm">
            {showRm && (
              <DetailRow label="Relationship manager">
                {canEditClient ? (
                  <SummaryInlineEdit investorId={inv.id} field="rm" value={inv.rmId ?? null} label="Relationship manager">
                    {data.rm?.name ?? <span className="text-muted-foreground">Not assigned</span>}
                  </SummaryInlineEdit>
                ) : data.rm?.name ?? <span className="text-muted-foreground">Not assigned</span>}
              </DetailRow>
            )}
            <DetailRow label="Family">
              {data.family ? (
                <Link href={`/dashboard/families/${data.family.id}`} className="hover:text-primary hover:underline">
                  {data.family.familyName || data.family.headName || "Family"}
                </Link>
              ) : canEditClient ? (
                <MapClientActions investorId={inv.id} investorName={inv.name} />
              ) : <span className="text-muted-foreground">Not mapped</span>}
            </DetailRow>
            {isFieldAllowed(license, "investor", "client_category") && (
              <DetailRow label="Category">
                {canEditClient && !clientCategories.auto ? (
                  <SummaryInlineEdit investorId={inv.id} field="category" value={inv.clientCategory ?? null} options={clientCategories.options} label="Category">
                    {categoryLabel ? <Badge raw>{categoryLabel}</Badge> : notSet}
                  </SummaryInlineEdit>
                ) : categoryLabel ? <Badge raw>{categoryLabel}</Badge> : notSet}
              </DetailRow>
            )}
            {showRisk && (
              <DetailRow label="Risk profile">
                <a href="#rel-risk" className="inline-flex flex-wrap items-center justify-end gap-1.5 hover:text-primary">
                  {inv.riskProfile ? <span className="capitalize">{String(inv.riskProfile).replace(/_/g, " ")}</span> : null}
                  {riskChip && <Badge raw tone={riskChip.tone}>{riskChip.text}</Badge>}
                </a>
              </DetailRow>
            )}
            <DetailRow label="Client since">
              {inv.onboardedAt ? formatDate(inv.onboardedAt) : canEditClient ? (
                <Link href={`/dashboard/investors/${inv.id}/edit`} className="font-medium text-primary hover:underline">Add date</Link>
              ) : notSet}
            </DetailRow>
            {showPan && inv.pan && (
              <DetailRow label="PAN"><PanReveal pan={inv.pan} /></DetailRow>
            )}
            {showSegment && inv.segmentTag && (
              <DetailRow label="Segment"><Badge raw>{inv.segmentTag}</Badge></DetailRow>
            )}
            {headerFields.map((f) => (
              <DetailRow key={f.label} label={f.label}>{f.value}</DetailRow>
            ))}
          </dl>
          <div className="pb-2 empty:hidden">
            <BestTimeBadge session={{ tenantId: session.tenantId, userId: session.userId, branchId: session.branchId, roles: session.roles }} investorId={inv.id} />
          </div>
        </Card>

        {/* The Related List: every kind of record about the client, with counts. */}
        <div className="cb-related">
          <Suspense fallback={<div className="card-surface h-64 animate-pulse" aria-hidden />}>
            <RelatedListLoader items={relatedItemsPromise} userId={session.userId} />
          </Suspense>
        </div>
      </aside>

      <div className="client-b-main">
      {/* The four headline figures, streamed in on their own. */}
      <div className="cb-tiles space-y-3">
        <Suspense fallback={<div className="card-surface h-20 animate-pulse" aria-hidden />}>
          <ClientHeadlineTiles session={session} investorId={inv.id} show={{ aum: showAum, sip: showSip }} />
        </Suspense>
        {insuranceLeads && (
          <Suspense fallback={null}>
            <ClientInsuranceTiles session={session} investorId={inv.id} />
          </Suspense>
        )}
      </div>

      {/* The client journey (blueprint): where this client is, on every tab. */}
      {showBlueprint && <InvestorBlueprintStageBar investorId={inv.id} investorName={inv.name} quiet />}

      <InvestorDetailTabs
        moduleKey="investors-detail"
        label="Client sections"
        tabs={investorDetailTabs({ holdings: holdingsCount }, amounts)}
      />

      <RelatedListsContainer>

      {/* ───────────────────────────── Overview ───────────────────────────── */}

      <RelatedListSection moduleKey="investors-detail" sectionKey="attention">
        <ClientNeedsAttention
          items={attention}
          health={data.health ? { score: data.health.score, band: data.health.band } : null}
          setup={
            <OnboardingWizardButton
              investorId={inv.id}
              label="Complete setup"
              className={buttonClass("secondary", "sm")}
              investor={{
                email: inv.email, phone: inv.phone, whatsappPhone: inv.whatsappPhone,
                kycStatus: inv.kycStatus, panAadhaarLinkStatus: inv.panAadhaarLinkStatus, nameAsPerPan: inv.nameAsPerPan,
                riskProfile: inv.riskProfile, nomineeName: inv.nomineeName, nomineeRelation: inv.nomineeRelation,
                bankName: inv.bankName, bankAccountNumberMasked: inv.bankAccountNumberMasked, bankIfsc: inv.bankIfsc,
              }}
            />
          }
          verify={
            <VerifyContact
              investorId={inv.id}
              hasEmail={!!inv.email}
              hasPhone={!!inv.phone}
              emailVerified={!!inv.emailVerifiedAt}
              phoneVerified={!!inv.phoneVerifiedAt}
            />
          }
          log={
            <Link href={`/dashboard/calls/new?investorId=${inv.id}`} className={buttonClass("secondary", "sm")}>
              <Plus className="size-4" aria-hidden /> Log call
            </Link>
          }
        />
      </RelatedListSection>

      {/* Another product this existing client wants — each with its own journey. */}
      <RelatedListSection moduleKey="investors-detail" sectionKey="opportunities">
        <OpportunitiesPanel investorId={inv.id} investorName={inv.name} quiet />
      </RelatedListSection>

      {insuranceCrossSell && (
        <RelatedListSection moduleKey="investors-detail" sectionKey="insurance_cross_sell">
          <InsuranceCrossSell client={{ id: inv.id, name: inv.name }} data={insuranceCrossSell} canAdd={canAddLead} />
        </RelatedListSection>
      )}

      {/* Every note on the client — added here, or on a logged call or visit —
          with the record's internal note under them. */}
      <RelatedListSection moduleKey="investors-detail" sectionKey="notes">
        <RecordNotes subject={{ type: "investor", id: inv.id }} internalNote={inv.notes} />
      </RelatedListSection>

      {/* The latest few things that happened; the whole timeline is on Activity. */}
      <RelatedListSection moduleKey="investors-detail" sectionKey="recent">
        <div className="space-y-2">
          <RecordTimeline
            title="Recent activity"
            items={timeline.slice(0, 5)}
            emptyMessage="Nothing logged yet. Log a call or visit, add a task or send a message and it shows up here."
          />
          {timeline.length > 5 && (
            <a href="#rel-activity" className="inline-block px-1 text-xs font-medium text-primary hover:underline">
              View all {timeline.length} on Activity
            </a>
          )}
        </div>
      </RelatedListSection>

      {/* Review schedule — how often, when last, when next (drives the review-due reminder). */}
      <RelatedListSection moduleKey="investors-detail" sectionKey="summary">
        <ReviewCadenceEditor
          investorId={inv.id}
          reviewFrequency={(inv.reviewFrequency as any) ?? null}
          reviewFrequencyDays={(inv as any).reviewFrequencyDays ?? null}
          lastReviewAt={inv.lastReviewAt ? new Date(inv.lastReviewAt).toISOString() : null}
          nextReviewAt={inv.nextReviewAt ? new Date(inv.nextReviewAt).toISOString() : null}
          familyFrequency={data.family?.reviewFrequency ?? null}
          ownFrequency={!!inv.familyId && inv.ownReviewFamilyId === inv.familyId}
          quiet
        />
      </RelatedListSection>

      {amounts && (<>
      {/* ──────────────────────────── Portfolio ───────────────────────────── */}

      {/* No holdings or history loaded — say so once, with the way to load them,
          instead of five empty cards. */}
      {!hasPortfolio && (
        <RelatedListSection moduleKey="investors-detail" sectionKey="valuation">
          <div className="card-surface flex flex-wrap items-center gap-3 p-5">
            <Wallet className="size-5 shrink-0 text-muted-foreground" aria-hidden />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium">No portfolio loaded yet</div>
              <div className="text-sm text-muted-foreground">
                {showAum && Number(inv.aum ?? 0) > 0 ? "AUM on record, but no folios." : "No folios or transactions."}
              </div>
            </div>
            <Link href="/dashboard/rta-imports" className={buttonClass("secondary", "sm")}>
              Import portfolio <ArrowRight className="size-3.5" />
            </Link>
          </div>
        </RelatedListSection>
      )}

      {hasPortfolio && (
        <>
          {/* Portfolio summary + every statement and report about it, together. */}
          {showAum && v && (
            <RelatedListSection moduleKey="investors-detail" sectionKey="valuation">
            <div className="space-y-4">
              {holdingsCount > 0 && (
                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                  <Stat
                    icon={Wallet}
                    label="Invested"
                    value={v.investedNet != null ? formatMoney(v.investedNet) : part.invested != null ? `≈ ${formatMoney(part.invested)}` : "—"}
                    sub={v.investedNet != null ? undefined : part.invested != null ? partNote : "Cost unknown for these holdings"}
                    tone="muted"
                  />
                  <Stat
                    icon={PieChart}
                    label="Current value"
                    value={formatMoney(v.currentValue)}
                    sub={v.asOf ? `As of ${formatDate(v.asOf)}` : undefined}
                    tone="muted"
                  />
                  <Stat
                    icon={TrendingUp}
                    label="Gain"
                    value={v.gain != null ? formatMoney(v.gain) : part.gain != null ? `≈ ${formatMoney(part.gain)}` : "—"}
                    sub={
                      v.absoluteReturn != null ? formatPercent(v.absoluteReturn * 100)
                      : part.gain != null ? `${part.absRet != null ? `≈ ${formatPercent(part.absRet)} · ` : ""}${partNote}`
                      : "Needs a cost and a price for at least one holding"
                    }
                    tone={(v.gain ?? part.gain) == null ? "muted" : (v.gain ?? part.gain)! > 0 ? "emerald" : (v.gain ?? part.gain)! < 0 ? "rose" : "muted"}
                  />
                  <Stat
                    icon={Percent}
                    label="XIRR"
                    value={v.xirr != null ? formatPercent(v.xirr * 100) : v.xirrPartial != null ? `≈ ${formatPercent(v.xirrPartial * 100)}` : "—"}
                    sub={v.xirr != null ? "Annualised" : v.xirrPartial != null ? "Annualised · schemes with a complete history" : "Needs the transaction history"}
                    tone="muted"
                  />
                </div>
              )}
              <StatementActions
                investorId={inv.id}
                statementCadence={(inv as any).statementCadence ?? "off"}
                extra={
                  <>
                    <Link href={`/dashboard/investors/${inv.id}/statement`} className="btn-secondary text-xs">
                      <Receipt className="size-3.5" /> Account statement
                    </Link>
                    <Link href={`/dashboard/investors/${inv.id}/review-report`} className="btn-secondary text-xs">
                      <FileText className="size-3.5" /> Quarterly review report
                    </Link>
                    <WealthStoryButton investorId={inv.id} clientName={inv.name} className="btn-secondary text-xs" />
                  </>
                }
              />
            </div>
            </RelatedListSection>
          )}

          {/* Per-scheme holdings — full tabular breakdown */}
          <RelatedListSection moduleKey="investors-detail" sectionKey="holdings">
            <div id="rel-folios" className="scroll-mt-36">
              <HoldingsTable
                holdings={v.holdings as any}
                asOf={v.asOf}
                unpricedSchemes={v.unpricedSchemes}
              />
            </div>
          </RelatedListSection>

          {/* Portfolio allocation — derives from already-loaded folios */}
          <RelatedListSection moduleKey="investors-detail" sectionKey="allocation">
            <div className="space-y-4">
              <PortfolioAllocation folios={data.folios as any} holdings={v.holdings} hideGaps />
              {showRisk && <SuitabilityCard suitability={suitability} />}
            </div>
          </RelatedListSection>
        </>
      )}

      {/* SIPs and goals — the money that is committed and what it is for.
          With nothing to list, the tab says so once. */}
      {!(data.sips.length > 0 || data.goals.length > 0 || data.businessEntries.length > 0) && (
        <RelatedListSection moduleKey="investors-detail" sectionKey="sips_goals">
          <div className="card-surface px-5 py-10 text-center text-sm text-muted-foreground">
            No SIPs, goals or business entries for this client yet.
          </div>
        </RelatedListSection>
      )}
      {(data.sips.length > 0 || data.goals.length > 0 || data.businessEntries.length > 0) && (
        <RelatedListSection moduleKey="investors-detail" sectionKey="sips_goals">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {data.sips.length > 0 && (
              <Section id="rel-sips" title="SIPs" count={data.sips.filter((s) => s.status === "active").length} countLabel="active">
                <ClientSipList
                  sips={data.sips.map((s) => ({
                    id: s.id,
                    schemeName: s.schemeName,
                    schemeCode: s.schemeCode,
                    frequency: s.frequency,
                    sipDate: s.sipDate,
                    amount: s.amount,
                    status: s.status,
                  }))}
                />
              </Section>
            )}

            {data.businessEntries.length > 0 && (
              <Section id="rel-business-entries" title="Business Entries" count={data.businessEntries.length}>
                <ClientBusinessEntries entries={data.businessEntries} productLabels={data.businessProductLabels} />
              </Section>
            )}

            {data.goals.length > 0 && (
              <Section id="rel-goals" title="Goals" count={data.goals.length}>
                <ul className="space-y-4">
                  {data.goals.map((g) => {
                    const pct = Number(g.progressPct ?? 0);

                    // Trajectory calculations
                    const targetDate = new Date(g.targetDate);
                    const now = new Date();
                    const diffYears = targetDate.getFullYear() - now.getFullYear();
                    const diffMonths = targetDate.getMonth() - now.getMonth();
                    const N = diffYears * 12 + diffMonths;

                    const currentVal = Number(g.currentValue ?? 0);
                    const sip = Number(g.monthlyContribution ?? 0);
                    const targetAmount = Number(g.targetAmount);

                    let projectedValue = currentVal;
                    let shortfall = 0;
                    let neededIncrease = 0;

                    if (N > 0) {
                      // Use the goal's OWN expected-return assumption (matches the
                      // goal detail page) instead of a hardcoded 10%, so the
                      // shortfall shown here reconciles with the goal calculator.
                      const annualReturn = Number((g as any).expectedReturn ?? 12) / 100;
                      const r = (annualReturn > 0 ? annualReturn : 0.12) / 12;
                      projectedValue = currentVal * Math.pow(1 + r, N) + sip * ((Math.pow(1 + r, N) - 1) / r);
                      if (projectedValue < targetAmount) {
                        shortfall = targetAmount - projectedValue;
                        neededIncrease = (shortfall * r) / (Math.pow(1 + r, N) - 1);
                      }
                    }

                    return (
                      <li key={g.id} className="border-b last:border-0 pb-3 last:pb-0">
                        <div className="flex items-center justify-between text-sm">
                          <div className="font-medium">{g.name}</div>
                          <div className="text-muted-foreground tabular-nums">
                            {formatINR(Number(g.currentValue ?? 0))} / {formatINR(Number(g.targetAmount))}
                          </div>
                        </div>
                        <div className="mt-1.5 h-1.5 bg-muted rounded-full overflow-hidden">
                          <div
                            className="h-full bg-success"
                            style={{ width: `${Math.min(100, pct)}%` }}
                          />
                        </div>
                        <div className="text-xs text-muted-foreground mt-1 flex justify-between">
                          <span>{pct.toFixed(0)}% · target {formatDate(g.targetDate)} · {g.category.replace(/_/g, " ")}</span>
                          {sip > 0 && <span className="tabular-nums">SIP {formatINR(sip)}/mo</span>}
                        </div>
                        {shortfall > 0 && (
                          <div className="mt-2 flex flex-wrap items-center gap-1.5">
                            <Badge raw tone="danger">Shortfall {formatINR(shortfall)}</Badge>
                            <Badge raw tone="warning">Suggested step-up +{formatINR(neededIncrease)}/mo</Badge>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </Section>
            )}
          </div>
        </RelatedListSection>
      )}

      {hasPortfolio && (
        <>
          {/* SIP-bounce health — early churn signal from rejected SIP installments */}
          <RelatedListSection moduleKey="investors-detail" sectionKey="sip_health">
            <SipHealthCard health={data.sipHealth} />
          </RelatedListSection>

          {/* Transaction ledger — recent purchases / redemptions / SIPs / switches */}
          <RelatedListSection moduleKey="investors-detail" sectionKey="transactions">
            <TransactionLedger transactions={data.recentTransactions as any} total={data.txCount} investorId={id} clientName={inv.name} />
          </RelatedListSection>

          {/* Churn-risk scorecard + AI retention play */}
          {showAum && data.churn && (
            <RelatedListSection moduleKey="investors-detail" sectionKey="churn">
            <ChurnRiskCard
              plain
              investorId={inv.id}
              result={data.churn}
              name={inv.name}
              serviceTier={inv.serviceTier}
              currentValueInr={v?.currentValue ?? Number(inv.aum ?? 0)}
            />
            </RelatedListSection>
          )}
        </>
      )}

      {/* Expected inflows and cross-sell — shown for every client (recording
          what they hold elsewhere is useful before they've invested a rupee). */}
      <RelatedListSection moduleKey="investors-detail" sectionKey="fixed_deposits">
        <ClientFdPanel investorId={inv.id} canEdit={canEditFds(session)} quiet />
      </RelatedListSection>

      {/* NSE MF Invest — the client's UCC, mandates and orders; renders nothing
          until the firm switches NSE orders on (or the client has NSE history). */}
      <RelatedListSection moduleKey="investors-detail" sectionKey="nse">
        <ClientNsePanel investorId={inv.id} />
      </RelatedListSection>

      <RelatedListSection moduleKey="investors-detail" sectionKey="expected_inflows">
        <ExpectedInflowsCard investorId={inv.id} />
      </RelatedListSection>

      <RelatedListSection moduleKey="investors-detail" sectionKey="cross_sell">
        <CrossSellCard investorId={inv.id} initial={(inv as any).crossSell ?? null} chips />
      </RelatedListSection>
      </>)}

      {/* ─────────────────────────── KYC & Profile ────────────────────────── */}

      {/* ----------------------------- Master record -----------------------------
        Every field the spec calls out under § 6 Module 4 Client Master, grouped
        logically so RM/back-office can scan it in one read. Figures that already
        sit in the summary strip (AUM, SIP, next review) and lists that have
        their own section on this tab (nominees, onboarding details) are not
        repeated here.
      */}
      <RelatedListSection moduleKey="investors-detail" sectionKey="master">
      <div id="rel-master" className="card-surface p-5 scroll-mt-36">
        <div className="flex items-center justify-between mb-3">
          <h2 className="section-title flex items-center gap-2">
            <User2 className="size-4 text-muted-foreground" /> Client details
          </h2>
          <div className="flex items-center gap-3">
            <EditClientDetailsLink investorId={inv.id} />
          </div>
        </div>

        <Group title="Identity">
          {groupCode?.fields.map((f) => (
            <GroupCodeField
              key={f.key}
              investorId={inv.id}
              fieldKey={f.key}
              label={f.label}
              value={String((inv.customFields as Record<string, unknown> | null)?.[f.key] ?? "")}
            />
          ))}
          {!!groupCode?.fields.length && <KV label="Family head" value={groupCode.headName ?? "—"} />}
          {showPan && <KV label="PAN" node={inv.pan ? <PanReveal pan={inv.pan} /> : null} />}
          {/* A GST number carries the PAN inside it, so it follows the same permission. */}
          {showPan && license.featureFlags?.[CLIENT_GSTIN_FLAG] === true && <KV label="GSTIN" value={typeDetails.gstin ?? "—"} mono />}
          <KV label={typeKind === "huf" ? "HUF name" : typeKind === "entity" ? "Entity name" : typeKind === "minor" ? "Minor's name" : "Name"} value={inv.name} edit={{ id: inv.id, field: "name", value: inv.name ?? "" }} />
          <KV label="Name as per PAN" value={inv.nameAsPerPan ?? "—"} edit={{ id: inv.id, field: "nameAsPerPan", value: inv.nameAsPerPan ?? "", nullable: true }} />
          {showDob && personal && <KV label="Date of birth" value={inv.dob ? formatDate(inv.dob) : "—"} edit={{ id: inv.id, field: "dob", type: "date", value: inv.dob ? String(inv.dob).slice(0, 10) : "", nullable: true }} />}
          {personal && <KV label="Gender" value={inv.gender === "M" ? "Male" : inv.gender === "F" ? "Female" : inv.gender === "O" ? "Other" : "—"} edit={{ id: inv.id, field: "gender", type: "select", options: GENDER_OPTS, value: inv.gender ?? "", nullable: true }} />}
          {adult && <KV label="Marital status" value={inv.maritalStatus ?? "—"} cap />}
          {personal && <KV label="Mother's name" value={inv.motherName ?? "—"} />}
          {personal && <KV label="Place of birth" value={inv.birthPlace ?? "—"} />}
          {personal && <KV label="Aadhaar (last 4)" value={inv.aadhaarLast4 ? `••••${inv.aadhaarLast4}` : "—"} mono edit={{ id: inv.id, field: "aadhaarLast4", value: inv.aadhaarLast4 ?? "", nullable: true, maxLength: 4, placeholder: "1234" }} />}
          {(typeKind === "huf" || typeKind === "entity") && (
            <KV label={typeKind === "huf" ? "Date formed" : clientTypeDef(inv.investorCategory).formedLabel ?? "Date formed"} value={typeDetails.entity?.formedOn ? formatDate(typeDetails.entity.formedOn) : "—"} />
          )}
          <KV label="Client since" value={inv.onboardedAt ? formatDate(inv.onboardedAt) : "—"} edit={{ id: inv.id, field: "onboardedAt", type: "date", value: inv.onboardedAt ? String(inv.onboardedAt).slice(0, 10) : "", nullable: true }} />
          <KV label="Date of death (demise)" value={inv.dateOfDemise ? formatDate(inv.dateOfDemise) : "—"} edit={{ id: inv.id, field: "dateOfDemise", type: "date", value: inv.dateOfDemise ? String(inv.dateOfDemise).slice(0, 10) : "", nullable: true }} />
          {adult && <KV label="Anniversary" value={inv.anniversaryDate ? formatDate(inv.anniversaryDate) : "—"} edit={{ id: inv.id, field: "anniversaryDate", type: "date", value: inv.anniversaryDate ? String(inv.anniversaryDate).slice(0, 10) : "", nullable: true }} />}
        </Group>

        <ClientTypeGroups kind={typeKind} type={inv.investorCategory} dob={inv.dob ? String(inv.dob).slice(0, 10) : null} details={typeDetails} guardianId={(inv as any).guardianInvestorId ?? null} showPan={showPan} />

        <Group title="Contact">
          {showPhone && <KV label="Mobile" value={inv.phone ?? "—"} edit={{ id: inv.id, field: "phone", type: "tel", value: inv.phone ?? "" }} />}
          <KV label="Mobile belongs to" value={inv.mobileRelation ?? "—"} cap />
          {showPhone && <KV label="Alternate mobile" value={inv.alternatePhone ?? "—"} edit={{ id: inv.id, field: "alternatePhone", type: "tel", value: inv.alternatePhone ?? "", nullable: true }} />}
          {showEmail && <KV label="Email" value={inv.email ?? "—"} edit={{ id: inv.id, field: "email", type: "email", value: inv.email ?? "" }} />}
          <KV label="Email belongs to" value={inv.emailRelation ?? "—"} cap />
          {showPhone && <KV label="WhatsApp" value={inv.whatsappPhone ?? "—"} edit={{ id: inv.id, field: "whatsappPhone", type: "tel", value: inv.whatsappPhone ?? "" }} />}
          {showPhone && (inv.whatsappPhone || inv.phone) && (
            <KV
              label="On WhatsApp"
              node={
                inv.whatsappStatus === "on" ? (
                  <Badge tone="success">Yes</Badge>
                ) : inv.whatsappStatus === "not_on" ? (
                  <Badge tone="danger">No — WhatsApp could not deliver</Badge>
                ) : (
                  <span className="text-muted-foreground">Not known yet</span>
                )
              }
            />
          )}
          {(inv.email || inv.phone) && (
            <KV
              label="Verified"
              node={
                <span className="inline-flex flex-wrap gap-1.5">
                  <VerifyContact
                    investorId={inv.id}
                    hasEmail={!!inv.email}
                    hasPhone={!!inv.phone}
                    emailVerified={!!inv.emailVerifiedAt}
                    phoneVerified={!!inv.phoneVerifiedAt}
                  />
                </span>
              }
            />
          )}
          {showAddress && (
            <KV
              label="Address"
              value={
                inv.address
                  ? [
                      (inv.address as any).line1,
                      (inv.address as any).city,
                      (inv.address as any).state,
                      (inv.address as any).pincode,
                    ]
                      .filter(Boolean)
                      .join(", ") || "—"
                  : "—"
              }
              colSpan={2}
            />
          )}
          {showCity && <KV label="City" value={(inv.address as any)?.city ?? "—"} edit={{ id: inv.id, field: "address", addressKey: "city", address: (inv.address as any) ?? {}, value: (inv.address as any)?.city ?? "" }} />}
          {showState && <KV label="State" value={(inv.address as any)?.state ?? "—"} edit={{ id: inv.id, field: "address", addressKey: "state", address: (inv.address as any) ?? {}, value: (inv.address as any)?.state ?? "" }} />}
          {showAddress && <KV label="Pincode" value={(inv.address as any)?.pincode ?? "—"} edit={{ id: inv.id, field: "address", addressKey: "pincode", address: (inv.address as any) ?? {}, value: (inv.address as any)?.pincode ?? "" }} />}
          {showAddress && <KV label="Country" value={(inv.address as any)?.country ?? "—"} edit={{ id: inv.id, field: "address", addressKey: "country", address: (inv.address as any) ?? {}, value: (inv.address as any)?.country ?? "" }} />}
        </Group>

        <Group title="Profile">
          {adult && <KV label="Occupation" value={inv.occupation ?? "—"} edit={{ id: inv.id, field: "occupation", value: inv.occupation ?? "", nullable: true }} />}
          {adult && <KV label="Employer" value={inv.employerName ?? "—"} edit={{ id: inv.id, field: "employerName", value: inv.employerName ?? "", nullable: true }} />}
          <KV label={personal ? "Income range" : "Gross annual income"} value={inv.incomeRange ?? "—"} edit={{ id: inv.id, field: "incomeRange", value: inv.incomeRange ?? "", nullable: true, placeholder: "e.g. 10–25L" }} />
          <KV label="Client type" value={inv.investorCategory ? clientTypeLabel(inv.investorCategory) : "—"} edit={{ id: inv.id, field: "investorCategory", type: "select", options: ENTITY_OPTS, value: inv.investorCategory ?? "" }} />
          {showSegment && <KV label="Segment" value={inv.segmentTag ?? "—"} edit={{ id: inv.id, field: "segmentTag", type: "select", options: SEGMENT_OPTS, value: inv.segmentTag ?? "" }} />}
          <KV label="Client category" value={categoryText(inv.clientCategory, clientCategories.labels)} edit={clientCategories.auto ? undefined : { id: inv.id, field: "clientCategory", type: "select", options: clientCategories.options, value: inv.clientCategory ?? "", nullable: true }} />
          <KV label="Mode of holding" value={singleHoldingOnly(inv.investorCategory) ? "Single" : inv.modeOfHolding ?? "—"} cap />
          <KV label="Household type" value={inv.householdType ?? "—"} />
          <KV label="Referral client" value={inv.referralClientName ?? "—"} />
          {showRm && <KV label="Assigned RM" value={data.rm?.name ?? "—"} sub={data.rm?.email} />}
          <KV label="Family group" value={data.family?.familyName ?? "—"} sub={inv.familyRole ?? undefined} />
        </Group>

        <Group title="Compliance status">
          {showKyc && <Status label="KYC status" value={inv.kycStatus} good={isKycDone(inv.kycStatus)} />}
          {showKyc && (nseKyc || inv.kycCheckedAt) && (
            <KV
              label="KRA check"
              node={
                <KycCheckButton
                  investorId={inv.id}
                  remark={inv.kycStatusRemark ?? null}
                  checkedAt={inv.kycCheckedAt ? new Date(inv.kycCheckedAt).toISOString() : null}
                  canCheck={nseKyc && canCheckKyc && !!inv.pan}
                />
              }
            />
          )}
          <KV label="Residential status" value={inv.residencyStatus ?? "—"} cap edit={{ id: inv.id, field: "residencyStatus", type: "select", options: RESIDENCY_OPTS, value: inv.residencyStatus ?? "", nullable: true }} />
          <KV label="Tax status" value={inv.taxStatus ?? "—"} />
          {adult && <KV label="PAN–Aadhaar link" value={inv.panAadhaarLinkStatus ?? "—"} cap edit={{ id: inv.id, field: "panAadhaarLinkStatus", type: "select", options: PAN_AADHAAR_OPTS, value: inv.panAadhaarLinkStatus ?? "", nullable: true }} />}
          <KV label="CKYC number" value={inv.ckycNumber ?? "—"} mono edit={{ id: inv.id, field: "ckycNumber", value: inv.ckycNumber ?? "", nullable: true }} />
          <KV label="KYC validated" value={inv.kycValidatedAt ? formatDate(inv.kycValidatedAt) : "—"} edit={{ id: inv.id, field: "kycValidatedAt", type: "date", value: inv.kycValidatedAt ? String(inv.kycValidatedAt).slice(0, 10) : "", nullable: true }} />
          <KV label="KRA" value={inv.kraName ?? "—"} />
          <KV label="FATCA status" value={inv.fatcaStatus ?? "—"} cap />
          {showRisk && <Status label="Risk profile" value={inv.riskProfile ?? "not_assessed"} good={!!inv.riskProfile && !!inv.riskProfileSignedAt} />}
          {showPan && <KV label="UCC (BSE)" value={inv.bseUccCode ?? "—"} mono edit={{ id: inv.id, field: "bseUccCode", value: inv.bseUccCode ?? "", nullable: true }} />}
          {showPan && <KV label="CAN (NSE)" value={inv.nseCanCode ?? "—"} mono edit={{ id: inv.id, field: "nseCanCode", value: inv.nseCanCode ?? "", nullable: true }} />}
          {showPan && ((inv as any).uccCodes as string[] | undefined)?.length ? <KV label="Other UCCs" value={((inv as any).uccCodes as string[]).join(", ")} mono /> : null}
          <Status label="Mandate" value={inv.mandateStatus ?? "none"} good={inv.mandateStatus === "active"} />
          <KV label="Mandate ref" value={inv.mandateRefNo ?? "—"} mono edit={{ id: inv.id, field: "mandateRefNo", value: inv.mandateRefNo ?? "", nullable: true }} />
          {inv.mandateAmount != null && <KV label="Mandate amount" value={formatINR(Number(inv.mandateAmount))} />}
        </Group>

        {showBank && (
          <Group title="Bank account">
            <KV label="Bank name" value={inv.bankName ?? "—"} />
            <KV label="Account no." value={inv.bankAccountNumberMasked ?? "—"} mono />
            <KV label="IFSC" value={inv.bankIfsc ?? "—"} mono />
            {Array.isArray(inv.bankAccounts) && (inv.bankAccounts as any[]).length > 1 &&
              (inv.bankAccounts as any[]).slice(1).map((b, i) => (
                <KV key={i} label={`Bank ${i + 2}`} value={b?.bankName ?? "—"} sub={[b?.accountMasked, b?.ifsc, b?.accountType].filter(Boolean).join(" · ") || undefined} />
              ))}
          </Group>
        )}

        {!singleHoldingOnly(inv.investorCategory) && (inv.secondHolderFirstName || inv.secondHolderLastName || inv.secondHolderOccupation || inv.secondHolderCompanyName || inv.secondHolderBirthPlace || inv.secondHolderMotherName || inv.secondHolderMaritalStatus) && (
          <Group title="Second / joint holder">
            <KV label="Name" value={[inv.secondHolderFirstName, inv.secondHolderLastName].filter(Boolean).join(" ") || "—"} />
            <KV label="Occupation" value={inv.secondHolderOccupation ?? "—"} />
            <KV label="Company" value={inv.secondHolderCompanyName ?? "—"} />
            <KV label="Birth place" value={inv.secondHolderBirthPlace ?? "—"} />
            <KV label="Mother's name" value={inv.secondHolderMotherName ?? "—"} />
            <KV label="Marital status" value={inv.secondHolderMaritalStatus ?? "—"} cap />
          </Group>
        )}

        <Group title="Lifetime & service">
          <KV label="Total lumpsum" value={formatINR(data.totalLumpsum)} sub="Successful purchases" />
          {showInflow && <KV label="Lifetime inflow" value={formatINR(Number(inv.lifetimeInflow ?? 0))} />}
          {showInflow && <KV label="Lifetime outflow" value={formatINR(Number(inv.lifetimeOutflow ?? 0))} />}
          <KV label="Last transaction" value={inv.lastTransactionAt ? formatRelative(inv.lastTransactionAt) : "Never"} />
          {showStatus && (
            <Status
              label="Client status"
              value={inv.status}
              good={inv.status === "active"}
              warn={inv.status === "dormant" || inv.status === "inactive"}
              bad={inv.status === "redemption_risk" || inv.status === "closed" || inv.status === "exited"}
            />
          )}
          <BlueprintStatusKV investorId={inv.id} />
          {showStatus && inv.status === "redemption_risk" && inv.redemptionRiskReason && (
            <KV label="Redemption-risk reason" value={inv.redemptionRiskReason} colSpan={2} />
          )}
        </Group>

        {/* Record metadata — who created and last changed it, and the id to
            quote to support. Quiet, at the foot of the record. */}
        <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 border-t pt-3 text-2xs text-muted-foreground">
          <RecordProvenance entityType="investor" entityId={inv.id} createdAt={inv.createdAt} updatedAt={inv.updatedAt} />
          <span className="font-mono">ID {inv.id}</span>
        </div>
      </div>
      </RelatedListSection>

      {/* Nominees — dedicated, editable section (multi-nominee). Only an
          individual nominates; for anyone else the section is not shown. */}
      {showNominee && nominates && (
        <RelatedListSection moduleKey="investors-detail" sectionKey="nominees">
          <div id="rel-nominees" className="scroll-mt-36">
            <NomineeSection
              investorId={inv.id}
              nominees={((inv.nominees as any[]) ?? []) as any}
              legacy={{
                name: inv.nomineeName,
                relation: inv.nomineeRelation,
                dob: inv.nomineeDob ? String(inv.nomineeDob) : null,
              }}
            />
          </div>
        </RelatedListSection>
      )}

      <RelatedListSection moduleKey="investors-detail" sectionKey="risk_history">
        <div id="rel-risk" className="card-surface p-5 scroll-mt-36">
          <div className="flex items-center justify-between mb-4 border-b pb-3">
            <h2 className="section-title flex items-center gap-2">
              <ShieldCheck className="size-4 text-muted-foreground" /> Risk profile history
            </h2>
            <div className="flex items-center gap-3">
              <SendRiskProfileLinkButton investorId={inv.id} />
              {can(session.roles, "risk_profile.manage", session.permissions) && inv.investorCategory !== "minor" && (
                <UploadRiskProfileButton initialClient={{ id: inv.id, name: inv.name }} appearance="link" />
              )}
              <Link
                href={`/dashboard/risk-profiles/new?investorId=${inv.id}`}
                className="text-xs font-semibold text-primary hover:underline"
              >
                + New assessment
              </Link>
            </div>
          </div>
          {!data.riskHistory || data.riskHistory.length === 0 ? (
            <EmptyRow text="No risk assessment on record yet." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-xs text-muted-foreground border-b bg-secondary/50">
                  <tr>
                    <th className="text-left px-4 py-2 font-semibold">Profile date</th>
                    <th className="text-left px-4 py-2 font-semibold">Category</th>
                    <th className="text-center px-4 py-2 font-semibold">Score</th>
                    <th className="text-left px-4 py-2 font-semibold">Signed by</th>
                    <th className="text-left px-4 py-2 font-semibold">RM remarks</th>
                    <th className="text-right px-4 py-2 font-semibold">Document</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {data.riskHistory.map((h) => (
                    <tr key={h.id} className="hover:bg-secondary/40">
                      <td className="px-4 py-3 text-xs font-medium tabular-nums">
                        {h.signedAt ? formatDate(h.signedAt, "dateTime") : formatDate(h.profileDate)}
                      </td>
                      <td className="px-4 py-3">
                        <Badge>{h.finalCategory}</Badge>
                      </td>
                      <td className="px-4 py-3 text-center font-medium tabular-nums">
                        {h.totalScore}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {h.signedByName ?? "—"}
                      </td>
                      <td className="px-4 py-3 text-xs text-muted-foreground max-w-xs truncate" title={h.rmRemarks ?? undefined}>
                        {h.rmRemarks ?? "—"}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5 justify-end">
                          <RiskProfilePdfButtons profileId={h.id} name={inv.name} />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </RelatedListSection>

      {/* Extra KYC captured from the onboarding link (renders nothing when empty) */}
      <RelatedListSection moduleKey="investors-detail" sectionKey="kyc_data">
      <KycDataViewer kycData={(inv as any).kycData ?? null} />
      </RelatedListSection>

      {/* MFD-defined custom fields (renders only if the firm has defined any). */}
      <RelatedListSection moduleKey="investors-detail" sectionKey="custom_fields">
        <CustomFieldsCard entity="investor" recordId={inv.id} initialValues={(inv as any).customFields ?? null} hideKeys={groupCode?.fields.map((f) => f.key)} />
      </RelatedListSection>

      {/* ──────────────────────────── Engagement ──────────────────────────── */}

      {/* What happened, and what is open: the timeline with the open tasks,
          service requests and messaging consent beside it. */}
      {/* Tasks, meetings and requests are the related-list cards below, so
          this is the timeline, with consent and feedback in one line. */}
      <RelatedListSection moduleKey="investors-detail" sectionKey="related">
        <div className="space-y-3">
          <div className="card-surface flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5 text-sm">
            <ConsentLine consents={data.consents} />
            <span className="ml-auto flex flex-wrap items-center gap-3">
              <ClientNpsChip requests={data.serviceRequests} />
              {data.serviceRequests.some((r) => r.type === "feedback" && r.csatRating != null) && (
                <DownloadButton
                  url={`/api/investors/${inv.id}/feedback/pdf?download=1`}
                  filename="Client_Feedback.pdf"
                  className="text-xs font-semibold text-primary hover:underline inline-flex items-center gap-1"
                  title="Download this client's feedback report"
                >
                  <Download className="size-3.5" /> Feedback PDF
                </DownloadButton>
              )}
              <SendRiskProfileLinkButton investorId={inv.id} kind="feedback" />
            </span>
          </div>
          <div id="rel-activity" className="scroll-mt-36">
            <RecordTimeline
              items={timeline}
              emptyMessage="Nothing logged yet. Log a call or visit, add a task or send a message and it shows up here."
            />
          </div>
        </div>
      </RelatedListSection>

      {/* Every related list as a folding card (design B1). */}
      <RelatedListSection moduleKey="investors-detail" sectionKey="related_lists">
        <Suspense fallback={<div className="card-surface h-40 animate-pulse" aria-hidden />}>
          <RelatedPanelsLoader items={relatedItemsPromise} userId={session.userId} investorId={inv.id} />
        </Suspense>
      </RelatedListSection>

      <RelatedListSection moduleKey="investors-detail" sectionKey="emails">
        <EmailRelatedList entityType="investor" entityId={inv.id} entityName={inv.name} entityEmail={inv.email} canSend={can(session.roles, "communication.send", session.permissions)} />
      </RelatedListSection>

      <RelatedListSection moduleKey="investors-detail" sectionKey="whatsapp">
        <WhatsAppRelatedList entityType="investor" entityId={inv.id} entityName={inv.name} entityPhone={inv.whatsappPhone ?? inv.phone} />
      </RelatedListSection>

      {/* Documents & attachments — RM-uploaded files + auto-ingested client
          uploads from the required-documents form (same compliance_documents
          rows, linked to this investor). Self-fetching island. */}
      <RelatedListSection moduleKey="investors-detail" sectionKey="documents">
        <InvestorDocumentsSection investorId={inv.id} investorName={inv.name} investorPhone={inv.phone} investorEmail={inv.email} />
      </RelatedListSection>

      {/* Family snapshot — only renders when familyId is set */}
      <RelatedListSection moduleKey="investors-detail" sectionKey="family">
        <FamilySnapshot
          session={session}
          familyId={inv.familyId ?? null}
          familyName={data.family?.familyName ?? null}
          currentInvestorId={inv.id}
        />
      </RelatedListSection>

      {/* Referrals — dedicated, editable section (multi-referral) — and Referred By under it */}
      <RelatedListSection moduleKey="investors-detail" sectionKey="referrals">
        <div className="flex flex-col gap-6">
          <ReferralSection
            investorId={inv.id}
            referrer={{ name: inv.name, rmId: inv.rmId ?? null }}
            referrals={((inv.referrals as any[]) ?? []) as any}
            referredLeads={data.referredLeads}
            details={referralDetails ? data.people : undefined}
          />
          <ReferredBySection
            investorId={inv.id}
            referrer={data.referrer}
            typedName={inv.referralClientName ?? null}
            details={referralDetails
              ? {
                  relation: inv.referredByRelation ?? null,
                  // A client's come from their own record; a typed one is kept on this client.
                  pan: data.referrer && !data.referrer.removed ? (data.people[data.referrer.id]?.pan ?? null) : (showPan ? displayPan(inv.referredByPan) : null),
                  mobile: data.referrer && !data.referrer.removed ? (data.people[data.referrer.id]?.mobile ?? null) : (showPhone ? inv.referredByMobile ?? null : null),
                }
              : undefined}
          />
        </div>
      </RelatedListSection>

      <RelatedListSection moduleKey="investors-detail" sectionKey="gifts">
        <ClientGifts investorId={inv.id} clientName={inv.name} />
      </RelatedListSection>


      </RelatedListsContainer>
      </div>
      </div>
    </div>
  );
}

/**
 * The client's own satisfaction score, on their record.
 *
 * A submitted rating is filed as a closed `feedback` service request, so the
 * number was only readable inside a ticket subject ("Client Feedback (NPS: 8)")
 * — present in the list, but not something you could see at a glance on the
 * client. Shows the latest rating in the standard NPS bands, with the full
 * history and comment on hover.
 */
function ClientNpsChip({ requests }: { requests: any[] }) {
  const scored = (requests ?? [])
    .filter((r) => r?.type === "feedback" && r?.csatRating != null)
    .sort((a, b) => new Date(b.csatAt ?? 0).getTime() - new Date(a.csatAt ?? 0).getTime());
  if (!scored.length) return null;

  const latest = scored[0];
  const score = Number(latest.csatRating);
  // 0-6 detractor, 7-8 passive, 9-10 promoter.
  const tone: BadgeTone = score <= 6 ? "danger" : score <= 8 ? "warning" : "success";
  const when = latest.csatAt
    ? formatDate(new Date(latest.csatAt))
    : "";

  return (
    <Link
      href="/dashboard/support/feedback"
      title={[
        `Latest feedback: ${score}/10${when ? ` on ${when}` : ""}`,
        latest.csatComment ? `"${latest.csatComment}"` : null,
        scored.length > 1 ? `${scored.length} responses in total` : null,
      ]
        .filter(Boolean)
        .join("\n")}
    >
      <Badge raw tone={tone}>
        Feedback {score}/10
        {scored.length > 1 && <span className="font-normal opacity-70"> · {scored.length}</span>}
      </Badge>
    </Link>
  );
}

function Section({
  id,
  title,
  count,
  countLabel,
  action,
  children,
}: {
  id?: string;
  title: string;
  count?: number;
  /** What the count counts when it is not simply "of these" — "active", "open". */
  countLabel?: string;
  /** Optional control rendered in the header, right of the count. */
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div id={id} className="card-surface p-5 scroll-mt-36">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h3 className="section-title">{title}</h3>
        <span className="flex items-center gap-3">
          {count !== undefined && (
            <span className="text-xs tabular-nums text-muted-foreground">
              {count}{countLabel ? ` ${countLabel}` : ""}
            </span>
          )}
          {action}
        </span>
      </div>
      {children}
    </div>
  );
}

function EmptyRow({ text }: { text: string }) {
  return <div className="text-sm text-muted-foreground text-center py-6">{text}</div>;
}

/**
 * Messaging consent in one line (client page Design B) instead of a
 * card of nine dashes: what each channel has granted or opted out of. A
 * service message goes out unless the client opted out (lib/comms/consent-rule),
 * so "nothing recorded" is a record gap, not a block.
 */
function ConsentLine({ consents }: { consents: Array<{ channel: string; scope: string; status: string }> }) {
  const names: Record<string, string> = { whatsapp: "WhatsApp", email: "Email", sms: "SMS" };
  const parts = (["whatsapp", "email", "sms"] as const)
    .map((ch) => {
      const rows = (consents ?? []).filter((c) => c.channel === ch);
      if (rows.length === 0) return null;
      const say = (scope: string, word: string) => {
        const r = rows.find((c) => c.scope === scope);
        if (!r) return null;
        return r.status === "granted" ? word : `${word} opted out`;
      };
      const bits = [say("transactional", "service"), say("marketing", "marketing")].filter(Boolean);
      return bits.length ? `${names[ch]}: ${bits.join(", ")}` : null;
    })
    .filter(Boolean);
  return (
    <span>
      <span className="text-muted-foreground">Consent:</span>{" "}
      {parts.length ? parts.join(" · ") : <span className="text-muted-foreground">nothing recorded</span>}
    </span>
  );
}

function ConsentChip({ label, granted }: { label: string; granted: boolean }) {
  return (
    <span
      className={`px-1.5 py-0.5 rounded ${
        granted ? "bg-success/10 text-success" : "bg-muted text-muted-foreground"
      }`}
      title={granted ? `${label} messages: consent recorded` : `${label} messages: no consent recorded`}
    >
      {label} {granted ? "✓" : "—"}
    </span>
  );
}

/** Master-record group header + 3-col grid for KV rows. */
// Option sets for the inline-editable selects — mirror the PATCH zod enums.
const GENDER_OPTS = [{ value: "M", label: "Male" }, { value: "F", label: "Female" }, { value: "O", label: "Other" }];
// The client types and their labels: lib/investors/client-types.ts.
const ENTITY_OPTS = CLIENT_TYPE_KEYS.map((value) => ({ value, label: clientTypeLabel(value) }));
const SEGMENT_OPTS = ["HNI", "Affluent", "Retail", "NRI", "Corporate"].map((v) => ({ value: v, label: v }));
const RESIDENCY_OPTS = ([["indian_resident", "Indian resident"], ["nri", "NRI"], ["oci", "OCI"], ["pio", "PIO"], ["foreign_national", "Foreign national"]] as const).map(([value, label]) => ({ value, label }));
const PAN_AADHAAR_OPTS = ([["linked", "Linked"], ["not_linked", "Not linked"], ["pending", "Pending"], ["not_applicable", "Not applicable"]] as const).map(([value, label]) => ({ value, label }));

/**
 * What only this type of client has: a minor's guardian, an HUF's Karta and
 * coparceners, an entity's incorporation, signatories and beneficial owners,
 * an NRI's overseas details, a proprietor's business. Nothing for a plain
 * individual.
 */
function ClientTypeGroups({
  kind, type, dob, details, guardianId, showPan,
}: {
  kind: "person" | "minor" | "huf" | "entity";
  type: string | null;
  dob: string | null;
  details: ClientTypeDetails;
  guardianId: string | null;
  showPan: boolean;
}) {
  const pan = (v?: string | null) => (v ? (showPan ? <PanReveal pan={v} /> : "••••••••••") : null);
  const day = (v?: string | null) => (v ? formatDate(v) : "—");
  const label = <T extends readonly (readonly [string, string])[]>(list: T, v?: string | null) => list.find(([k]) => k === v)?.[1] ?? "—";
  if (kind === "minor") {
    const g = details.guardian ?? {};
    const turns18 = majorityDate(dob);
    return (
      <Group title="Guardian">
        <KV label="Guardian" node={g.name ? (guardianId ? <Link href={`/dashboard/investors/${guardianId}`} className="hover:underline">{g.name}</Link> : g.name) : null} sub={guardianId ? "Risk profile is the guardian's" : undefined} />
        <KV label="Relationship" value={label(GUARDIAN_RELATIONS, g.relation)} />
        <KV label="Guardian's PAN" node={pan(g.pan)} />
        <KV label="Guardian's date of birth" value={day(g.dob)} />
        <KV label="Guardian's mobile" value={g.mobile ?? "—"} />
        <KV label="Guardian's email" value={g.email ?? "—"} />
        <KV label="Turns 18 on" value={turns18 ? formatDate(turns18) : "—"} />
      </Group>
    );
  }
  if (kind === "huf") {
    const k = details.karta ?? {};
    const cps = details.coparceners ?? [];
    return (
      <Group title="Karta & coparceners">
        <KV label="Karta" value={k.name ?? "—"} />
        <KV label="Karta's PAN" node={pan(k.pan)} />
        <KV label="Karta's date of birth" value={day(k.dob)} />
        <KV label="Karta's mobile" value={k.mobile ?? "—"} />
        <KV label="Karta's email" value={k.email ?? "—"} />
        <KV label="Coparceners" value={cps.length ? cps.map((c) => [c.name, c.relation].filter(Boolean).join(" · ")).join(", ") : "—"} colSpan={2} />
      </Group>
    );
  }
  if (kind === "entity") {
    const e = details.entity ?? {};
    const def = clientTypeDef(type);
    const sig = details.signatories ?? [];
    const ubos = details.ubos ?? [];
    return (
      <>
        <Group title="Entity">
          <KV label={def.registrationLabel ?? "Registration no."} value={e.registrationNo ?? "—"} mono />
          <KV label="Place of incorporation" value={e.placeOfIncorporation ?? "—"} />
          <KV label="Nature of business" value={e.natureOfBusiness ?? "—"} />
          <KV label="Net worth" value={e.netWorth !== undefined && e.netWorth !== "" ? formatINR(Number(e.netWorth)) : "—"} sub={e.netWorthAsOn ? `as on ${formatDate(e.netWorthAsOn)}` : undefined} />
          <KV label="FATCA / CRS class" value={label(FATCA_ENTITY_CLASSES, e.fatcaClass)} />
          {e.giin ? <KV label="GIIN" value={e.giin} mono /> : null}
        </Group>
        <Group title="Authorised signatories & beneficial owners">
          <KV label="Authorised signatories" value={sig.length ? sig.map((x) => [x.name, x.designation].filter(Boolean).join(" · ")).join(", ") : "—"} colSpan={2} />
          <KV label="Beneficial owners" value={ubos.length ? ubos.map((u) => (u.holdingPct !== undefined && u.holdingPct !== "" ? `${u.name} (${u.holdingPct}%)` : u.name)).join(", ") : "—"} colSpan={2} />
        </Group>
      </>
    );
  }
  if (type === "nri") {
    const n = details.nri ?? {};
    return (
      <Group title="Overseas details">
        <KV label="Country of residence" value={n.countryOfResidence ?? "—"} />
        <KV label="Tax residency" value={n.taxResidencyCountry ?? "—"} />
        <KV label="Foreign TIN" value={n.foreignTin ?? "—"} mono />
        <KV label="Bank account type" value={label(NRI_ACCOUNT_TYPES, n.accountType)} />
        <KV label="Overseas address" value={n.overseasAddress ?? "—"} colSpan={2} />
      </Group>
    );
  }
  if (type === "sole_proprietor") {
    return (
      <Group title="Business">
        <KV label="Business name" value={details.businessName ?? "—"} />
      </Group>
    );
  }
  return null;
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="border-t first:border-t-0 first:pt-0 pt-4 mt-4 first:mt-0">
      <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">
        {title}
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-x-6 gap-y-2">{children}</div>
    </div>
  );
}

function KV({
  label,
  value,
  node,
  sub,
  mono,
  cap,
  highlight,
  colSpan,
  edit,
}: {
  label: string;
  value?: string;
  /** A rendered value (a masked PAN, verification pills) instead of text. */
  node?: React.ReactNode;
  sub?: string;
  mono?: boolean;
  cap?: boolean;
  highlight?: boolean;
  colSpan?: number;
  edit?: InlineEditSpec;
}) {
  return (
    <div className={colSpan === 2 ? "col-span-2" : ""}>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div
        className={`text-sm mt-0.5 ${mono ? "font-mono" : ""} ${cap ? "capitalize" : ""} ${
          highlight ? "font-semibold tabular-nums" : ""
        }`}
      >
        {node !== undefined ? (
          node ?? <span className="text-muted-foreground">—</span>
        ) : edit ? (
          <InlineEditField spec={edit} display={value ?? ""} />
        ) : value && value.trim() && value.trim() !== "—" ? (
          value
        ) : (
          " "
        )}
      </div>
      {sub && <div className="text-xs text-muted-foreground mt-0.5">{sub}</div>}
    </div>
  );
}

function Status({
  label,
  value,
  good,
  warn,
  bad,
}: {
  label: string;
  value: string;
  good?: boolean;
  warn?: boolean;
  bad?: boolean;
}) {
  const tone: BadgeTone = good ? "success" : bad ? "danger" : warn ? "warning" : "neutral";
  return (
    <div>
      <div className="text-xs text-muted-foreground">{label}</div>
      <Badge tone={tone} className="mt-1">{value}</Badge>
    </div>
  );
}
