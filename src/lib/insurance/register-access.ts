/**
 * Who may see which insurance policies and claims on the REGISTER screens and
 * APIs (the Insurance / Claims dashboards have their own access layer in
 * lib/dashboard/insurance and lib/dashboard/claims).
 *
 * Two rules, both applied:
 *  1. The register's own: a viewer without `investor.view.all` /
 *     `compliance.view` (the register's "manager") sees their own book —
 *     policies they sold or whose client they manage.
 *  2. The client's scope: a policy or claim is visible only when its client is
 *     (`investorScopeSql` — firm switch, customised "assigned only"
 *     permissions, branch lock). No client capability at all → none.
 *     `insurance.view.all` (the Insurance Head's grant) skips rule 2 only;
 *     each surface still applies its own rule 1.
 *
 * Both apply only under the data wall (`dataWallApplies`). Without it a
 * policy or claim is visible as it was before — the routes that always had an
 * own-book check (policy GET, renew) keep theirs.
 *
 *  3. The person's insurance line (staff-line.ts): someone on Personal Lines
 *     does not see Commercial Lines records, nor the other way round. It is
 *     part of both scope conditions here, wall or no wall.
 *
 *  4. At that same firm, someone without the whole insurance book sees only
 *     their own claims too (ownBookSql); rule 1 already says it for policies.
 */

import { and, eq, sql, type SQL } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { insuranceClaims, insurancePolicies } from "@/db/schema";
import type { SessionUser } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { clientScopeNarrows, dataWallApplies, investorScopeSql } from "@/lib/investors/access";
import { isBranchScoped } from "@/lib/leads/access";
import { ownBookSql, ownClaimSql, ownTypeSql } from "./staff-line";

/** The register's "manager" test (rule 1 off): firm-wide client access, or the Insurance Head's grant of the whole insurance book. */
export function registerSeesAll(session: SessionUser) {
  return (["investor.view.all", "compliance.view", "insurance.view.all"] as const).some((c) => can(session.roles, c, session.permissions));
}

/**
 * Rule 2 as an SQL condition: the client whose id is `investorIdSql` (a column
 * reference such as sql`p.investor_id`) is in this session's client scope —
 * and rule 3, on the policy's type column; null where the query has no policy.
 */
export async function insuranceClientScopeSql(tx: any, session: SessionUser, investorIdSql: SQL, policyTypeSql: SQL | null): Promise<SQL> {
  const client = await clientScopeSql(tx, session, investorIdSql);
  return policyTypeSql && session.insuranceLine ? sql`(${client} AND ${ownTypeSql(session, policyTypeSql)})` : client;
}

async function clientScopeSql(tx: any, session: SessionUser, investorIdSql: SQL): Promise<SQL> {
  // `insurance.view.all` is the Insurance Head's explicit grant of the whole
  // insurance book; an owner who ticked it meant it.
  if (can(session.roles, "insurance.view.all", session.permissions)) return sql`TRUE`;
  // Not narrowed (no wall, or a firm-wide client viewer): every policy, even
  // one whose client was since deleted.
  if (!(await clientScopeNarrows(tx, session))) return sql`TRUE`;
  const hasClientView = can(session.roles, "investor.view.all", session.permissions) || can(session.roles, "investor.view.assigned", session.permissions);
  if (!hasClientView) return sql`FALSE`;
  const scope = await investorScopeSql(tx, session, "ins_scope_i");
  return sql`EXISTS (SELECT 1 FROM investors ins_scope_i WHERE ins_scope_i.id = ${investorIdSql} AND ${scope})`;
}

/**
 * One policy (rules 1 + 2), or null when missing or out of scope (→ 404).
 * `seesAll` overrides rule 1's manager test for a surface that has its own
 * (the register page counts `insurance.view.all` as a manager). A
 * branch-locked head's own book is their branch's clients — the Insurance
 * Team Dashboard links them to their colleagues' policies.
 */
export async function loadViewablePolicy(tx: Tx, session: SessionUser, id: string, opts: { seesAll?: boolean } = {}) {
  const wallOn = await dataWallApplies(tx, session);
  const branch = isBranchScoped(session) && session.branchId
    ? sql` OR ${insurancePolicies.investorId} IN (SELECT id FROM investors WHERE branch_id = ${session.branchId}::uuid)`
    : sql``;
  const own = !wallOn || (opts.seesAll ?? registerSeesAll(session))
    ? undefined
    : sql`(${insurancePolicies.soldByUserId} = ${session.userId}::uuid OR ${insurancePolicies.investorId} IN (SELECT id FROM investors WHERE rm_id = ${session.userId}::uuid)${branch})`;
  const [row] = await tx
    .select()
    .from(insurancePolicies)
    .where(and(
      eq(insurancePolicies.id, id),
      eq(insurancePolicies.tenantId, session.tenantId),
      own,
      await insuranceClientScopeSql(tx, session, sql`${insurancePolicies.investorId}`, sql`${insurancePolicies.policyType}`),
    ))
    .limit(1);
  return row ?? null;
}

/**
 * Rule 2 for a CLAIM, whose client link is optional: a claim on a client is
 * visible when that client is; a claim not linked to any client is visible to
 * an unrestricted viewer, and to a restricted one only when they own it.
 * `alias` is the claims table's name in the query. Rule 3 applies too.
 */
export async function claimClientScopeSql(tx: any, session: SessionUser, alias: string): Promise<SQL> {
  const investorIdSql = sql.raw(`${alias}.investor_id`), rmIdSql = sql.raw(`${alias}.rm_id`);
  const linked = await clientScopeSql(tx, session, investorIdSql);
  const unrestricted = can(session.roles, "insurance.view.all", session.permissions)
    || !(await clientScopeNarrows(tx, session));
  const unlinked = unrestricted ? sql`TRUE` : sql`${rmIdSql} = ${session.userId}::uuid`;
  const inScope = sql`((${investorIdSql} IS NOT NULL AND ${linked}) OR (${investorIdSql} IS NULL AND ${unlinked}))`;
  const client = session.insuranceOwnBook ? sql`(${inScope} AND ${ownBookSql(session, "claim", alias)})` : inScope;
  return session.insuranceLine ? sql`(${client} AND ${ownClaimSql(session, alias, session.tenantId)})` : client;
}

/** One claim, or null when missing or out of the viewer's client scope (→ 404). */
export async function loadViewableClaim(tx: Tx, session: SessionUser, id: string) {
  const [row] = await tx
    .select()
    .from(insuranceClaims)
    .where(and(
      eq(insuranceClaims.id, id),
      eq(insuranceClaims.tenantId, session.tenantId),
      await claimClientScopeSql(tx, session, "insurance_claims"),
    ))
    .limit(1);
  return row ?? null;
}
