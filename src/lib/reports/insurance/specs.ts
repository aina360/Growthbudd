/**
 * The insurance reports (moved from the WCA CRM, 2026-12-30). One entry per
 * report: the rows it counts, the date its Period filters, what it can be
 * grouped by, its figures, and the record list behind each figure.
 *
 * What a line, a product group, new vs renewal, "issued", "lost" and an owner
 * ARE comes from lib/insurance/book.ts, so a report and the Insurance Team
 * Dashboard cannot disagree.
 *
 * Every `sql` here is a constant of this file. The address only ever picks an
 * entry by its key.
 */

import { sql, type SQL } from "drizzle-orm";
import type { Capability } from "@/lib/auth/rbac";
import type { InsPeriodKey } from "./period";
import {
  bookedOnSql, branchSql, CLAIM_OPEN, CLAIM_SETTLED, CLAIM_STATUS_LABEL, CLAIM_TYPE_LABEL, GROUP_LABEL, groupSql, inList, installmentSql, LINE_LABEL, lineSql, natureSql,
  ownerSql, POLICY_STATUS_LABEL, policyTypeLabel, STATUS_ISSUED_EXCLUDED,
} from "@/lib/insurance/book";
import { productLabel } from "@/lib/opportunities/products";
import { INSURANCE_JOURNEY_PATHS, stageName } from "@/lib/opportunities/stages";
import { ISSUANCE_FLAG } from "@/lib/insurance/issuance/core";
import { RFQ_FLAG, typeLabel } from "@/lib/insurance/rfq/core";

export type InsFormat = "number" | "inr" | "pct" | "date" | "text";
export type RecordKind = "policy" | "claim" | "client" | "lead" | "opportunity" | "meeting" | "task";

export type Dim = {
  label: string;
  /** What rows are grouped on. */
  by: SQL;
  /** An aggregate naming the group when `by` is an id. */
  name?: SQL;
  /** Turns a stored key into words. */
  words?: (v: string) => string;
  /** Oldest first, as a trend. */
  time?: boolean;
};
export type Metric = {
  key: string;
  label: string;
  format: InsFormat;
  value: SQL;
  /** The records this figure counts, when not all of the group's. */
  only?: SQL;
};
export type RecordField = { key: string; label: string; value: SQL; format?: InsFormat; words?: (v: string) => string; opens?: RecordKind };

export type InsuranceReport = {
  title: string;
  group: "Business" | "Sales pipeline" | "Service" | "Team";
  /** Needed on top of reaching the insurance reports. */
  cap?: Capability;
  /** Listed only for a firm with this feature switched on. */
  flag?: string;
  /** A firm with this switch has the report on another page: its card opens that one, so there is never a second. */
  elsewhere?: { flag: string; href: string };
  period: InsPeriodKey;
  from: SQL;
  where: SQL;
  /** A date (not a timestamp), in India time. */
  date: SQL;
  dateLabel: string;
  /** Which access rule the rows follow (engine.ts). */
  access: "policy" | "claim" | "lead" | "client" | "opportunity" | "meeting" | "task" | "commission" | "lost" | "staff";
  /** users.id a row belongs to: the "team member" filter. */
  owner: SQL;
  branch?: SQL;
  line?: SQL;
  dims: Record<string, Dim>;
  defaultBy: string;
  metrics: Metric[];
  sort: string;
  chart: string[];
  records: RecordField[];
};

const india = (col: string) => sql.raw(`(${col} AT TIME ZONE 'Asia/Kolkata')::date`);
const month = (date: SQL): Dim => ({ label: "Month", by: sql`to_char(${date}, 'YYYY-MM')`, words: monthName, time: true });
const day = (date: SQL): Dim => ({ label: "Day", by: sql`to_char(${date}, 'YYYY-MM-DD')`, words: dayName, time: true });
const text = (col: string) => sql.raw(`NULLIF(btrim(${col}), '')`);
const person = (label: string, alias = "ow"): Dim => ({ label, by: sql.raw(`${alias}.id::text`), name: sql.raw(`MAX(${alias}.name)`) });
const spaced = (v: string) => v.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());

const count = (key: string, label: string, only?: SQL): Metric =>
  ({ key, label, format: "number", value: only ? sql`(COUNT(*) FILTER (WHERE ${only}))::int` : sql`COUNT(*)::int`, only });
const total = (key: string, label: string, amount: SQL, only?: SQL): Metric =>
  ({ key, label, format: "inr", value: only ? sql`COALESCE(SUM(${amount}) FILTER (WHERE ${only}), 0)` : sql`COALESCE(SUM(${amount}), 0)`, only });
