/**
 * Row scope for the worklist reports (churn-risk, cross-sell, risk-drift,
 * referral radar, tax harvesting, nomination, revenue, trail, KYC, SIP expiry).
 * SERVER-ONLY.
 *
 * These pages used to decide "whole firm or my own book" each on their own
 * (`seesAll ? firm : rm_id = me`), so a branch head saw either the firm or
 * nothing. They now run through the shared report scope (lib/reports/access):
 * the viewer's client access — the Clients list's rule — plus the RM / Branch
 * quick filter, which only ever narrows.
 *
 * One thing is kept from the old rule. Without the firm's data wall
 * (`dataWallApplies` false) the shared scope is the whole firm, and a page that
 * used to show a plain RM only their own book keeps doing so — the same
 * "otherwise the screen keeps its earlier behaviour" lib/investors/access.ts
 * applies. Pass `seesAll` = the page's old manager test to get that; leave it
 * undefined on a page that never narrowed (SIP expiry, nomination …).
 */

import { sql, type SQL } from "drizzle-orm";
import { can } from "@/lib/auth/rbac";
import type { SessionUser } from "@/lib/auth/session";
import { clientScopeNarrows } from "@/lib/investors/access";
import { openReport, reportFilterOptions, type FilterOption, type ReportContext } from "@/lib/reports/access";

type SP = Record<string, string | string[] | undefined>;

/** The test these pages used for "managers see the firm". */
export function legacySeesAll(session: SessionUser): boolean {
  return (["investor.view.all", "reports.business", "reports.team"] as const).some((c) => can(session.roles, c, session.permissions));
}

export type Worklist = ReportContext & {
  /** The client id in `col` is one this viewer may see on this page (access + RM / Branch filter). */
  inv: (col: string) => SQL;
  /** The lead id in `col` — the lead scope, with the same own-book rule. */
  lead: (col: string) => SQL;
  /** Without the wall, a non-manager is held to their own book (the earlier rule). */
  ownBookOnly: boolean;
  /** Fewer rows than the firm's: the viewer's access narrows, or a filter is set. */
  narrowed: boolean;
  /** The RM / Branch pickers — call AFTER the page's queries (they record what is used). */
  filterOptions: () => Promise<{ offerPeople: boolean; people: FilterOption[]; branches: FilterOption[] }>;
};

export async function openWorklist(tx: any, session: SessionUser, sp: SP, opts: { seesAll?: boolean } = {}): Promise<Worklist> {
  const ctx = await openReport(tx, session, sp, "all");
  const ownBookOnly = !ctx.wallOn && opts.seesAll === false;
  const me = session.userId;
  const inv = (col: string): SQL =>
    ownBookOnly
      ? sql`(${ctx.scope.inv(col)} AND EXISTS (SELECT 1 FROM investors wl_i WHERE wl_i.id = ${sql.raw(col)} AND wl_i.rm_id = ${me}::uuid))`
      : ctx.scope.inv(col);
  const lead = (col: string): SQL =>
    ownBookOnly
      ? sql`(${ctx.scope.lead(col)} AND EXISTS (SELECT 1 FROM leads wl_l WHERE wl_l.id = ${sql.raw(col)} AND wl_l.owner_id = ${me}::uuid))`
      : ctx.scope.lead(col);
  const narrowed = ownBookOnly || !!(ctx.filters.rmId || ctx.filters.branchId) || (await clientScopeNarrows(tx, session));
  return {
    ...ctx,
    inv,
    lead,
    ownBookOnly,
    narrowed,
    filterOptions: async () =>
      ownBookOnly ? { offerPeople: false, people: [], branches: [] } : reportFilterOptions(tx, session, ctx),
  };
}
