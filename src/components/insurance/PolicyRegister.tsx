/**
 * The policy register: Life Insurance (/dashboard/insurance/life), General
 * Insurance (/dashboard/insurance/general), and the combined register the two
 * add up to (/dashboard/insurance), which the dashboards' links open.
 *
 * A firm with one policy list (lib/insurance/one-policy-list.ts) has only the
 * combined register: the side is a chip there (?segment=), beside the lines.
 */
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { ClientFilterNote, clientFilterId } from "@/components/investors/ClientFilterNote";
import { ExportButton } from "@/components/export/ExportButton";
import Link from "next/link";
import { sql } from "drizzle-orm";
import {
  Plus,
  Shield,
  Heart,
  Car,
  Plane,
  Home,
  Activity,
  FileUp,
  LayoutGrid,
  List,
} from "lucide-react";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { loadTenantLicense } from "@/lib/auth/license";
import { INSURANCE_FOLDER_FLAG, INSURANCE_TYPE_CHIPS_FLAG } from "@/lib/nav/insurance-folder";
import { can, require as requireCap } from "@/lib/auth/rbac";
import { formatMoney } from "@/lib/format";
import { formatDate, formatINR } from "@/lib/utils";
import { RowActions } from "@/components/common/RowActions";
import { CompactFilterBar } from "@/components/common/CompactFilterBar";
import { CustomViews } from "@/components/common/CustomViews";
import { AdvancedFilterButton } from "@/components/filter/AdvancedFilterButton";
import { ADVANCED_FILTER_PARAM, decodeAdvancedFilter } from "@/lib/filter/url-ast";
import { astExistsCondition } from "@/lib/filter/embed";
import { loadAdvancedFilterOptions } from "@/lib/filter/options";
import { Avatar } from "@/components/ui/Avatar";
import { Pager } from "@/components/common/Pager";
import { rowsPerPage } from "@/lib/list-rows/server";
import { PolicySelection, Tick, TickAll } from "@/components/insurance/policy-care/BulkOwner";
import { PolicyBoard } from "@/components/insurance/policy-care/PolicyBoard";
import { POLICY_CARE_FLAG, productOf, PRODUCTS, saysNo } from "@/lib/insurance/policy-care/core";
import { policyOwners, setsOwner } from "@/lib/insurance/policy-care/service";
import { StatusChips, type StatusChip as FilterChip } from "@/components/common/StatusChips";
import { StatusChip, type Tone } from "@/components/common/StatusChip";
import { ModuleTabs } from "@/components/common/ModuleTabs";
import { insuranceTabs, parseSegment, registerHref, SEGMENT_LABEL, segmentOfType, typesOfSegment, withSegment, type Segment } from "@/lib/insurance/segment";
import { segmentTypeSql } from "@/lib/insurance/segment-sql";
import { lineChips, lineOfType, parseLine, policyLineSql } from "@/lib/insurance/line-filter";
import { INSURANCE_DESK_FLAG } from "@/lib/auth/insurance-desk";
import { timeRangeCond, dateRangeFilter } from "@/lib/filters/date-range";
import {
  branchSql, bookedOnSql, inList, LINE_LABEL, natureSql, ownerSql, POLICY_TYPE_LABEL, PRODUCT_GROUPS, STATUS_IN_FORCE, typesOfGroups, typesOfLine,
  STATUS_ISSUED_EXCLUDED,
  POLICY_STATUS_LABEL,
} from "@/lib/insurance/book";
import { seesWholeInsuranceBook } from "@/lib/dashboard/insurance/access";
import { insuranceClientScopeSql } from "@/lib/insurance/register-access";
import { eachPeriod, installmentOf } from "@/lib/insurance/premium";
import { cleanIds, clientRecordWhere, hasClientFilter, listClientScope, uuidList } from "@/lib/metrics";
import { staffLine, worksOnType } from "@/lib/insurance/staff-line";

// The policy form's labels, commercial lines included (lib/insurance/book.ts).
const TYPE_LABEL: Record<string, string> = POLICY_TYPE_LABEL;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISSUED_STATUSES = ["active", "lapsed", "matured", "surrendered", "claim_filed", "claim_settled"];
const GAP_LABEL: Record<string, string> = {
  cat: "client category missing", due: "renewal date missing", type: "policy type not recognised", insurer: "insurer missing",
  premium: "premium missing", number: "policy number missing", owner: "owner missing", branch: "branch missing", contact: "client contact missing",
};

/** "renewal due 1 Oct 2026 – 7 Oct 2026", "… on or before 28 Sept 2026", "… from 1 Oct 2026". */
function dateSpan(what: string, from: string | null, to: string | null): string | null {
  if (from && to) return from === to ? `${what} ${formatDate(from)}` : `${what} ${formatDate(from)} – ${formatDate(to)}`;
  if (to) return `${what} on or before ${formatDate(to)}`;
  if (from) return `${what} from ${formatDate(from)}`;
  return null;
}

const TYPE_ICON: Record<string, any> = {
  term: Shield,
  ulip: Activity,
  endowment: Activity,
  money_back: Activity,
  health: Heart,
  critical_illness: Heart,
  personal_accident: Heart,
  motor: Car,
  travel: Plane,
  home: Home,
  life_other: Shield,
  general_other: Shield,
};

const STATUS_TONE: Record<string, Tone> = {
  proposed: "info",
  in_underwriting: "warning",
  active: "success",
  lapsed: "danger",
  matured: "neutral",
  surrendered: "neutral",
  cancelled: "neutral",
  claim_filed: "warning",
  claim_settled: "info",
};

/** The board's columns, in the order a policy goes through them, and how many cards each shows. */
const BOARD_STATUSES = ["proposed", "in_underwriting", "active", "claim_filed", "claim_settled", "lapsed", "matured", "surrendered", "cancelled"];
const BOARD_CARDS = 40;

