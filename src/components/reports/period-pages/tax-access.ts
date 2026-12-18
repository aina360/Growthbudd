/**
 * Who a taxation report covers — SERVER-ONLY. One rule for all five tax pages.
 *
 * The floor is unchanged: firm-wide for whoever sees the firm's clients or
 * its reports (investor.view.all, reports.business, reports.team), otherwise
 * the viewer's own book (clients whose RM they are). On top of that, only
 * narrowing (2026-11-19):
 *   · a branch-locked head (reportBranchLock) sees their branch's clients;
 *   · a firm / branch viewer may pick an RM and (unlocked) a Branch — the
 *     client's RM and branch, read from the URL (?rm=&branch=).
 * Someone on their own book is offered no filter: there is nobody to narrow to.
 */

import { can } from "@/lib/auth/rbac";
import type { SessionUser } from "@/lib/auth/session";
import { parseReportFilters, type FilterOption } from "@/lib/reports/access";
import { reportBranchLock } from "@/lib/reports/scope";
import { peopleOptions } from "./people";

type SP = Record<string, string | string[] | undefined>;

export type TaxAccess = {
  seesAll: boolean;
  /** Pass straight to the firm-gains loaders. */
  load: { rmId?: string; branchId?: string };
  /** The filter bar, or null when the viewer has nothing to narrow. */
  filters: { rm: string | null; branch: string | null; people: FilterOption[]; branches: FilterOption[] } | null;
  /** Params a tab / FY link must carry so the filters survive. */
  keep: { rm?: string; branch?: string };
};

export function taxSeesAll(session: SessionUser): boolean {
  return (
    can(session.roles, "investor.view.all", session.permissions) ||
    can(session.roles, "reports.business", session.permissions) ||
    can(session.roles, "reports.team", session.permissions)
  );
}

export async function openTaxReport(tx: any, session: SessionUser, sp: SP): Promise<TaxAccess> {
  const seesAll = taxSeesAll(session);
  if (!seesAll) return { seesAll, load: { rmId: session.userId }, filters: null, keep: {} };
  const f = parseReportFilters(sp, "fy");
  const lock = reportBranchLock(session);
  // A locked head's branch is fixed; a Branch param naming another one is ignored.
  const branchId = lock ?? f.branchId ?? undefined;
  const rmId = f.rmId ?? undefined;
  const options = await peopleOptions(tx, lock ? { branchId: lock } : {});
  return {
    seesAll,
    load: { rmId, branchId },
    filters: { rm: f.rmId, branch: lock ? null : f.branchId, ...options },
    keep: { ...(f.rmId ? { rm: f.rmId } : {}), ...(!lock && f.branchId ? { branch: f.branchId } : {}) },
  };
}
