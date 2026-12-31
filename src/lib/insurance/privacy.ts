/**
 * What an insurance record shows to whom, below "may open it":
 *   · a claim's papers (hospital bills, reports, forms) need `insurance.papers.view`;
 *   · a policy's commission needs `insurance.commission.view`.
 * Every role that could see them before still does; an owner can untick either
 * for one person (Customize Access Permissions).
 */

import { can } from "@/lib/auth/rbac";

type SessionLike = { roles: string[]; permissions?: string[] | null };

export const seesClaimPapers = (s: SessionLike) => can(s.roles, "insurance.papers.view", s.permissions);
export const seesCommission = (s: SessionLike) => can(s.roles, "insurance.commission.view", s.permissions);

/** A claim row as this person may read it: the paper list is left empty when they may not. */
export function claimForViewer<T extends { documents?: unknown }>(s: SessionLike, claim: T): T {
  return seesClaimPapers(s) ? claim : { ...claim, documents: [] };
}

/** A policy row as this person may read it: the commission is blank when they may not. */
export function policyForViewer<T extends { commissionPaisa?: unknown }>(s: SessionLike, policy: T): T {
  return seesCommission(s) ? policy : { ...policy, commissionPaisa: null };
}