export async function PolicyRegister({
  sp,
  segment,
}: {
  sp: Record<string, string | undefined>;
  /** Life, General, or null for the combined register. */
  segment: Segment | null;
}) {
  const session = await requireSession();
  // Someone on one insurance line sees that line only, so there is no line to choose.
  const own = staffLine(session);
  // The Insurance folder names this page "Insurance Policies" in the menu.
  const license = await loadTenantLicense(session.tenantId, session.roles);
  const insuranceFolder = license.featureFlags?.[INSURANCE_FOLDER_FLAG] === true;
  // Type chips above the list (Investment Options, 2026-11-30): Health, Motor, Term …
  const typeChipsOn = license.featureFlags?.[INSURANCE_TYPE_CHIPS_FLAG] === true;
  // One list for every policy: chips for Life / General and for the two lines.
  const oneList = license.featureFlags?.[INSURANCE_DESK_FLAG] === true && !segment;
  // Product names, the owner, totals and what is not renewing here (lib/insurance/policy-care).
  const care = license.featureFlags?.[POLICY_CARE_FLAG] === true;
  const products = care ? (sp.prod ?? "").split(",").filter((v) => PRODUCTS.some((x) => x.label === v)) : [];
  const keep = care && ["renews", "not_renewed", "not_with_us"].includes(sp.keep ?? "") ? sp.keep! : null;
  // The side the rows are on: the page's own, or the chip chosen on the one list.
  const side = segment ?? (oneList ? parseSegment(sp.segment) : null);
  // Policies carry nominee PII, client PAN, premium + commission — require the
  // view capability (the page had NO gate) and scope non-managers to their own
  // book (a client they manage OR a policy they sold).
  requireCap(session.roles, "insurance.view", session.permissions);
  // The insurance register's "manager" — plus insurance.view.all, the Insurance
  // Head's grant, so the command centre's drill-downs open onto the same rows.
  const seesAll = seesWholeInsuranceBook(session);
  const basePath = registerHref(segment);
  // What differs by side. The combined register keeps the Life wording.
  const general = side === "general";
  const sumLabel = general ? "Sum insured" : "Sum assured";
  const endLabel = general ? "Expiry" : "Maturity";
  const dueLabel = general ? "Renewal due" : "Next due";
  const typeOptions = Object.entries(POLICY_TYPE_LABEL)
    .filter(([value]) => (!side || segmentOfType(value) === side) && worksOnType(session, value))
    .map(([value, label]) => ({ value, label }));
  const groupOptions = PRODUCT_GROUPS
    .filter((g) => (!side || segmentOfType(g.types[0]) === side) && worksOnType(session, g.types[0]))
    .map((g) => ({ value: g.key, label: g.label }));
  const q = (sp.q ?? "").trim();
  const typeFilter = (sp.type ?? "").split(",").filter(Boolean);
  // "issued" is the command centre's set: not proposed / in underwriting / cancelled.
  const statusFilter = [...new Set((sp.status ?? "").split(",").filter(Boolean).flatMap((v) => (v === "issued" ? ISSUED_STATUSES : [v])))];
  // Drill-down params from the Insurance Business Command Centre — the same
  // definitions (lib/insurance/book.ts), so the rows are the tile's rows.
  const cc = {
    line: own ? null : parseLine(sp.line),
    groups: (sp.grp ?? "").split(",").filter((g) => PRODUCT_GROUPS.some((x) => x.key === g)),
    nature: sp.nature === "new" || sp.nature === "renewal" ? sp.nature : null,
    // branch / owner — one id or several, comma-separated: the system
    // dashboard's links send its whole RM / branch filter (lib/metrics
    // policyWhere reads a list).
    branch: (sp.branch ?? "").split(",").filter((v) => UUID.test(v)),
    owner: (sp.owner ?? "").split(",").filter((v) => UUID.test(v)),
    insurer: (sp.insurer ?? "").trim().slice(0, 120) || null,
    cats: (sp.cat ?? "").split(",").filter((c) => ["A", "B", "C", "D", "none"].includes(c)),
    mf: sp.mf === "yes" || sp.mf === "no" ? sp.mf : null,
    bookedFrom: ISO.test(sp.booked_from ?? "") ? sp.booked_from! : null,
    bookedTo: ISO.test(sp.booked_to ?? "") ? sp.booked_to! : null,
    dueFrom: ISO.test(sp.due_from ?? "") ? sp.due_from! : null,
    dueTo: ISO.test(sp.due_to ?? "") ? sp.due_to! : null,
    gap: sp.gap && GAP_LABEL[sp.gap] ? sp.gap : null,
    // The Insurance dashboard's client type, lead source, industry and loss reason (its polWhere).
    ctype: ["corporate", "individual", "family", "head", "member"].includes(sp.ctype ?? "") ? sp.ctype! : null,
    source: (sp.lsrc ?? "").trim().slice(0, 80) || null,
    industry: (sp.ind ?? "").trim().slice(0, 120) || null,
    loss: (sp.loss ?? "").trim().slice(0, 200) || null,
  };
  const ccActive = !!(cc.line || cc.groups.length || cc.nature || cc.branch.length || cc.owner.length || cc.insurer || cc.cats.length || cc.mf
    || cc.bookedFrom || cc.bookedTo || cc.dueFrom || cc.dueTo || cc.gap || cc.ctype || cc.source || cc.industry || cc.loss);
  // A line alone is already said by its chip on the one list.
  const ccOnlyLine = !!cc.line && !(cc.groups.length || cc.nature || cc.branch.length || cc.owner.length || cc.insurer || cc.cats.length || cc.mf
    || cc.bookedFrom || cc.bookedTo || cc.dueFrom || cc.dueTo || cc.gap || cc.ctype || cc.source || cc.industry || cc.loss);
  // The Owner Dashboard's client filters, on the policy's client. `segment`
  // is Life / General here, so segment and category have names of their own.
  const clientScope = listClientScope(session.tenantId, sp, { rm: "crm", branch: "cbranch", segment: "cseg", category: "ccat" });
  const freqFilter = (sp.frequency ?? "").split(",").filter(Boolean);
  // Ranges from the Filters panel: maturity date, sum assured, annual premium (₹).
  const maturityFrom = ISO.test(sp.maturity_from ?? "") ? sp.maturity_from! : null;
  const maturityTo = ISO.test(sp.maturity_to ?? "") ? sp.maturity_to! : null;
  const num = (v: string | undefined) => (v && Number.isFinite(Number(v)) ? Number(v) : null);
  const sa = { min: num(sp.sa_min), max: num(sp.sa_max) };
  const prem = { min: num(sp.prem_min), max: num(sp.prem_max) };
  const dueSoonOnly = sp.due === "1";
  const PAGE_SIZE = await rowsPerPage("policies", 50);
  const page = Math.max(1, parseInt(sp.page ?? "1", 10) || 1);
  const board = care && sp.view === "board";

  const data = await withTenant(session.tenantId, async (tx) => {
    // The firm's own policies (explicit tenant: a superuser connection bypasses
    // RLS), never one of a client in the Trash — lib/metrics policyWhere, so
    // the register holds the policies every dashboard count is taken over.
    const filters: any[] = [sql`p.tenant_id = ${session.tenantId}::uuid`, sql`(i.id IS NULL OR i.deleted_at IS NULL)`];
    filters.push(segmentTypeSql(sql`p.policy_type`, side));
    // Owner slice for non-managers. The joined queries (rows/count) reference
    // the investor alias `i`; the bare aggregates (stats/statusCounts) use a
    // sub-select on investor_id.
    if (!seesAll) filters.push(sql`(p.sold_by_user_id = ${session.userId}::uuid OR i.rm_id = ${session.userId}::uuid)`);
    // And only policies whose client is in the viewer's client scope (firm
    // switch / customised "assigned only" / branch lock).
    filters.push(await insuranceClientScopeSql(tx, session, sql`p.investor_id`, sql`p.policy_type`));
    const bareClientScope = await insuranceClientScopeSql(tx, session, sql`insurance_policies.investor_id`, sql`insurance_policies.policy_type`);
    // The same book for the headline stats and the status chips, so "All" is
    // the unfiltered list's row count.
    const bareScope = sql` WHERE tenant_id = ${session.tenantId}::uuid
        AND investor_id NOT IN (SELECT id FROM investors WHERE tenant_id = ${session.tenantId}::uuid AND deleted_at IS NOT NULL)${
          seesAll
            ? sql``
            : sql` AND (sold_by_user_id = ${session.userId}::uuid OR investor_id IN (SELECT id FROM investors WHERE rm_id = ${session.userId}::uuid))`
        } AND ${bareClientScope} AND ${segmentTypeSql(sql`policy_type`, segment)}`;
    // One client's policies (the client page's Related List links here). Only narrows.
    if (sp.investor && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(sp.investor)) filters.push(sql`p.investor_id = ${sp.investor}::uuid`);
    if (q) {
      filters.push(
        sql`(p.policy_number ILIKE ${`%${q}%`} OR p.plan_name ILIKE ${`%${q}%`} OR p.insurer ILIKE ${`%${q}%`} OR i.name ILIKE ${`%${q}%`}
             OR p.details->>'vehicleRegNo' ILIKE ${`%${q}%`})`
      );
    }
    if (typeFilter.length) {
      filters.push(
        sql`p.policy_type IN (${sql.join(typeFilter.map((v) => sql`${v}`), sql`, `)})`
      );
    }
    if (statusFilter.length) {
      filters.push(
        sql`p.status IN (${sql.join(statusFilter.map((v) => sql`${v}`), sql`, `)})`
      );
    }
    if (products.length) {
      const names = products.map((v) => v.toLowerCase());
      // A policy with no name of its own goes by its type's.
      const types = [...new Set(PRODUCTS.map((x) => x.type))].filter((t) => products.includes(productOf(t, null)));
      filters.push(sql`(lower(btrim(p.details->>'product')) IN (${inList(names)})${types.length ? sql` OR (NULLIF(btrim(p.details->>'product'), '') IS NULL AND p.policy_type IN (${inList(types)}))` : sql``})`);
    }
    if (keep === "renews") filters.push(sql`p.renews_here`);
    if (keep === "not_renewed") filters.push(sql`p.renewal_outcome IS NOT NULL`);
    if (keep === "not_with_us") filters.push(sql`lower(btrim(p.details->>'withUs')) IN ('no', 'false')`);
    if (freqFilter.length) {
      filters.push(
        sql`p.premium_frequency IN (${sql.join(freqFilter.map((v) => sql`${v}`), sql`, `)})`
      );
    }
    if (dueSoonOnly) {
      filters.push(
        sql`(p.status IN (${inList(STATUS_IN_FORCE)}) AND p.renews_here AND p.next_premium_due_date IS NOT NULL AND p.next_premium_due_date <= current_date + interval '30 days' AND p.next_premium_due_date >= current_date)`
      );
    }
    const dr = timeRangeCond(sp, "created", "p.created_at");
    if (dr) filters.push(dr);
    if (maturityFrom) filters.push(sql`p.maturity_date >= ${maturityFrom}::date`);
    if (maturityTo) filters.push(sql`p.maturity_date <= ${maturityTo}::date`);
    if (sa.min != null) filters.push(sql`p.sum_assured::numeric >= ${sa.min}`);
    if (sa.max != null) filters.push(sql`p.sum_assured::numeric < ${sa.max}`);
    if (prem.min != null) filters.push(sql`p.annual_premium::numeric >= ${prem.min}`);
    if (prem.max != null) filters.push(sql`p.annual_premium::numeric < ${prem.max}`);
    if (hasClientFilter(clientScope) || sp.crm || sp.cbranch) filters.push(sql`i.id IS NOT NULL AND ${clientRecordWhere(clientScope, "i")}`);
    if (ccActive) {
      filters.push(sql`i.deleted_at IS NULL`);
      if (cc.line) filters.push(sql`p.policy_type IN (${inList(typesOfLine(cc.line))})`);
      if (cc.groups.length) filters.push(sql`p.policy_type IN (${inList(typesOfGroups(cc.groups))})`);
      if (cc.nature) filters.push(sql`${natureSql("p")} = ${cc.nature}`);
      // branch = the client's branch, else the one the policy was keyed in;
      // owner = the business owner (the seller when they sell, else the
      // client's RM) — lib/insurance/book.ts, as the dashboards attribute them.
      if (cc.branch.length) filters.push(sql`${branchSql("p", "i")} IN (${uuidList(cc.branch)})`);
      if (cc.owner.length) filters.push(sql`${ownerSql("p", "i", "su")} IN (${uuidList(cc.owner)})`);
      if (cc.insurer) filters.push(sql`lower(btrim(p.insurer)) = ${cc.insurer.toLowerCase()}`);
      if (cc.cats.length) {
        const letters = cc.cats.filter((c) => c !== "none");
        filters.push(sql`(${letters.length ? sql`upper(btrim(COALESCE(i.client_category, ''))) IN (${inList(letters)})` : sql`FALSE`}
                         ${cc.cats.includes("none") ? sql`OR COALESCE(btrim(i.client_category), '') = ''` : sql``})`);
      }
      if (cc.ctype) {
        const corporate = sql`i.investor_category IN ('corporate', 'company', 'llp', 'partnership', 'aop_boi')`;
        const head = sql`i.id IN (SELECT f.primary_investor_id FROM families f WHERE f.tenant_id = ${session.tenantId}::uuid AND f.primary_investor_id IS NOT NULL)`;
        const kind = sql`CASE WHEN ${corporate} THEN 'corporate' WHEN ${head} THEN 'head' WHEN i.family_id IS NOT NULL THEN 'member' ELSE 'individual' END`;
        filters.push(cc.ctype === "family" ? sql`${kind} IN ('head', 'member')` : sql`${kind} = ${cc.ctype}`);
      }
      if (cc.source) {
        const src = sql`(SELECT l.source FROM leads l WHERE l.tenant_id = ${session.tenantId}::uuid AND l.converted_investor_id = i.id
                          ORDER BY l.converted_at DESC NULLS LAST LIMIT 1)`;
        filters.push(cc.source === "none" ? sql`${src} IS NULL` : sql`${src} = ${cc.source}`);
      }
      if (cc.industry) filters.push(cc.industry === "none" ? sql`NULLIF(btrim(i.occupation), '') IS NULL` : sql`lower(btrim(i.occupation)) = ${cc.industry.toLowerCase()}`);
      if (cc.loss) filters.push(cc.loss === "none" ? sql`NULLIF(btrim(p.lapse_reason), '') IS NULL` : sql`lower(btrim(p.lapse_reason)) = ${cc.loss.toLowerCase()}`);
      if (cc.mf === "yes") filters.push(sql`COALESCE(i.aum, 0)::numeric > 0`);
      if (cc.mf === "no") filters.push(sql`COALESCE(i.aum, 0)::numeric = 0`);
      if (cc.bookedFrom) filters.push(sql`${bookedOnSql("p")} >= ${cc.bookedFrom}::date`);
      if (cc.bookedTo) filters.push(sql`${bookedOnSql("p")} <= ${cc.bookedTo}::date`);
      // Booked means issued: the Premium booked card counts only policies not
      // proposed, in underwriting or cancelled (lib/metrics/insurance.ts).
      if (cc.bookedFrom || cc.bookedTo) filters.push(sql`p.status NOT IN (${inList(STATUS_ISSUED_EXCLUDED)})`);
      // Renewals due are in-force policies (lib/metrics getRenewalsDue) unless
      // the link names its statuses, as the Insurance dashboard's do.
      if ((cc.dueFrom || cc.dueTo) && !statusFilter.length) filters.push(sql`p.status IN (${inList(STATUS_IN_FORCE)})`);
      if (cc.dueFrom || cc.dueTo) filters.push(sql`p.premium_frequency <> 'single' AND p.renews_here AND p.next_premium_due_date IS NOT NULL`);
      if (cc.dueFrom) filters.push(sql`p.next_premium_due_date >= ${cc.dueFrom}::date`);
      if (cc.dueTo) filters.push(sql`p.next_premium_due_date <= ${cc.dueTo}::date`);
      const inForce = sql`p.status IN (${inList(STATUS_IN_FORCE)})`;
      const known = PRODUCT_GROUPS.flatMap((g) => [...g.types]);
      switch (cc.gap) {
        case "cat": filters.push(sql`COALESCE(btrim(i.client_category), '') = ''`); break;
        case "due": filters.push(sql`${inForce} AND p.premium_frequency <> 'single' AND p.next_premium_due_date IS NULL`); break;
        case "type": filters.push(sql`(p.policy_type IS NULL OR p.policy_type NOT IN (${inList(known)}))`); break;
        case "insurer": filters.push(sql`NULLIF(btrim(p.insurer), '') IS NULL`); break;
        case "premium": filters.push(sql`(p.annual_premium IS NULL OR p.annual_premium = 0)`); break;
        case "number": filters.push(sql`${inForce} AND NULLIF(btrim(p.policy_number), '') IS NULL`); break;
        case "owner": filters.push(sql`${ownerSql("p", "i", "su")} IS NULL`); break;
        case "branch": filters.push(sql`${branchSql("p", "i")} IS NULL`); break;
        case "contact": filters.push(sql`NULLIF(btrim(COALESCE(i.phone, '')), '') IS NULL AND NULLIF(btrim(COALESCE(i.email, '')), '') IS NULL`); break;
      }
    }
    // The "Advanced filter" popup (AdvancedFilterButton).
    const advancedFilter = decodeAdvancedFilter(sp[ADVANCED_FILTER_PARAM]);
    if (advancedFilter) filters.push(astExistsCondition(advancedFilter, "insurance", sql`p.id`));
    const whereSql = filters.length ? sql` WHERE ${sql.join(filters, sql` AND `)}` : sql``;

    const rows = await tx.execute(sql`
      SELECT p.id, p.policy_number, p.insurer, p.plan_name, p.policy_type,
             p.sum_assured::numeric AS sum_assured,
             p.annual_premium::numeric AS annual_premium,
             p.premium_frequency, p.policy_term_years,
             p.policy_start_date, p.maturity_date,
             p.next_premium_due_date, p.status,
             p.nominee_name, p.nominee_relation,
             p.lives_covered,
             i.name AS investor_name, i.pan AS investor_pan,
             i.id AS investor_id, i.avatar_url AS investor_avatar_url,
             p.created_at, p.renews_here, p.renewal_outcome, p.details->>'product' AS product, p.details->>'withUs' AS with_us, p.details->>'vehicleRegNo' AS vehicle,
             ${care ? sql`(SELECT ow.name FROM users ow WHERE ow.id = ${ownerSql("p", "i", "su")})` : sql`NULL::text`} AS owner_name
      FROM insurance_policies p
      LEFT JOIN investors i ON i.id = p.investor_id
      LEFT JOIN users su ON su.id = p.sold_by_user_id
      ${whereSql}
      ORDER BY p.created_at DESC, p.id DESC
      LIMIT ${PAGE_SIZE} OFFSET ${(page - 1) * PAGE_SIZE}
    `);
    // True count of the filtered set (drives the pager + accurate header count).
    const filtered = await tx.execute(sql`
      SELECT COUNT(*)::int AS c${care ? sql`, COUNT(*) FILTER (WHERE p.status IN (${inList(STATUS_IN_FORCE)}))::int AS in_force,
             COALESCE(SUM(p.sum_assured::numeric) FILTER (WHERE p.status IN (${inList(STATUS_IN_FORCE)})), 0)::numeric AS sum_in_force,
             COALESCE(SUM(p.annual_premium::numeric) FILTER (WHERE p.status IN (${inList(STATUS_IN_FORCE)})), 0)::numeric AS premium_in_force,
             COUNT(*) FILTER (WHERE p.status IN (${inList(STATUS_IN_FORCE)}) AND p.renews_here
                                AND p.next_premium_due_date BETWEEN current_date AND current_date + 30)::int AS due30` : sql``}
      FROM insurance_policies p
      LEFT JOIN investors i ON i.id = p.investor_id
      LEFT JOIN users su ON su.id = p.sold_by_user_id
      ${whereSql}
    `);
    // The board: how many each status has, and the latest of each.
    const onBoard = !board ? null : await tx.execute(sql`
      SELECT * FROM (
        SELECT p.id, p.status, p.policy_number, p.insurer, p.policy_type, p.annual_premium::float8 AS premium, p.next_premium_due_date::text AS due, i.name AS client, p.details->>'product' AS product,
               (SELECT ow.name FROM users ow WHERE ow.id = ${ownerSql("p", "i", "su")}) AS owner,
               COUNT(*) OVER (PARTITION BY p.status)::int AS n, ROW_NUMBER() OVER (PARTITION BY p.status ORDER BY p.created_at DESC, p.id DESC) AS k
          FROM insurance_policies p LEFT JOIN investors i ON i.id = p.investor_id LEFT JOIN users su ON su.id = p.sold_by_user_id
          ${whereSql}) x
       WHERE k <= ${BOARD_CARDS}::int ORDER BY k`);
    const stats = await tx.execute(sql`
      SELECT
        COUNT(*) FILTER (WHERE status = 'active')::int AS active_count,
        COALESCE(
          SUM(sum_assured::numeric) FILTER (WHERE status = 'active'), 0
        )::numeric AS total_sum_assured,
        COALESCE(
          SUM(annual_premium::numeric) FILTER (WHERE status = 'active'), 0
        )::numeric AS annual_premium_book,
        COUNT(*) FILTER (
          WHERE status = 'active'
            AND next_premium_due_date IS NOT NULL
            AND next_premium_due_date <= current_date + interval '30 days'
            AND next_premium_due_date >= current_date
        )::int AS due_30d,
        COUNT(*) FILTER (WHERE status = 'lapsed')::int AS lapsed_count,
        COUNT(*) FILTER (WHERE policy_type = 'health')::int AS health_count,
        COUNT(*) FILTER (
          WHERE policy_type IN ('term', 'ulip', 'endowment', 'money_back', 'life_other')
        )::int AS life_count
      FROM insurance_policies${bareScope}
    `);
    // On the one list the status chips count the side and the line chosen.
    const chosen = oneList ? sql` AND ${segmentTypeSql(sql`policy_type`, side)} AND ${policyLineSql(sql`policy_type`, cc.line)}` : sql``;
    const statusCounts = await tx.execute(sql`
      SELECT status, COUNT(*)::int AS c FROM insurance_policies${bareScope}${chosen} GROUP BY status
    `);
    // Every chip about the kind of policy counts from this, over the whole book.
    const typeCounts = typeChipsOn || oneList
      ? ((await tx.execute(sql`
          SELECT COALESCE(policy_type, '') AS t, COUNT(*)::int AS c FROM insurance_policies${bareScope} GROUP BY 1
        `)).rows as Array<{ t: string; c: number }>)
      : [];
    // Choices for the Filters panel: the insurers in this book, the firm's
    // branches and its people (the filters only ever narrow the viewer's book).
    const insurerOpts = await tx.execute(sql`
      SELECT DISTINCT btrim(insurer) AS v FROM insurance_policies${bareScope}
        AND NULLIF(btrim(insurer), '') IS NOT NULL ORDER BY 1 LIMIT 200
    `);
    const branchOpts = await tx.execute(sql`
      SELECT id, name FROM branches WHERE tenant_id = ${session.tenantId}::uuid ORDER BY name
    `);
    const peopleOpts = await tx.execute(sql`
      SELECT id, name FROM users WHERE tenant_id = ${session.tenantId}::uuid AND deleted_at IS NULL ORDER BY name
    `);
    // The Advanced filter's pick-lists: this book and side, whatever is filtered.
    // Every column named by its table — the lookup joins users and branches.
    const advancedOptions = await loadAdvancedFilterOptions(
      tx, "insurance", "insurance_policies",
      sql`insurance_policies.tenant_id = ${session.tenantId}::uuid
        AND insurance_policies.investor_id NOT IN (SELECT id FROM investors WHERE tenant_id = ${session.tenantId}::uuid AND deleted_at IS NOT NULL)
        ${seesAll ? sql`` : sql`AND (insurance_policies.sold_by_user_id = ${session.userId}::uuid OR insurance_policies.investor_id IN (SELECT id FROM investors WHERE rm_id = ${session.userId}::uuid))`}
        AND ${bareClientScope} AND ${segmentTypeSql(sql`insurance_policies.policy_type`, segment)}`,
    );
    return {
      owners: care && can(session.roles, "insurance.write", session.permissions) && setsOwner(session) ? await policyOwners(tx, session.tenantId) : [],
      totals: care ? (filtered.rows[0] as { in_force: number; sum_in_force: string; premium_in_force: string; due30: number }) : null,
      advancedOptions,
      board: (onBoard?.rows ?? []) as Array<{ id: string; status: string; policy_number: string | null; insurer: string; policy_type: string; premium: number | null; due: string | null; client: string | null; product: string | null; owner: string | null; n: number }>,
      rows: rows.rows as any[],
      s: stats.rows[0] as any,
      filteredTotal: Number((filtered.rows[0] as any)?.c ?? 0),
      statusCounts: statusCounts.rows as Array<{ status: string; c: number }>,
      typeCounts,
      insurers: (insurerOpts.rows as Array<{ v: string }>).map((r) => r.v),
      branches: branchOpts.rows as Array<{ id: string; name: string }>,
      people: peopleOpts.rows as Array<{ id: string; name: string }>,
    };
  });

  const countOf = (st: string) => data.statusCounts.find((r) => r.status === st)?.c ?? 0;
  const totalPolicies = data.statusCounts.reduce((a, r) => a + Number(r.c), 0);
  const STATUS_CHIP_TONE: Record<string, FilterChip["tone"]> = {
    active: "emerald", lapsed: "rose", proposed: "sky", in_underwriting: "amber",
    claim_filed: "amber", claim_settled: "sky", matured: "slate", surrendered: "slate", cancelled: "slate",
  };
  const statusChips: FilterChip[] = [
    { value: "", label: "All", count: totalPolicies, tone: "slate" },
    ...["active", "in_underwriting", "proposed", "lapsed", "claim_filed", "claim_settled", "matured", "surrendered", "cancelled"]
      .map((st) => ({ value: st, label: st.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()), count: countOf(st), tone: STATUS_CHIP_TONE[st] }))
      .filter((c) => c.count > 0 || c.value === "active"),
  ];

  // Type chips: each type the book holds, in the form's order; on the combined
  // register the five life types are one "Life" chip (the one list has a Life
  // chip already, so it names each type). A chip sets ?type=, the
  // same filter as the Filters panel's Type.
  const kinds = data.typeCounts.map((r) => ({ t: r.t, c: Number(r.c), side: segmentOfType(r.t), line: lineOfType(r.t) }));
  const ofLine = kinds.filter((k) => !cc.line || k.line === cc.line);
  const ofSide = kinds.filter((k) => !oneList || !side || k.side === side);
  const both = ofSide.filter((k) => !oneList || !cc.line || k.line === cc.line);
  const total = (list: typeof kinds) => list.reduce((a, k) => a + k.c, 0);
  const typeCount = (t: string) => both.find((k) => k.t === t)?.c ?? 0;
  const lifeTypes: readonly string[] = typesOfSegment("life");
  const typeChips: FilterChip[] = !typeChipsOn ? [] : [
    { value: "", label: "All types", count: total(both), tone: "slate" },
    ...(side || oneList
      ? (side ? typesOfSegment(side) : [...lifeTypes, ...typesOfSegment("general")]).map((t) => ({ value: t, label: POLICY_TYPE_LABEL[t] ?? t, count: typeCount(t), tone: "violet" as const }))
      : [
          { value: lifeTypes.join(","), label: "Life", count: lifeTypes.reduce((a, t) => a + typeCount(t), 0), tone: "violet" as const },
          ...typesOfSegment("general").map((t) => ({ value: t, label: POLICY_TYPE_LABEL[t] ?? t, count: typeCount(t), tone: "violet" as const })),
        ]
    ).filter((c) => c.count > 0),
  ];
  // A chip starts the list from its first page.
  const { page: _page, ...chipParams } = sp;
  const viewHref = (view: "board" | null) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(chipParams)) if (v && k !== "view") p.set(k, v);
    if (view) p.set("view", view);
    return `${basePath}${p.toString() ? `?${p}` : ""}`;
  };
  // Another side or line has other types: a chosen type does not carry over.
  const { type: _type, grp: _grp, ...kindParams } = chipParams;

  return (
    <div className="space-y-6 max-w-7xl">
      <PageHeaderCard title={<><Shield className="size-6 text-muted-foreground" /> {segment ? SEGMENT_LABEL[segment] : oneList ? "Policies" : insuranceFolder ? "Insurance Policies" : "Insurance"}</>} actions={<><div className="flex items-center gap-2 flex-wrap">
          <ExportButton module="insurance" params={segment ? { segment } : undefined} />
          <Link href={withSegment("/dashboard/insurance/import", segment)} className="btn-secondary"><FileUp className="size-4" /> Import</Link>
          <Link href={withSegment("/dashboard/insurance/new", segment)} className="btn-primary">
            <Plus className="size-4" /> {segment ? `New ${segment} policy` : "New policy"}
          </Link>
        </div></>} />
      {clientFilterId(sp.investor) && <ClientFilterNote session={session} investorId={clientFilterId(sp.investor)} what="policies" clearHref="/dashboard/insurance" />}

      <ModuleTabs tabs={insuranceTabs(segment)} />

      {ccActive && !(oneList && ccOnlyLine) && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-primary/30 bg-accent px-3 py-2 text-xs text-foreground">
          <span className="font-medium">Showing:</span>
          <span className="text-muted-foreground">
            {[
              cc.line && (cc.line === "personal" ? "Personal Lines" : "Commercial Lines"),
              cc.groups.length && `product ${cc.groups.join(", ")}`,
              cc.nature && (cc.nature === "new" ? "new business" : "renewal business"),
              cc.branch.length && (cc.branch.length === 1 ? "one branch" : `${cc.branch.length} branches`),
              cc.owner.length && (cc.owner.length === 1 ? "one RM / owner" : `${cc.owner.length} RMs / owners`),
              cc.insurer && `insurer “${cc.insurer}”`,
              cc.cats.length && `category ${cc.cats.join(", ")}`,
              cc.mf && (cc.mf === "yes" ? "MF clients" : "insurance-only clients"),
              dateSpan("booked", cc.bookedFrom, cc.bookedTo),
              dateSpan("renewal due", cc.dueFrom, cc.dueTo),
              cc.gap && GAP_LABEL[cc.gap],
            ].filter(Boolean).join(" · ")}
          </span>
          <Link href={basePath} className="ml-auto font-medium text-primary hover:underline">Clear</Link>
        </div>
      )}

      <StatusChips basePath={basePath} paramKey="status" current={sp.status ?? ""} params={sp} chips={statusChips} />
      {oneList && (
        <div className="flex flex-wrap gap-x-8 gap-y-3">
          <StatusChips basePath={basePath} paramKey="segment" current={side ?? ""} params={kindParams} chips={[
            { value: "", label: "Life & General", count: total(ofLine), tone: "slate" },
            { value: "life", label: "Life", count: total(ofLine.filter((k) => k.side === "life")), tone: "violet" },
            { value: "general", label: "General", count: total(ofLine.filter((k) => k.side === "general")), tone: "violet" },
          ]} />
          {!own && <StatusChips basePath={basePath} paramKey="line" current={cc.line ?? ""} params={kindParams} chips={lineChips(ofSide)} />}
        </div>
      )}
      {typeChips.length > 2 && (
        <StatusChips basePath={basePath} paramKey="type" current={sp.type ?? ""} params={chipParams} chips={typeChips} />
      )}

      {data.totals && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {([
            ["In force", Number(data.totals.in_force).toLocaleString("en-IN")],
            [sumLabel, formatMoney(data.totals.sum_in_force)],
            ["Annual premium", formatMoney(data.totals.premium_in_force)],
            ["Due in 30 days", Number(data.totals.due30).toLocaleString("en-IN")],
          ] as const).map(([label, value]) => (
            <div key={label} className="kpi-card">
              <div className="text-xs text-muted-foreground">{label}</div>
              <div className="mt-1 text-xl font-bold tabular-nums">{value}</div>
            </div>
          ))}
        </div>
      )}

      <CompactFilterBar
        totalCount={data.filteredTotal}
        filters={[
          { type: "search", key: "q", placeholder: "Search by policy no, plan, insurer, client…" },
          dateRangeFilter("created", "Added"),
          {
            type: "multi",
            key: "type",
            label: "Policy type",
            options: typeOptions,
          },
          {
            type: "multi",
            key: "status",
            label: "Status",
            options: [
              { value: "proposed", label: "Proposed" },
              { value: "in_underwriting", label: "In underwriting" },
              { value: "active", label: "Active" },
              { value: "lapsed", label: "Lapsed" },
              { value: "matured", label: "Matured" },
              { value: "surrendered", label: "Surrendered" },
              { value: "cancelled", label: "Cancelled" },
              { value: "claim_filed", label: "Claim filed" },
              { value: "claim_settled", label: "Claim settled" },
            ],
          },
          {
            type: "multi",
            key: "frequency",
            label: "Frequency",
            options: [
              { value: "annual", label: "Annual" },
              { value: "semi_annual", label: "Semi-annual" },
              { value: "quarterly", label: "Quarterly" },
              { value: "monthly", label: "Monthly" },
              { value: "single", label: "Single-pay" },
            ],
          },
          { type: "multi", key: "grp", label: care ? "Product group" : "Product", options: groupOptions },
          ...(care ? [
            { type: "multi" as const, key: "prod", label: "Product", options: PRODUCTS.filter((x) => (!side || segmentOfType(x.type) === side) && worksOnType(session, x.type)).map((x) => ({ value: x.label, label: x.label })) },
            { type: "select" as const, key: "keep", label: "Renewal", options: [{ value: "renews", label: "Renews with us" }, { value: "not_renewed", label: "Not renewed" }, { value: "not_with_us", label: "Not with us" }] },
          ] : []),
          // Every life product is Personal Lines, so the choice means nothing there.
          ...(segment === "life" || own ? [] : [{ type: "select" as const, key: "line", label: "Line", options: [{ value: "personal", label: "Personal Lines" }, { value: "commercial", label: "Commercial Lines" }] }]),
          { type: "select", key: "nature", label: "New / renewal", options: [{ value: "new", label: "New business" }, { value: "renewal", label: "Renewal" }] },
          ...(data.insurers.length ? [{ type: "select" as const, key: "insurer", label: "Insurer", options: data.insurers.map((v) => ({ value: v, label: v })) }] : []),
          dateRangeFilter("booked", "Booked on"),
          dateRangeFilter("due", "Premium due"),
          dateRangeFilter("maturity", endLabel),
          {
            type: "amount_range",
            key: "sa",
            label: sumLabel,
            presets: [
              { label: "Under ₹10L", max: 10_00_000 },
              { label: "₹10L – ₹50L", min: 10_00_000, max: 50_00_000 },
              { label: "₹50L – ₹1Cr", min: 50_00_000, max: 1_00_00_000 },
              { label: "₹1Cr+", min: 1_00_00_000 },
            ],
          },
          {
            type: "amount_range",
            key: "prem",
            label: "Annual premium",
            presets: [
              { label: "Under ₹10k", max: 10_000 },
              { label: "₹10k – ₹50k", min: 10_000, max: 50_000 },
              { label: "₹50k – ₹1L", min: 50_000, max: 1_00_000 },
              { label: "₹1L+", min: 1_00_000 },
            ],
          },
          ...(data.branches.length > 1 ? [{ type: "multi" as const, key: "branch", label: "Branch", options: data.branches.map((b) => ({ value: b.id, label: b.name })) }] : []),
          { type: "multi", key: "owner", label: "Business owner / RM", options: data.people.map((u) => ({ value: u.id, label: u.name })) },
          {
            type: "multi",
            key: "cat",
            label: "Client grade",
            options: [
              { value: "A", label: "A" }, { value: "B", label: "B" }, { value: "C", label: "C" }, { value: "D", label: "D" },
              { value: "none", label: "Not graded" },
            ],
          },
          { type: "select", key: "mf", label: "Mutual fund client", options: [{ value: "yes", label: "Also invests in MF" }, { value: "no", label: "Insurance only" }] },
          { type: "select", key: "gap", label: "Missing data", options: Object.entries(GAP_LABEL).map(([value, label]) => ({ value, label: label.replace(/^\w/, (c) => c.toUpperCase()) })) },
          { type: "flags", label: "Quick filters", options: [{ key: "due", label: "Premium due in 30 days" }] },
        ]}
        rightSlot={
          <div className="flex items-center gap-2">
          {care && (
            <nav className="dash-seg" aria-label="View">
              <Link href={viewHref(null)} aria-current={board ? undefined : "page"}><List className="size-3.5" aria-hidden /> List</Link>
              <Link href={viewHref("board")} aria-current={board ? "page" : undefined}><LayoutGrid className="size-3.5" aria-hidden /> Board</Link>
            </nav>
          )}
          <AdvancedFilterButton subject="insurance" fieldOptions={data.advancedOptions} />
          <CustomViews
            viewsKey="views:insurance"
            presets={[
              { id: "active", name: "Active policies", params: "status=active" },
              { id: "due-soon", name: "Premium due (30d)", params: "due=1" },
              { id: "lapsed", name: "Lapsed", params: "status=lapsed" },
              ...(segment === "life"
                ? [{ id: "term", name: "Term plans", params: "type=term" }]
                : [
                    ...(segment ? [] : [{ id: "life", name: "Life policies", params: `type=${typesOfSegment("life").join(",")}` }]),
                    { id: "health", name: "Health policies", params: "type=health,critical_illness,personal_accident" },
                    ...(segment ? [{ id: "motor", name: "Motor policies", params: "type=motor" }] : []),
                  ]),
            ]}
          />
          </div>
        }
      />

      {board && data.filteredTotal > 0 ? (
        <PolicyBoard
          canMove={can(session.roles, "insurance.write", session.permissions)}
          columns={BOARD_STATUSES.filter((st) => !statusFilter.length || statusFilter.includes(st)).map((status) => ({ status, label: POLICY_STATUS_LABEL[status], count: data.board.find((r) => r.status === status)?.n ?? 0 }))}
          cards={data.board.map((r) => ({ id: r.id, status: r.status, client: r.client, product: productOf(r.policy_type, r.product), insurer: r.insurer, number: r.policy_number, premium: r.premium, due: r.due, owner: r.owner }))}
        />
      ) : (
      <div className="card-surface">
        {data.rows.length === 0 ? (
          <div className="p-12 text-center text-sm text-muted-foreground">
            <Shield className="size-8 mx-auto text-muted-foreground/50" />
            <div className="mt-2 font-medium">No {segment ? `${segment} insurance ` : ""}policies in the register yet.</div>
            <p className="mt-2 text-xs max-w-md mx-auto">
              Click <strong>{segment ? `New ${segment} policy` : "New policy"}</strong> to record a{" "}
              {segment === "life" ? "Term / ULIP / Endowment" : general ? "Health / Motor / Fire" : "Term / ULIP / Health / Motor"} policy
              that the client already owns. The register tracks {sumLabel.toLowerCase()}, premium dates, and nominee
              details.
            </p>
          </div>
        ) : (
          <PolicySelection ids={data.rows.map((p) => p.id)} owners={data.owners}>
          <div className="table-scroll">
            <table className="w-full text-sm">
              <thead className="text-xs text-muted-foreground border-b">
                <tr>
                  {data.owners.length > 0 && <th className="py-2 pl-4"><TickAll /></th>}
                  <th className="text-left px-4 py-2 font-medium">Plan / Insurer</th>
                  <th className="text-left py-2 font-medium">Type</th>
                  <th className="text-left py-2 font-medium">Client</th>
                  {care && <th className="text-left py-2 font-medium">Owner</th>}
                  <th className="text-right py-2 font-medium">{sumLabel}</th>
                  <th className="text-right py-2 font-medium">Premium</th>
                  <th className="text-left py-2 font-medium">Frequency</th>
                  <th className="text-left py-2 font-medium">Started</th>
                  <th className="text-left py-2 font-medium">{endLabel}</th>
                  <th className="text-left py-2 font-medium">{dueLabel}</th>
                  <th className="text-left py-2 font-medium">Nominee</th>
                  <th className="text-left py-2 font-medium">Status</th>
                  <th className="px-4 py-2"></th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((p) => {
                  const Icon = TYPE_ICON[p.policy_type] ?? Shield;
                  const dueSoon =
                    p.status === "active" && p.renews_here &&
                    p.next_premium_due_date &&
                    new Date(p.next_premium_due_date).getTime() <
                    Date.now() + 30 * 24 * 60 * 60 * 1000;
                  return (
                    <tr
                      key={p.id}
                      className={`border-b last:border-0 hover:bg-secondary/40 ${dueSoon ? "bg-amber-50/30" : ""
                        }`}
                    >
                      {data.owners.length > 0 && <td className="py-3 pl-4"><Tick id={p.id} name={p.policy_number || p.plan_name} /></td>}
                      <td className="px-4 py-3">
                        <Link
                          href={withSegment(`/dashboard/insurance/${p.id}`, segment)}
                          className="font-medium hover:underline"
                        >
                          {p.plan_name}
                        </Link>
                        <div className="text-2xs text-muted-foreground">
                          {p.insurer}
                          {p.policy_number && (
                            <>
                              {" "}
                              · <span className="font-mono">{p.policy_number}</span>
                            </>
                          )}
                        </div>
                      </td>
                      <td className="py-3">
                        <div className="flex items-center gap-1.5 text-xs">
                          <Icon className="size-3.5 text-muted-foreground" />
                          <span>{care ? productOf(p.policy_type, p.product) : TYPE_LABEL[p.policy_type] ?? p.policy_type}</span>
                        </div>
                        {care && p.vehicle && <div className="text-2xs text-muted-foreground whitespace-nowrap">{p.vehicle}</div>}
                        {(oneList || p.lives_covered > 1) && (
                          <div className="text-2xs text-muted-foreground whitespace-nowrap">
                            {[oneList && LINE_LABEL[lineOfType(p.policy_type) ?? "unclassified"], p.lives_covered > 1 && `${p.lives_covered} lives`].filter(Boolean).join(" · ")}
                          </div>
                        )}
                      </td>
                      <td className="py-3 text-xs whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <Avatar src={p.investor_avatar_url ? `/api/investors/${p.investor_id}/avatar` : null} name={p.investor_name} size={26} />
                          <div>
                            <div className="font-medium">{p.investor_name}</div>
                            <div className="text-2xs text-muted-foreground font-mono">
                              {p.investor_pan}
                            </div>
                          </div>
                        </div>
                      </td>
                      {care && <td className="py-3 text-xs whitespace-nowrap">{p.owner_name ?? "—"}</td>}
                      <td className="py-3 text-right tabular-nums">
                        {p.sum_assured ? formatINR(Number(p.sum_assured)) : "—"}
                      </td>
                      <td className="py-3 text-right tabular-nums">
                        {p.annual_premium ? formatINR(Number(p.annual_premium)) : "—"}
                        {p.annual_premium && eachPeriod(p.premium_frequency) && (
                          <div className="text-2xs text-muted-foreground">
                            {formatINR(installmentOf(Number(p.annual_premium), p.premium_frequency))} {eachPeriod(p.premium_frequency)}
                          </div>
                        )}
                      </td>
                      <td className="py-3 text-xs capitalize">
                        {String(p.premium_frequency).replace(/_/g, " ")}
                      </td>
                      <td className="py-3 text-xs text-muted-foreground tabular-nums whitespace-nowrap">
                        {p.policy_start_date ? formatDate(p.policy_start_date) : "—"}
                      </td>
                      <td className="py-3 text-xs text-muted-foreground tabular-nums whitespace-nowrap">
                        {p.maturity_date ? formatDate(p.maturity_date) : "—"}
                      </td>
                      <td className="py-3 text-xs whitespace-nowrap">
                        {p.next_premium_due_date ? (
                          <span
                            className={
                              dueSoon ? "text-amber-700 font-semibold" : "text-muted-foreground"
                            }
                          >
                            {formatDate(p.next_premium_due_date)}
                          </span>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="py-3 text-xs whitespace-nowrap">
                        {p.nominee_name ? (
                          <div>
                            <div>{p.nominee_name}</div>
                            <div className="text-2xs text-muted-foreground capitalize">
                              {p.nominee_relation ?? "—"}
                            </div>
                          </div>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className="py-3">
                        <StatusChip tone={STATUS_TONE[p.status] ?? "neutral"} className="capitalize">
                          {p.status.replace(/_/g, " ")}
                        </StatusChip>
                        {care && !p.renews_here && (
                          <div className="mt-0.5 text-2xs text-muted-foreground whitespace-nowrap">
                            {p.renewal_outcome === "elsewhere" ? "Renewed elsewhere" : p.renewal_outcome ? "Not renewed" : saysNo(p.with_us) ? "Not with us" : "Not renewable"}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <RowActions
                          editHref={withSegment(`/dashboard/insurance/new?edit=${p.id}`, segment)}
                          deleteUrl={`/api/insurance/${p.id}`}
                          itemLabel="policy"
                          itemName={p.plan_name}
                          verb="Cancel"
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <div className="px-4 pb-3">
              <Pager
                page={page}
                totalPages={Math.ceil(data.filteredTotal / PAGE_SIZE)}
                total={data.filteredTotal}
                pageSize={PAGE_SIZE}
                rows={{ list: "policies", fallback: 50 }}
              />
            </div>
          </div>
          </PolicySelection>
        )}
      </div>
      )}
    </div>
  );
}