const rate = (key: string, label: string, part: SQL, of?: SQL): Metric =>
  ({ key, label, format: "pct", value: sql`ROUND(100.0 * COUNT(*) FILTER (WHERE ${part}) / NULLIF(${of ? sql`COUNT(*) FILTER (WHERE ${of})` : sql`COUNT(*)`}, 0), 1)` });

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-12" → "Dec 2026" */
export function monthName(v: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(v);
  return m ? `${MONTHS[Number(m[2]) - 1] ?? m[2]} ${m[1]}` : v;
}
/** "2026-12-30" → "30 Dec 2026" */
export function dayName(v: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1] ?? m[2]} ${m[1]}` : v;
}

/* ───────────── policies ───────────── */

/** `ow` is the person the business is credited to: the seller, or the client's RM when operations keyed it. */
const POLICY_FROM = sql`insurance_policies p
  LEFT JOIN investors i ON i.id = p.investor_id
  LEFT JOIN users su ON su.id = p.sold_by_user_id
  LEFT JOIN users ow ON ow.id = ${ownerSql("p", "i", "su")}`;
/** What the client pays at a time (WCA's gross premium), and what that comes to in a year (the dashboard's premium). */
const PREMIUM = installmentSql("p");
const ANNUAL = sql`COALESCE(p.annual_premium, 0)::numeric`;
/** Typed on the form or imported, so read only when it is a number. */
const detailAmount = (key: string) => sql`CASE WHEN p.details->>${sql.raw(`'${key}'`)} ~ '^[0-9]+([.][0-9]+)?$' THEN (p.details->>${sql.raw(`'${key}'`)})::numeric END`;
const BOOKED = bookedOnSql("p");
const ISSUED = sql`p.status NOT IN (${inList(STATUS_ISSUED_EXCLUDED)})`;
const RENEWAL = sql`${natureSql("p")} = 'renewal'`;

const POLICY_DIMS = {
  owner: person("Team member"),
  product: { label: "Product", by: groupSql("p"), words: (v: string) => GROUP_LABEL[v] ?? v },
  type: { label: "Policy type", by: sql`p.policy_type`, words: policyTypeLabel },
  plan: { label: "Plan", by: text("p.plan_name") },
  insurer: { label: "Insurer", by: text("p.insurer") },
  line: { label: "Personal / Commercial", by: lineSql("p"), words: (v: string) => LINE_LABEL[v] ?? v },
  month: month(BOOKED),
} satisfies Record<string, Dim>;

const POLICY_RECORDS: RecordField[] = [
  { key: "client", label: "Client", value: sql`i.name`, opens: "client" },
  { key: "policy_number", label: "Policy no", value: sql`COALESCE(NULLIF(p.policy_number, ''), 'No number')`, opens: "policy" },
  { key: "type", label: "Type", value: sql`p.policy_type`, words: policyTypeLabel },
  { key: "insurer", label: "Insurer", value: sql`p.insurer` },
  { key: "start", label: "Start", value: BOOKED, format: "date" },
  { key: "due", label: "Renewal", value: sql`p.next_premium_due_date`, format: "date" },
  { key: "premium", label: "Premium", value: PREMIUM, format: "inr" },
  { key: "owner", label: "Team member", value: sql`ow.name` },
];

function businessReport(title: string, nature?: "new" | "renewal"): InsuranceReport {
  return {
    title, group: "Business", period: "fy", access: "policy",
    from: POLICY_FROM,
    where: nature ? sql`${ISSUED} AND ${natureSql("p")} = ${nature}` : ISSUED,
    date: BOOKED, dateLabel: "Policy start",
    owner: sql`ow.id`, branch: branchSql("p", "i"), line: lineSql("p"),
    dims: nature
      ? POLICY_DIMS
      : { ...POLICY_DIMS, nature: { label: "New / Renewal", by: natureSql("p"), words: (v) => (v === "renewal" ? "Renewal business" : "New business") }, status: { label: "Status", by: sql`p.status`, words: (v) => POLICY_STATUS_LABEL[v] ?? spaced(v) } },
    defaultBy: nature ? "product" : "owner",
    metrics: [
      count("policies", "Policies"),
      ...(nature ? [] : [total("new_premium", "New business", PREMIUM, sql`NOT ${RENEWAL}`), total("renewal_premium", "Renewal business", PREMIUM, RENEWAL)]),
      total("net", "Net premium", detailAmount("basicPremium")),
      total("gst", "GST", detailAmount("gstAmount")),
      total("premium", "Gross premium", PREMIUM),
      total("annual", "Annual premium", ANNUAL),
      { key: "share", label: "Share", format: "pct", value: sql`ROUND(100.0 * COALESCE(SUM(${PREMIUM}), 0) / NULLIF(SUM(SUM(${PREMIUM})) OVER (), 0), 1)` },
      total("sum_assured", "Sum assured", sql`COALESCE(p.sum_assured, 0)::numeric`),
    ],
    sort: "premium", chart: ["premium"], records: POLICY_RECORDS,
  };
}

/* ───────────── renewals ───────────── */

/**
 * One row per renewal that fell due. A policy renewed as a NEW policy is
 * finished ("matured") with its own due date; one renewed in place ("Mark
 * renewed") has had its date moved on, so its last due date is one period back.
 * A life policy that ran its full term is not a renewal, unless another policy says it renews it.
 */
const RENEWAL_ROWS = sql`(
  SELECT r.*, r.next_premium_due_date AS due,
         CASE WHEN r.status = 'matured' THEN 'renewed' WHEN r.status IN ('lapsed', 'surrendered') OR r.renewal_outcome IS NOT NULL THEN 'lost' ELSE 'pending' END AS outcome
    FROM insurance_policies r
   WHERE r.next_premium_due_date IS NOT NULL AND r.status IN ('active', 'claim_filed', 'claim_settled', 'matured', 'lapsed', 'surrendered')
     AND NOT (r.status = 'matured' AND r.maturity_date IS NOT NULL AND r.maturity_date <= r.next_premium_due_date
              AND NOT EXISTS (SELECT 1 FROM insurance_policies n WHERE n.tenant_id = r.tenant_id AND n.renewed_from_id = r.id))
  UNION ALL
  SELECT r.*, (r.next_premium_due_date - make_interval(months => CASE r.premium_frequency WHEN 'monthly' THEN 1 WHEN 'quarterly' THEN 3 WHEN 'semi_annual' THEN 6 ELSE 12 END))::date AS due,
         'renewed' AS outcome
    FROM insurance_policies r
   WHERE r.next_premium_due_date IS NOT NULL AND r.status IN ('active', 'claim_filed', 'claim_settled')
     AND r.last_premium_date > COALESCE(r.risk_cover_start_date, r.policy_start_date) + 60
) p
  LEFT JOIN investors i ON i.id = p.investor_id
  LEFT JOIN users su ON su.id = p.sold_by_user_id
  LEFT JOIN users ow ON ow.id = ${ownerSql("p", "i", "su")}`;
const RENEWED = sql`p.outcome = 'renewed'`;
const OUTCOME: Record<string, string> = { renewed: "Renewed", lost: "Lost", pending: "Pending" };

const renewals: InsuranceReport = {
  title: "Renewals", group: "Service", period: "whole_month", access: "policy",
  from: RENEWAL_ROWS,
  // As in the old CRM: a policy that cannot be renewed (a single trip, say) was never due. The weekly sheet does count it.
  where: sql`lower(btrim(COALESCE(p.details->>'renewable', 'yes'))) NOT IN ('no', 'false')`, date: sql`p.due`, dateLabel: "Renewal due",
  owner: sql`ow.id`, branch: branchSql("p", "i"), line: lineSql("p"),
  dims: {
    status: { label: "Renewal status", by: sql`p.outcome`, words: (v) => OUTCOME[v] ?? v },
    owner: POLICY_DIMS.owner, insurer: POLICY_DIMS.insurer, product: POLICY_DIMS.product, type: POLICY_DIMS.type, line: POLICY_DIMS.line,
    month: month(sql`p.due`), day: day(sql`p.due`),
  },
  defaultBy: "status",
  metrics: [
    count("due", "Due"),
    count("renewed", "Renewed", RENEWED),
    count("lost", "Lost", sql`p.outcome = 'lost'`),
    count("pending", "Pending", sql`p.outcome = 'pending'`),
    rate("retention", "Retention", RENEWED),
    total("premium_due", "Premium due", PREMIUM),
    total("premium_kept", "Premium retained", PREMIUM, RENEWED),
  ],
  sort: "due", chart: ["premium_due", "premium_kept"],
  records: [
    ...POLICY_RECORDS.filter((f) => !["start", "due"].includes(f.key)).slice(0, 4),
    { key: "due_on", label: "Due", value: sql`p.due`, format: "date" },
    { key: "outcome", label: "Renewal", value: sql`p.outcome`, words: (v) => OUTCOME[v] ?? v },
    { key: "premium", label: "Premium", value: PREMIUM, format: "inr" },
    { key: "owner", label: "Team member", value: sql`ow.name` },
  ],
};

/* ───────────── claims ───────────── */

const CLAIM_ON = sql`COALESCE(c.intimation_date, ${india("c.created_at")})`;
const SETTLED = sql`c.claim_status IN (${inList(CLAIM_SETTLED)})`;
const claims: InsuranceReport = {
  title: "Claims", group: "Service", period: "fy", access: "claim", cap: "insurance.claims.view",
  from: sql`insurance_claims c
    LEFT JOIN insurance_policies p ON p.id = c.policy_id
    LEFT JOIN investors i ON i.id = c.investor_id
    LEFT JOIN users ow ON ow.id = c.rm_id`,
  where: sql`TRUE`, date: CLAIM_ON, dateLabel: "Intimated",
  owner: sql`c.rm_id`, branch: sql`COALESCE(i.branch_id, c.branch_id)`, line: lineSql("p"),
  dims: {
    status: { label: "Claim status", by: sql`c.claim_status`, words: (v) => CLAIM_STATUS_LABEL[v] ?? spaced(v) },
    type: { label: "Claim type", by: text("c.claim_type"), words: (v) => CLAIM_TYPE_LABEL[v] ?? spaced(v) },
    route: { label: "Cashless / Reimbursement", by: text("c.claim_mode"), words: spaced },
    insurer: { label: "Insurer", by: sql`COALESCE(NULLIF(btrim(c.insurer), ''), NULLIF(btrim(p.insurer), ''))` },
    product: { label: "Product", by: sql`CASE WHEN p.id IS NOT NULL THEN ${groupSql("p")} END`, words: (v) => GROUP_LABEL[v] ?? v },
    owner: person("Team member"),
    month: month(CLAIM_ON),
  },
  defaultBy: "status",
  metrics: [
    count("claims", "Claims"),
    count("open", "Open", sql`c.claim_status IN (${inList(CLAIM_OPEN)})`),
    count("settled", "Settled", SETTLED),
    count("rejected", "Rejected", sql`c.claim_status = 'rejected'`),
    total("claimed", "Claimed", sql`COALESCE(c.claimed_amount, 0)::numeric`),
    total("paid", "Settled amount", sql`COALESCE(c.settled_amount, 0)::numeric`, SETTLED),
    total("deducted", "Deduction", sql`GREATEST(COALESCE(c.claimed_amount, 0) - COALESCE(c.settled_amount, 0), 0)::numeric`, SETTLED),
    { key: "days", label: "Avg days to settle", format: "number", value: sql`ROUND(AVG(c.settlement_date - c.intimation_date) FILTER (WHERE ${SETTLED} AND c.settlement_date >= c.intimation_date))::int` },
  ],
  sort: "claims", chart: ["claims", "settled"],
  records: [
    { key: "client", label: "Client", value: sql`COALESCE(i.name, c.proposer_name)`, opens: "client" },
    { key: "policy_number", label: "Policy no", value: sql`COALESCE(NULLIF(c.policy_number, ''), NULLIF(p.policy_number, ''), 'Open claim')`, opens: "claim" },
    { key: "insurer", label: "Insurer", value: sql`COALESCE(NULLIF(c.insurer, ''), p.insurer)` },
    { key: "status", label: "Status", value: sql`c.claim_status`, words: (v) => CLAIM_STATUS_LABEL[v] ?? spaced(v) },
    { key: "on", label: "Intimated", value: CLAIM_ON, format: "date" },
    { key: "claimed", label: "Claimed", value: sql`c.claimed_amount`, format: "inr" },
    { key: "paid", label: "Settled amount", value: sql`c.settled_amount`, format: "inr" },
    { key: "owner", label: "Team member", value: sql`ow.name` },
  ],
};

/* ───────────── commission ───────────── */

const commission: InsuranceReport = {
  title: "Commission", group: "Business", period: "fy", access: "commission", cap: "insurance.commission.view",
  // Payin and payout are kept in a table of their own there (lib/insurance/commission).
  elsewhere: { flag: "insuranceCommissionFlow", href: "/dashboard/insurance/commission?view=report" },
  from: sql`insurance_commission_entries ce
    LEFT JOIN insurance_policies p ON p.id = ce.policy_id
    LEFT JOIN investors i ON i.id = COALESCE(ce.investor_id, p.investor_id)
    LEFT JOIN users su ON su.id = p.sold_by_user_id
    LEFT JOIN users ow ON ow.id = ${ownerSql("p", "i", "su")}`,
  where: sql`TRUE`, date: sql`ce.entry_date`, dateLabel: "Received",
  owner: sql`ow.id`, branch: sql`COALESCE(i.branch_id, ce.branch_id)`, line: lineSql("p"),
  dims: {
    insurer: { label: "Insurer", by: text("ce.insurer") },
    kind: { label: "Type", by: text("ce.commission_type"), words: spaced },
    product: { label: "Product", by: sql`CASE WHEN p.id IS NOT NULL THEN ${groupSql("p")} END`, words: (v) => GROUP_LABEL[v] ?? v },
    owner: person("Team member"),
    month: month(sql`ce.entry_date`),
  },
  defaultBy: "insurer",
  metrics: [
    count("entries", "Entries"),
    total("gross", "Gross", sql`COALESCE(ce.gross_amount, 0)::numeric`),
    total("tds", "TDS", sql`COALESCE(ce.tds_amount, 0)::numeric`),
    total("net", "Net", sql`COALESCE(ce.net_amount, 0)::numeric`),
  ],
  sort: "net", chart: ["net"],
  records: [
    { key: "on", label: "Date", value: sql`ce.entry_date`, format: "date" },
    { key: "insurer", label: "Insurer", value: sql`ce.insurer` },
    { key: "client", label: "Client", value: sql`i.name`, opens: "client" },
    { key: "policy_number", label: "Policy no", value: sql`COALESCE(NULLIF(ce.policy_number, ''), p.policy_number)`, opens: "policy" },
    { key: "kind", label: "Type", value: sql`ce.commission_type`, words: spaced },
    { key: "gross", label: "Gross", value: sql`ce.gross_amount`, format: "inr" },
    { key: "tds", label: "TDS", value: sql`ce.tds_amount`, format: "inr" },
    { key: "net", label: "Net", value: sql`ce.net_amount`, format: "inr" },
  ],
};

/* ───────────── leads and opportunities ───────────── */

const LEAD_ON = india("l.created_at");
const LEAD_WON = sql`(l.converted_investor_id IS NOT NULL OR l.converted_at IS NOT NULL)`;
const LEAD_LOST = sql`(NOT ${LEAD_WON} AND l.lost_at IS NOT NULL)`;
const leads: InsuranceReport = {
  title: "Leads", group: "Sales pipeline", period: "fy", access: "lead",
  from: sql`leads l LEFT JOIN users ow ON ow.id = l.owner_id`,
  where: sql`TRUE`, date: LEAD_ON, dateLabel: "Added",
  owner: sql`l.owner_id`, branch: sql`l.branch_id`,
  dims: {
    owner: person("Lead owner"),
    source: { label: "Source", by: text("l.source"), words: spaced },
    status: { label: "Status", by: sql`CASE WHEN ${LEAD_WON} THEN 'converted' WHEN ${LEAD_LOST} THEN 'lost' ELSE COALESCE(NULLIF(l.pipeline_stage, ''), l.stage) END`, words: spaced },
    reason: { label: "Reason lost", by: sql`CASE WHEN ${LEAD_LOST} THEN COALESCE(NULLIF(btrim(l.lost_reason), ''), 'No reason given') END`, words: spaced },
    city: { label: "City", by: text("l.city") },
    month: month(LEAD_ON),
  },
  defaultBy: "owner",
  metrics: [
    count("leads", "Leads"),
    count("open", "Open", sql`NOT ${LEAD_WON} AND NOT ${LEAD_LOST}`),
    count("converted", "Converted", LEAD_WON),
    count("lost", "Lost", LEAD_LOST),
    rate("conversion", "Conversion", LEAD_WON),
  ],
  sort: "leads", chart: ["leads", "converted"],
  records: [
    { key: "name", label: "Lead", value: sql`l.name`, opens: "lead" },
    { key: "phone", label: "Mobile", value: sql`l.phone` },
    { key: "source", label: "Source", value: sql`l.source`, words: spaced },
    { key: "on", label: "Added", value: LEAD_ON, format: "date" },
    { key: "follow", label: "Next follow-up", value: india("l.next_follow_up_at"), format: "date" },
    { key: "owner", label: "Lead owner", value: sql`ow.name` },
  ],
};

const OPP_ON = india("o.created_at");
/** Parked ones wait under "Later", not in the step they stood at. */
const STEP = sql`CASE WHEN o.status = 'open' AND o.parked_at IS NOT NULL THEN 'later' WHEN o.status <> 'open' THEN o.status ELSE COALESCE(bi.current_stage_key, 'identified') END`;
const stepName = (v: string) => (v === "later" ? "Later" : v === "won" ? "Won" : stageName(v));
const opportunities: InsuranceReport = {
  title: "Opportunities & quotations", group: "Sales pipeline", period: "fy", access: "opportunity",
  from: sql`client_opportunities o
    JOIN investors i ON i.id = o.investor_id AND i.deleted_at IS NULL
    LEFT JOIN users ow ON ow.id = o.owner_id
    LEFT JOIN blueprint_instances bi ON bi.tenant_id = o.tenant_id AND bi.subject_type = 'opportunity' AND bi.subject_id = o.id`,
  where: sql`o.pipeline = 'insurance'`, date: OPP_ON, dateLabel: "Opened",
  owner: sql`o.owner_id`, branch: sql`i.branch_id`,
  dims: {
    step: { label: "Step", by: STEP, words: stepName },
    product: { label: "Product", by: sql`o.product`, words: productLabel },
    owner: person("Team member"),
    source: { label: "Source", by: text("o.source"), words: spaced },
    month: month(OPP_ON),
  },
  defaultBy: "step",
  metrics: [
    count("opportunities", "Opportunities"),
    count("open", "Open", sql`o.status = 'open'`),
    count("won", "Won", sql`o.status = 'won'`),
    count("lost", "Lost", sql`o.status = 'lost'`),
    rate("win_rate", "Win rate", sql`o.status = 'won'`, sql`o.status IN ('won', 'lost')`),
    total("expected", "Expected premium", sql`COALESCE(o.expected_value, 0)::numeric`),
    total("won_value", "Premium won", sql`COALESCE(o.expected_value, 0)::numeric`, sql`o.status = 'won'`),
  ],
  sort: "opportunities", chart: ["opportunities", "won"],
  records: [
    { key: "client", label: "Client", value: sql`i.name`, opens: "client" },
    { key: "product", label: "Product", value: sql`o.product`, words: productLabel, opens: "opportunity" },
    { key: "step", label: "Step", value: STEP, words: stepName },
    { key: "on", label: "Opened", value: OPP_ON, format: "date" },
    { key: "expected", label: "Expected premium", value: sql`o.expected_value`, format: "inr" },
    { key: "owner", label: "Team member", value: sql`ow.name` },
  ],
};

/* ───────────── quotes from insurers ───────────── */

/** One row per insurer asked, on the day it was asked (else the day it was listed). */
const ASKED_ON = india("COALESCE(q.asked_at, q.created_at)");
/** The stages from the client's yes to a quote onwards. */
const AFTER_CHOICE = (["ins_general", "ins_life"] as const).flatMap((j) => { const path = INSURANCE_JOURNEY_PATHS[j] as readonly string[]; return path.slice(path.indexOf(j === "ins_life" ? "li_submitted" : "gi_boe")); });
/** The client took this insurer's quote. One sent back to the quotes is not taken. */
const TAKEN = sql`lower(btrim(q.insurer)) = lower(btrim(COALESCE(o.step_details #>> '{gi_review,chosen,insurer}', o.step_details #>> '{li_quotation,chosen,insurer}')))
  AND (o.status <> 'open' OR EXISTS (SELECT 1 FROM blueprint_instances bi WHERE bi.tenant_id = o.tenant_id AND bi.subject_type = 'opportunity' AND bi.subject_id = o.id AND bi.current_stage_key IN (${inList(AFTER_CHOICE)})))`;
const REPLY: Record<string, string> = { awaited: "Waiting", quoted: "Quoted", declined: "Declined" };
const insurerQuotes: InsuranceReport = {
  title: "Insurer quotes (RFQ)", group: "Sales pipeline", flag: RFQ_FLAG, period: "fy", access: "opportunity",
  from: sql`insurance_rfq_quotes q
    JOIN insurance_rfqs r ON r.id = q.rfq_id AND r.tenant_id = q.tenant_id
    JOIN client_opportunities o ON o.id = r.opportunity_id AND o.tenant_id = r.tenant_id
    JOIN investors i ON i.id = o.investor_id AND i.deleted_at IS NULL
    LEFT JOIN users ow ON ow.id = o.owner_id`,
  // A direct quotation asked nobody.
  where: sql`NOT r.direct`, date: ASKED_ON, dateLabel: "Asked",
  owner: sql`o.owner_id`, branch: sql`i.branch_id`,
  dims: {
    insurer: { label: "Insurer", by: text("q.insurer") },
    type: { label: "Policy type", by: sql`r.policy_type`, words: typeLabel },
    reply: { label: "Reply", by: sql`q.status`, words: (v) => REPLY[v] ?? v },
    reason: { label: "Why declined", by: text("q.decline_reason") },
    owner: person("Team member"),
    month: month(ASKED_ON),
  },
  defaultBy: "insurer",
  metrics: [
    { key: "rfqs", label: "RFQs", format: "number", value: sql`COUNT(DISTINCT r.id)::int` },
    count("asked", "Asked", sql`q.asked_at IS NOT NULL`),
    count("quoted", "Quoted", sql`q.status = 'quoted'`),
    count("declined", "Declined", sql`q.status = 'declined'`),
    count("waiting", "Waiting", sql`q.status = 'awaited' AND q.asked_at IS NOT NULL`),
    rate("reply_rate", "Reply rate", sql`q.replied_at IS NOT NULL`, sql`q.asked_at IS NOT NULL`),
    { key: "reply_days", label: "Average days to reply", format: "number", value: sql`ROUND((AVG(EXTRACT(EPOCH FROM q.replied_at - q.asked_at)) FILTER (WHERE q.replied_at IS NOT NULL) / 86400)::numeric, 1)` },
    count("taken", "Chosen by client", TAKEN),
    rate("win_rate", "Win rate", TAKEN, sql`q.status = 'quoted'`),
    { key: "avg_premium", label: "Average premium", format: "inr", value: sql`ROUND(AVG(q.premium) FILTER (WHERE q.status = 'quoted'))` },
  ],
  sort: "asked", chart: ["asked", "quoted", "taken"],
  records: [
    { key: "rfq", label: "RFQ", value: sql`r.rfq_no`, opens: "opportunity" },
    { key: "client", label: "Client", value: sql`i.name`, opens: "client" },
    { key: "type", label: "Policy type", value: sql`r.policy_type`, words: typeLabel },
    { key: "insurer", label: "Insurer", value: sql`q.insurer` },
    { key: "reply", label: "Reply", value: sql`q.status`, words: (v) => REPLY[v] ?? v },
    { key: "asked", label: "Asked", value: india("q.asked_at"), format: "date" },
    { key: "replied", label: "Replied", value: india("q.replied_at"), format: "date" },
    { key: "premium", label: "Premium", value: sql`q.premium`, format: "inr" },
    { key: "owner", label: "Team member", value: sql`ow.name` },
  ],
};

/* ───────────── insurer turnaround ───────────── */

/** A moment the issuance process saved (insurance_issuance.process), as a day in India. */
const madeOn = (path: string) => sql.raw(`(CASE WHEN n.process #>> '{${path}}' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T' THEN ((n.process #>> '{${path}}')::timestamptz AT TIME ZONE 'Asia/Kolkata')::date END)`);
const SENT_ON = madeOn("sent,at"), PROPOSAL_ON = madeOn("proposals,0,at");
/** The day the client paid, not the day it was typed in. */
const PAID_ON = sql.raw(`(CASE WHEN n.process #>> '{paid,on}' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN (n.process #>> '{paid,on}')::date END)`);
/** A policy recorded on the journey itself has no file here: the day it was won stands. */
const POLICY_ON = sql`COALESCE(${madeOn("policy,at")}, CASE WHEN o.status = 'won' THEN ${india("o.won_at")} END)`;
const averageDays = (key: string, label: string, from: SQL, to: SQL): Metric => ({ key, label, format: "number", value: sql`ROUND(AVG(${to} - ${from}), 1)` });
const turnaround: InsuranceReport = {
  title: "Insurer turnaround", group: "Sales pipeline", flag: ISSUANCE_FLAG, period: "fy", access: "opportunity",
  from: sql`insurance_issuance n
    JOIN client_opportunities o ON o.id = n.opportunity_id AND o.tenant_id = n.tenant_id
    JOIN investors i ON i.id = o.investor_id AND i.deleted_at IS NULL
    LEFT JOIN insurance_rfqs r ON r.opportunity_id = o.id AND r.tenant_id = o.tenant_id
    LEFT JOIN users ow ON ow.id = o.owner_id`,
  where: sql`${SENT_ON} IS NOT NULL`, date: SENT_ON, dateLabel: "Sent to the insurer",
  owner: sql`o.owner_id`, branch: sql`i.branch_id`,
  dims: {
    insurer: { label: "Insurer", by: text("n.process->>'insurer'") },
    type: { label: "Policy type", by: sql`r.policy_type`, words: typeLabel },
    owner: person("Team member"),
    month: month(SENT_ON),
  },
  defaultBy: "insurer",
  metrics: [
    count("sent", "Sent"),
    count("issued", "Policies issued", sql`${POLICY_ON} IS NOT NULL`),
    averageDays("to_proposal", "Days to proposal", SENT_ON, PROPOSAL_ON),
    averageDays("paid_to_policy", "Days, payment to policy", PAID_ON, POLICY_ON),
    averageDays("to_policy", "Days, sent to policy", SENT_ON, POLICY_ON),
    { key: "slowest", label: "Slowest (days)", format: "number", value: sql`MAX(${POLICY_ON} - ${SENT_ON})` },
  ],
  sort: "sent", chart: ["to_proposal", "to_policy"],
  records: [
    { key: "insurer", label: "Insurer", value: sql`n.process->>'insurer'`, opens: "opportunity" },
    { key: "client", label: "Client", value: sql`i.name`, opens: "client" },
    { key: "type", label: "Policy type", value: sql`r.policy_type`, words: typeLabel },
    { key: "sent_on", label: "Sent", value: SENT_ON, format: "date" },
    { key: "proposal_on", label: "Proposal", value: PROPOSAL_ON, format: "date" },
    { key: "paid_on", label: "Paid", value: PAID_ON, format: "date" },
    { key: "policy_on", label: "Policy", value: POLICY_ON, format: "date" },
    { key: "days", label: "Days, sent to policy", value: sql`${POLICY_ON} - ${SENT_ON}`, format: "number" },
    { key: "owner", label: "Team member", value: sql`ow.name` },
  ],
};

/* ───────────── lost business ───────────── */

/** What could have been written and was not: opportunities lost, and policies that ended without a renewal. */
const LOST_ROWS = sql`(
  SELECT 'opportunity' AS kind, o.id AS opportunity_id, NULL::uuid AS policy_id, o.tenant_id, o.investor_id, o.owner_id AS owner_id,
         o.lost_reason AS reason, o.product AS product, NULL::text AS insurer, (COALESCE(o.lost_at, o.updated_at) AT TIME ZONE 'Asia/Kolkata')::date AS lost_on, COALESCE(o.expected_value, 0)::numeric AS premium
    FROM client_opportunities o WHERE o.pipeline = 'insurance' AND o.status = 'lost'
  UNION ALL
  SELECT 'renewal', NULL::uuid, p.id, p.tenant_id, p.investor_id, ${ownerSql("p", "pi", "ps")},
         CASE WHEN p.lapse_reason LIKE 'Policy period ended%' THEN 'No renewal recorded' ELSE p.lapse_reason END,
         p.policy_type, p.insurer, COALESCE(p.next_premium_due_date, (p.updated_at AT TIME ZONE 'Asia/Kolkata')::date), ${PREMIUM}
    FROM insurance_policies p LEFT JOIN investors pi ON pi.id = p.investor_id LEFT JOIN users ps ON ps.id = p.sold_by_user_id
   WHERE p.status IN ('lapsed', 'surrendered')
) x
  LEFT JOIN investors i ON i.id = x.investor_id
  LEFT JOIN users ow ON ow.id = x.owner_id`;
const lostProduct = (v: string) => { const p = productLabel(v); return p && p !== v ? p : policyTypeLabel(v); };
const lost: InsuranceReport = {
  title: "Lost business", group: "Sales pipeline", period: "fy", access: "lost",
  from: LOST_ROWS, where: sql`TRUE`, date: sql`x.lost_on`, dateLabel: "Lost on",
  owner: sql`x.owner_id`, branch: sql`i.branch_id`,
  dims: {
    reason: { label: "Reason", by: sql`COALESCE(NULLIF(btrim(x.reason), ''), 'No reason given')`, words: spaced },
    kind: { label: "Opportunity / Renewal", by: sql`x.kind`, words: spaced },
    owner: person("Team member"),
    product: { label: "Product", by: sql`x.product`, words: lostProduct },
    insurer: { label: "Insurer", by: text("x.insurer") },
    month: month(sql`x.lost_on`),
  },
  defaultBy: "reason",
  metrics: [
    count("lost", "Lost"),
    count("opportunities", "Opportunities", sql`x.kind = 'opportunity'`),
    count("renewals", "Renewals", sql`x.kind = 'renewal'`),
    total("premium", "Premium lost", sql`x.premium`),
  ],
  sort: "premium", chart: ["premium"],
  records: [
    { key: "client", label: "Client", value: sql`i.name`, opens: "client" },
    { key: "product", label: "Product", value: sql`x.product`, words: lostProduct, opens: "policy" },
    { key: "insurer", label: "Insurer", value: sql`x.insurer` },
    { key: "reason", label: "Reason", value: sql`x.reason` },
    { key: "on", label: "Lost on", value: sql`x.lost_on`, format: "date" },
    { key: "premium", label: "Premium", value: sql`x.premium`, format: "inr" },
    { key: "owner", label: "Team member", value: sql`ow.name` },
  ],
};

/* ───────────── clients ───────────── */

const CLIENT_ON = sql`COALESCE(${india("i.onboarded_at")}, ${india("i.created_at")})`;
/** Per client, so a client with ten policies is still one client. */
const CLIENT_POLICIES = sql`LEFT JOIN LATERAL (
    SELECT COUNT(*)::int AS n, COUNT(*) FILTER (WHERE q.status IN ('active', 'claim_filed', 'claim_settled'))::int AS live,
           COALESCE(SUM(q.annual_premium) FILTER (WHERE q.status IN ('active', 'claim_filed', 'claim_settled')), 0)::numeric AS premium
      FROM insurance_policies q WHERE q.tenant_id = i.tenant_id AND q.investor_id = i.id AND q.status <> 'cancelled') pol ON TRUE`;
const clients: InsuranceReport = {
  title: "Clients", group: "Service", period: "all", access: "client",
  from: sql`investors i LEFT JOIN users ow ON ow.id = i.rm_id ${CLIENT_POLICIES}`,
  where: sql`i.deleted_at IS NULL`, date: CLIENT_ON, dateLabel: "Client since",
  owner: sql`i.rm_id`, branch: sql`i.branch_id`,
  dims: {
    owner: person("RM"),
    status: { label: "Client status", by: sql`i.status`, words: spaced },
    category: { label: "Client category", by: text("i.client_category"), words: spaced },
    city: { label: "City", by: text("i.address->>'city'") },
    month: month(CLIENT_ON),
  },
  defaultBy: "owner",
  metrics: [
    count("clients", "Clients"),
    count("insured", "With a live policy", sql`pol.live > 0`),
    { key: "policies", label: "Policies", format: "number", value: sql`COALESCE(SUM(pol.n), 0)::int` },
    { key: "live", label: "Live policies", format: "number", value: sql`COALESCE(SUM(pol.live), 0)::int` },
    total("premium", "Live premium", sql`pol.premium`),
  ],
  sort: "premium", chart: ["premium"],
  records: [
    { key: "client", label: "Client", value: sql`i.name`, opens: "client" },
    { key: "phone", label: "Mobile", value: sql`i.phone` },
    { key: "city", label: "City", value: sql`i.address->>'city'` },
    { key: "since", label: "Client since", value: CLIENT_ON, format: "date" },
    { key: "policies", label: "Policies", value: sql`pol.n`, format: "number" },
    { key: "live", label: "Live", value: sql`pol.live`, format: "number" },
    { key: "premium", label: "Live premium", value: sql`pol.premium`, format: "inr" },
    { key: "owner", label: "RM", value: sql`ow.name` },
  ],
};

/* ───────────── the team's own work ───────────── */

/** These four count the insurance team's people only. */
const ON_THE_TEAM = sql`'insurance_team' = ANY(ow.roles)`;

const MEETING_ON = india("m.meeting_date");
const meetings: InsuranceReport = {
  title: "Meetings", group: "Team", period: "whole_month", access: "meeting",
  from: sql`review_meetings m LEFT JOIN users ow ON ow.id = m.rm_id LEFT JOIN investors i ON i.id = m.investor_id LEFT JOIN leads l ON l.id = m.lead_id`,
  where: ON_THE_TEAM, date: MEETING_ON, dateLabel: "Meeting date",
  owner: sql`m.rm_id`, branch: sql`ow.branch_id`,
  dims: {
    owner: person("Team member"),
    status: { label: "Status", by: sql`m.status`, words: spaced },
    type: { label: "Type", by: text("m.meeting_type"), words: spaced },
    mode: { label: "Mode", by: text("m.meeting_mode"), words: spaced },
    month: month(MEETING_ON),
  },
  defaultBy: "owner",
  metrics: [
    count("meetings", "Meetings"),
    count("completed", "Completed", sql`m.status = 'completed'`),
    count("upcoming", "Scheduled", sql`m.status IN ('scheduled', 'confirmed', 'in_progress', 'rescheduled')`),
    count("missed", "Cancelled / No show", sql`m.status IN ('cancelled', 'no_show')`),
  ],
  sort: "meetings", chart: ["meetings", "completed"],
  records: [
    { key: "with", label: "With", value: sql`COALESCE(i.name, l.name, m.with_name, m.subject, 'Meeting')`, opens: "meeting" },
    { key: "on", label: "Date", value: MEETING_ON, format: "date" },
    { key: "type", label: "Type", value: sql`m.meeting_type`, words: spaced },
    { key: "status", label: "Status", value: sql`m.status`, words: spaced },
    { key: "owner", label: "Team member", value: sql`ow.name` },
  ],
};

const TASK_ON = sql`COALESCE(${india("t.due_at")}, ${india("t.created_at")})`;
const TASK_CLOSED = sql`t.status IN ('completed', 'cancelled')`;
const TASK_LATE = sql`(NOT ${TASK_CLOSED} AND t.due_at < now())`;
const tasks: InsuranceReport = {
  title: "Tasks", group: "Team", period: "whole_month", access: "task",
  from: sql`tasks t LEFT JOIN users ow ON ow.id = t.assignee_id LEFT JOIN users cb ON cb.id = t.created_by_id`,
  where: sql`t.deleted_at IS NULL AND ${ON_THE_TEAM}`, date: TASK_ON, dateLabel: "Due",
  owner: sql`t.assignee_id`, branch: sql`ow.branch_id`,
  dims: {
    owner: person("Assigned to"),
    by: person("Given by", "cb"),
    status: { label: "Status", by: sql`t.status`, words: spaced },
    priority: { label: "Priority", by: sql`t.priority`, words: spaced },
    type: { label: "Type", by: text("t.type"), words: spaced },
    month: month(TASK_ON),
  },
  defaultBy: "owner",
  metrics: [
    count("tasks", "Tasks"),
    count("done", "Done", sql`t.status = 'completed'`),
    count("open", "Open", sql`NOT ${TASK_CLOSED}`),
    count("overdue", "Overdue", TASK_LATE),
    rate("completion", "Completion", sql`t.status = 'completed'`),
  ],
  sort: "tasks", chart: ["tasks", "done"],
  records: [
    { key: "title", label: "Task", value: sql`t.title`, opens: "task" },
    { key: "on", label: "Due", value: TASK_ON, format: "date" },
    { key: "priority", label: "Priority", value: sql`t.priority`, words: spaced },
    { key: "status", label: "Status", value: sql`t.status`, words: spaced },
    { key: "owner", label: "Assigned to", value: sql`ow.name` },
  ],
};

const attendance: InsuranceReport = {
  title: "Attendance", group: "Team", period: "month", access: "staff", cap: "attendance.report.download",
  from: sql`attendance a JOIN users ow ON ow.id = a.employee_user_id`,
  where: ON_THE_TEAM, date: sql`a.attendance_date`, dateLabel: "Date",
  owner: sql`a.employee_user_id`, branch: sql`ow.branch_id`,
  dims: { owner: person("Person"), status: { label: "Status", by: sql`a.status`, words: spaced }, month: month(sql`a.attendance_date`) },
  defaultBy: "owner",
  metrics: [
    count("days", "Days recorded"),
    count("present", "Came in", sql`a.clock_in_at IS NOT NULL`),
    count("leave", "On leave", sql`a.status = 'on_leave'`),
    count("absent", "Absent", sql`a.status = 'absent'`),
    { key: "hours", label: "Hours worked", format: "number", value: sql`ROUND(COALESCE(SUM(a.total_minutes), 0) / 60.0, 1)` },
    { key: "avg_hours", label: "Avg hours a day", format: "number", value: sql`ROUND(AVG(NULLIF(a.total_minutes, 0)) / 60.0, 1)` },
  ],
  sort: "days", chart: ["hours"],
  records: [
    { key: "owner", label: "Person", value: sql`ow.name` },
    { key: "on", label: "Date", value: sql`a.attendance_date`, format: "date" },
    { key: "status", label: "Status", value: sql`a.status`, words: spaced },
    { key: "in", label: "In", value: sql`to_char(a.clock_in_at AT TIME ZONE 'Asia/Kolkata', 'HH12:MI AM')` },
    { key: "out", label: "Out", value: sql`to_char(a.clock_out_at AT TIME ZONE 'Asia/Kolkata', 'HH12:MI AM')` },
  ],
};

const leave: InsuranceReport = {
  title: "Leave", group: "Team", period: "fy", access: "staff", cap: "attendance.report.download",
  from: sql`leave_applications v JOIN users ow ON ow.id = v.employee_user_id`,
  where: ON_THE_TEAM, date: sql`v.from_date`, dateLabel: "From",
  owner: sql`v.employee_user_id`, branch: sql`ow.branch_id`,
  dims: { owner: person("Person"), type: { label: "Type of leave", by: text("v.leave_type"), words: spaced }, status: { label: "Status", by: sql`v.status`, words: spaced }, month: month(sql`v.from_date`) },
  defaultBy: "owner",
  metrics: [
    count("requests", "Requests"),
    { key: "days", label: "Days asked", format: "number", value: sql`COALESCE(SUM(v.no_of_days), 0)` },
    { key: "approved_days", label: "Days approved", format: "number", value: sql`COALESCE(SUM(v.no_of_days) FILTER (WHERE v.status = 'approved'), 0)`, only: sql`v.status = 'approved'` },
    count("pending", "Waiting", sql`v.status = 'requested'`),
  ],
  sort: "days", chart: ["days", "approved_days"],
  records: [
    { key: "owner", label: "Person", value: sql`ow.name` },
    { key: "type", label: "Type", value: sql`v.leave_type`, words: spaced },
    { key: "from", label: "From", value: sql`v.from_date`, format: "date" },
    { key: "to", label: "To", value: sql`v.to_date`, format: "date" },
    { key: "days", label: "Days", value: sql`v.no_of_days`, format: "number" },
    { key: "status", label: "Status", value: sql`v.status`, words: spaced },
  ],
};

export const INSURANCE_REPORTS: Record<string, InsuranceReport> = {
  business: businessReport("Business"),
  "new-business": businessReport("New business", "new"),
  "renewal-business": businessReport("Renewal business", "renewal"),
  commission,
  leads,
  opportunities,
  "insurer-quotes": insurerQuotes,
  "insurer-turnaround": turnaround,
  "lost-business": lost,
  renewals,
  claims,
  clients,
  meetings,
  tasks,
  attendance,
  leave,
};
export const REPORT_GROUPS = ["Business", "Sales pipeline", "Service", "Team"] as const;
