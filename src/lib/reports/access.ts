/**
 * Row scope and quick filters for every report page (Zoho-style, 2026-11-19).
 * Moved out of the standard-report page so the dedicated report pages use the
 * same rules instead of each deciding "whole firm or my own book".
 *
 * The scope — the viewer's client / lead / family / ticket access, the same
 * rules as the list pages. A report can never show a client the viewer could
 * not open from the Clients list:
 *   inv(col)   the client id in `col` is visible
 *   lead(col)  the lead id in `col` is visible
 *   fam(col)   the family id in `col` is visible
 *   sr         service_requests aliased `sr` is visible
 *   srTable    service_requests (unaliased) is visible
 *
 * and the report's own filters, which only ever NARROW that:
 *   inv / lead / fam / sr / srTable also apply the RM and Branch filter
 *     (a client fact follows the client's RM and branch; a lead its owner and
 *     branch; a ticket its client)
 *   staff(col)  the person in `col` (users.id) passes the RM / Branch filter —
 *               for per-person reports (RM-wise, employee-wise)
 *   inPeriod(col) `col` (a date or timestamp) falls in the Period, India time
 *   limit       the row cap of a list report (LIST_LIMIT)
 * Calling a helper is what puts its filter on the page (`uses`), so a report
 * is never offered a filter it would ignore.
 */

import { sql, type SQL } from "drizzle-orm";
import { can } from "@/lib/auth/rbac";
import type { SessionUser } from "@/lib/auth/session";
import { clientScopeNarrows, dataWallApplies, investorScopeSql } from "@/lib/investors/access";
import { leadScopeSql } from "@/lib/leads/access";
import { familyScopeSql } from "@/lib/families/access";
import { serviceRequestScopeSql } from "@/lib/service-requests/access";
import { resolveReportPeriod, type ReportPeriod, type ReportPeriodKey } from "./period";
import { reportBranchLock } from "./scope";

export type ReportScope = {
  inv: (col: string) => SQL;
  lead: (col: string) => SQL;
  fam: (col: string) => SQL;
  sr: SQL;
  srTable: SQL;
  staff: (col: string) => SQL;
  inPeriod: (col: string) => SQL;
  limit: SQL;
};
type BaseScope = Omit<ReportScope, "staff" | "inPeriod" | "limit">;

/** A list report shows at most this many rows, and says so when it hits it. */
export const LIST_LIMIT = 2000;

export type ReportFilters = { period: ReportPeriod; rmId: string | null; branchId: string | null };
export type FilterUse = { period: boolean; people: boolean };

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Read ?period=&from=&to=&rm=&branch= — anything malformed is ignored. */
export function parseReportFilters(sp: SP, fallback: ReportPeriodKey): ReportFilters {
  const rm = one(sp.rm);
  const branch = one(sp.branch);
  return {
    period: resolveReportPeriod(one(sp.period), { from: one(sp.from), to: one(sp.to), fallback }),
    rmId: rm && UUID.test(rm) ? rm : null,
    branchId: branch && UUID.test(branch) ? branch : null,
  };
}

/** Wrap the access scope with the report's own filters, and note which it uses. */
export function withReportFilters(base: BaseScope, f: ReportFilters, uses: FilterUse): ReportScope {
  const { rmId, branchId, period } = f;
  const narrowed = !!(rmId || branchId);
  const and = (a: SQL, b: SQL | null) => (b ? sql`(${a} AND ${b})` : a);
  const byClient = (col: string): SQL | null =>
    narrowed
      ? sql`EXISTS (SELECT 1 FROM investors rf_i WHERE rf_i.id = ${sql.raw(col)}
          ${rmId ? sql`AND rf_i.rm_id = ${rmId}::uuid` : sql``}
          ${branchId ? sql`AND rf_i.branch_id = ${branchId}::uuid` : sql``})`
      : null;
  const byLead = (col: string): SQL | null =>
    narrowed
      ? sql`EXISTS (SELECT 1 FROM leads rf_l WHERE rf_l.id = ${sql.raw(col)}
          ${rmId ? sql`AND rf_l.owner_id = ${rmId}::uuid` : sql``}
          ${branchId ? sql`AND rf_l.branch_id = ${branchId}::uuid` : sql``})`
      : null;
  const byFamily = (col: string): SQL | null =>
    narrowed
      ? sql`EXISTS (SELECT 1 FROM families rf_f WHERE rf_f.id = ${sql.raw(col)}
          ${rmId ? sql`AND rf_f.rm_id = ${rmId}::uuid` : sql``}
          ${branchId ? sql`AND rf_f.branch_id = ${branchId}::uuid` : sql``})`
      : null;
  const people = <T,>(v: T): T => {
    uses.people = true;
    return v;
  };
  return {
    inv: (col) => people(and(base.inv(col), byClient(col))),
    lead: (col) => people(and(base.lead(col), byLead(col))),
    fam: (col) => people(and(base.fam(col), byFamily(col))),
    get sr() {
      return people(and(base.sr, byClient("sr.investor_id")));
    },
    get srTable() {
      return people(and(base.srTable, byClient("service_requests.investor_id")));
    },
    staff: (col) =>
      people(
        narrowed
          ? sql`EXISTS (SELECT 1 FROM users rf_u WHERE rf_u.id = ${sql.raw(col)}
              ${rmId ? sql`AND rf_u.id = ${rmId}::uuid` : sql``}
              ${branchId ? sql`AND rf_u.branch_id = ${branchId}::uuid` : sql``})`
          : sql`TRUE`,
      ),
    inPeriod: (col) => {
      uses.period = true;
      if (period.unbounded) return sql`TRUE`;
      // Bounds as India-midnight instants, so an index on `col` still serves
      // and a date column compares the same whatever the server's zone.
      return sql`(${sql.raw(col)} >= (${period.from}::date)::timestamp AT TIME ZONE 'Asia/Kolkata'
        AND ${sql.raw(col)} < (${period.to}::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')`;
    },
    limit: sql.raw(String(LIST_LIMIT)),
  };
}

