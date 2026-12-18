/**
 * Branch rules for the MIS board APIs. SERVER-ONLY.
 *
 * A branch-locked head (`reportBranchLock`) only ever gets their own branch.
 * Some boards are one sheet for the whole firm (the Efforts plan, the Equity
 * desk's brokerage and targets) — there is no branch to narrow them to, so
 * the head is refused rather than shown the firm's figures under a pretend
 * branch filter.
 */

import type { SessionUser } from "@/lib/auth/session";
import { reportBranchLock } from "@/lib/reports/scope";

export const FIRM_ONLY_MESSAGE = "This report covers the whole firm, so it is not available to a branch-scoped view.";

/** Throws 403 for a branch-locked viewer on a firm-only board. */
export function assertFirmWideReport(session: SessionUser): void {
  if (reportBranchLock(session)) {
    throw Object.assign(new Error(FIRM_ONLY_MESSAGE), { status: 403 });
  }
}

/**
 * The branch a board narrows to: the lock when there is one (the param is
 * ignored), else the requested branch when it is one of `allowed`, else null
 * (every branch).
 */
export function boardBranch(session: SessionUser, requested: string | null | undefined, allowed: { id: string }[]): string | null {
  const lock = reportBranchLock(session);
  if (lock) return lock;
  return requested && allowed.some((b) => b.id === requested) ? requested : null;
}