export async function buildReportScope(tx: any, session: SessionUser, wallOn: boolean): Promise<BaseScope> {
  // Without the data wall the reports run over the firm's rows, as before.
  if (!wallOn) return { inv: () => sql`TRUE`, lead: () => sql`TRUE`, fam: () => sql`TRUE`, sr: sql`TRUE`, srTable: sql`TRUE` };
  const cap = (c: Parameters<typeof can>[1]) => can(session.roles, c, session.permissions);
  const invAllowed = cap("investor.view.all") || cap("investor.view.assigned");
  const leadAllowed = cap("lead.view.all") || cap("lead.view.assigned");
  // A firm-wide client viewer keeps rows whose client (or family) is missing
  // or deleted — the EXISTS would drop them.
  const clientsFree = invAllowed && !(await clientScopeNarrows(tx, session));
  const invScope = invAllowed ? await investorScopeSql(tx, session, "rs_i") : sql`FALSE`;
  const leadScope = leadAllowed ? leadScopeSql(session, "rs_l") : sql`FALSE`;
  const famScope = invAllowed || cap("family.view") ? await familyScopeSql(tx, session, "rs_f") : sql`FALSE`;
  return {
    inv: (col) => (clientsFree ? sql`TRUE` : sql`EXISTS (SELECT 1 FROM investors rs_i WHERE rs_i.id = ${sql.raw(col)} AND ${invScope})`),
    lead: (col) => sql`EXISTS (SELECT 1 FROM leads rs_l WHERE rs_l.id = ${sql.raw(col)} AND ${leadScope})`,
    fam: (col) => (clientsFree ? sql`TRUE` : sql`EXISTS (SELECT 1 FROM families rs_f WHERE rs_f.id = ${sql.raw(col)} AND ${famScope})`),
    sr: await serviceRequestScopeSql(tx, session, "sr"),
    srTable: await serviceRequestScopeSql(tx, session, "service_requests"),
  };
}

/** Firm / team MIS — the report audience (the sidebar shows Reports to them). */
export function isReportManager(session: SessionUser) {
  return (["reports.business", "reports.manage", "reports.team"] as const).some((c) => can(session.roles, c, session.permissions));
}

/** The marketing team — the audience of the campaign / content reports. */
export function isMarketingViewer(session: SessionUser) {
  return (["campaign.send", "dashboard.view.marketing"] as const).some((c) => can(session.roles, c, session.permissions));
}

export type ReportContext = {
  wallOn: boolean;
  filters: ReportFilters;
  uses: FilterUse;
  scope: ReportScope;
};

/**
 * Everything a report page needs to run its queries: the viewer's scope with
 * the URL's filters applied. Call inside the page's withTenant transaction;
 * read `uses` after building the queries to know which filters to show.
 */
export async function openReport(tx: any, session: SessionUser, sp: SP, fallback: ReportPeriodKey): Promise<ReportContext> {
  const wallOn = await dataWallApplies(tx, session);
  const filters = parseReportFilters(sp, fallback);
  const uses: FilterUse = { period: false, people: false };
  const scope = withReportFilters(await buildReportScope(tx, session, wallOn), filters, uses);
  return { wallOn, filters, uses, scope };
}

export type FilterOption = { value: string; label: string };

/**
 * The RM / Branch pickers: offered to whoever sees more than their own book,
 * and only when the report's queries apply them (`uses.people`). The filter
 * only narrows, so a stale id can never widen anything; still, a branch-locked
 * head is offered only their branch's people and no branch picker.
 */
export async function reportFilterOptions(
  tx: any,
  session: SessionUser,
  ctx: Pick<ReportContext, "wallOn" | "uses">,
): Promise<{ offerPeople: boolean; people: FilterOption[]; branches: FilterOption[] }> {
  const offerPeople = ctx.uses.people && (!ctx.wallOn || isReportManager(session));
  if (!offerPeople) return { offerPeople, people: [], branches: [] };
  const lock = reportBranchLock(session);
  const [people, branches] = await Promise.all([
    tx.execute(sql`SELECT id, name FROM users WHERE status = 'active' ${lock ? sql`AND branch_id = ${lock}::uuid` : sql``} ORDER BY name`),
    lock ? Promise.resolve({ rows: [] }) : tx.execute(sql`SELECT id, name FROM branches ORDER BY name`),
  ]);
  return {
    offerPeople,
    people: (people.rows as Array<{ id: string; name: string }>).map((u) => ({ value: String(u.id), label: String(u.name) })),
    branches: (branches.rows as Array<{ id: string; name: string }>).map((b) => ({ value: String(b.id), label: String(b.name) })),
  };
}
