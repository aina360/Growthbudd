import { and, eq, sql, type SQL } from "drizzle-orm";
import { leads } from "@/db/schema";
import type { SessionUser } from "@/lib/auth/session";
import { can, requireAny } from "@/lib/auth/rbac";
import type { Tx } from "@/db/client";
import { mobileFirmAccess, mobileSeesAll } from "@/lib/mobile/access";
import { assertOwnLeadProduct, ownLeadSql, worksOnLine } from "@/lib/insurance/staff-line";
import { lineOfLeadProduct } from "@/lib/insurance/leads/core";

export function requireLeadView(session: SessionUser) {
  requireAny(session.roles, ["lead.view.all", "lead.view.assigned"], session.permissions);
}

export function requireLeadEdit(session: SessionUser) {
  requireAny(session.roles, ["lead.edit.all", "lead.edit.assigned"], session.permissions);
}

export function canViewAllLeads(session: SessionUser) {
  if (session.mobile) return mobileSeesAll(session, "lead.view.all");
  return can(session.roles, "lead.view.all", session.permissions);
}

export function canEditAllLeads(session: SessionUser) {
  if (session.mobile) return mobileSeesAll(session, "lead.edit.all") || (session.roles.includes("branch_head") && !!session.branchId);
  return can(session.roles, "lead.edit.all", session.permissions);
}

/**
 * A branch head is scoped to their OWN branch — even though their role can
 * "view all", they only ever see their branch's pipeline. Only applies when a
 * branch is actually assigned to them (else they fall through to the normal
 * caps, so a mis-configured branch head is never locked out). Owner is never
 * branch-limited.
 */
export function isBranchScoped(session: SessionUser): boolean {
  if (session.mobile && mobileFirmAccess(session)) return false;
  return (
    !session.roles.includes("owner") &&
    session.roles.includes("branch_head") &&
    !!session.branchId
  );
}

/**
 * Did the owner TICK this capability for this person ("Customize access permissions")?
 * A branch head's role defaults give only "view assigned", so a ticked "View all
 * clients / leads" is a deliberate step up — it must not be undone by the branch lock
 * that every branch head otherwise gets (Shah Financial, 2026-11-23: a team member
 * with Branch Head + Back Office and View all clients ticked saw almost no clients).
 */
export function hasExplicitGrant(session: SessionUser, cap: "investor.view.all" | "lead.view.all"): boolean {
  return !session.roles.includes("owner") && (session.permissions?.length ?? 0) > 0 && !!session.permissions?.includes(cap);
}

/** The branch lock as it applies to CLIENT lists: lifted by an explicitly ticked "View all clients". */
export function isClientBranchScoped(session: SessionUser): boolean {
  return isBranchScoped(session) && !hasExplicitGrant(session, "investor.view.all");
}

/** The branch lock as it applies to LEAD lists: lifted by an explicitly ticked "View all leads". */
export function isLeadBranchScoped(session: SessionUser): boolean {
  return isBranchScoped(session) && !hasExplicitGrant(session, "lead.view.all");
}

/**
 * `leads <alias>` is an insurance lead: on the insurance pipeline, asking for
 * insurance, or owned by someone on the insurance team. ("Insurance" is how the
 * New lead form saves it; imports and the lead board save the key.)
 */
export function insuranceLeadSql(alias: string) {
  const col = (c: string) => sql.raw(`${alias}.${c}`);
  return sql`(
    ${col("pipeline")} = 'insurance'
    OR ${col("interest_products")} ?| ARRAY['insurance', 'Insurance', 'life_insurance', 'general_insurance', 'health_insurance']
    OR ${col("owner_id")} IN (SELECT desk_u.id FROM users desk_u WHERE desk_u.tenant_id = ${col("tenant_id")} AND 'insurance_team' = ANY(desk_u.roles))
  )`;
}

/** Not for someone who sees only their own insurance work: their leads are the ones they own. */
const seesInsuranceLeads = (s: SessionUser) => !s.insuranceOwnBook && can(s.roles, "lead.view.insurance", s.permissions);

async function isInsuranceLead(tx: Tx, session: SessionUser, leadId: string): Promise<boolean> {
  if (!seesInsuranceLeads(session)) return false;
  const r = await tx.execute(sql`
    SELECT 1 FROM leads l WHERE l.id = ${leadId}::uuid AND l.tenant_id = ${session.tenantId}::uuid AND ${insuranceLeadSql("l")} LIMIT 1
  `);
  return r.rows.length > 0;
}

export function leadScopeCondition(session: SessionUser) {
  requireLeadView(session);
  // Someone on one insurance line: the same leads, without the other line's.
  if (session.insuranceLine) return leadScopeSql(session);
  if (isLeadBranchScoped(session)) return eq(leads.branchId, session.branchId!);
  if (canViewAllLeads(session)) return undefined;
  if (seesInsuranceLeads(session)) return leadScopeSql(session);
  return eq(leads.ownerId, session.userId);
}

export function leadScopeSql(session: SessionUser, alias = "leads"): SQL {
  const book = leadBookSql(session, alias);
  return session.insuranceLine ? sql`(${book} AND ${ownLeadSql(session, alias)})` : book;
}

function leadBookSql(session: SessionUser, alias: string): SQL {
  requireLeadView(session);
  if (isLeadBranchScoped(session)) return sql`${sql.raw(`${alias}.branch_id`)} = ${session.branchId}::uuid`;
  if (canViewAllLeads(session)) return sql`TRUE`;
  const own = sql`${sql.raw(`${alias}.owner_id`)} = ${session.userId}::uuid`;
  return seesInsuranceLeads(session) ? sql`(${own} OR ${insuranceLeadSql(alias)})` : own;
}

/** A deleted lead keeps its row with this lost_reason; only Trash (lib/leads/restore.ts) may open it. */
export const DELETED_LEAD = "__deleted__";

export async function loadEditableLead(tx: Tx, session: SessionUser, leadId: string, opts?: { deleted?: boolean }) {
  requireLeadEdit(session);
  const [lead] = await tx.select().from(leads).where(and(eq(leads.id, leadId), eq(leads.tenantId, session.tenantId))).limit(1);
  if (!lead || (lead.lostReason === DELETED_LEAD && !opts?.deleted)) throw Object.assign(new Error("lead not found"), { status: 404 });
  assertOwnLeadProduct(session, lead.insuranceProduct);
  if (isBranchScoped(session)) {
    if (lead.branchId === session.branchId) return lead;
    throw Object.assign(new Error("forbidden: lead is in another branch"), { status: 403 });
  }
  if (canEditAllLeads(session)) return lead;
  if (lead.ownerId === session.userId || (await isInsuranceLead(tx, session, leadId))) return lead;
  throw Object.assign(new Error("forbidden: lead is not assigned to you"), { status: 403 });
}

/** The leads this person may change one by one: loadEditableLead's rule, for a query. */
export function leadEditSql(session: SessionUser, alias = "leads"): SQL {
  requireLeadEdit(session);
  const col = (c: string) => sql.raw(`${alias}.${c}`);
  const theirs = isBranchScoped(session) ? sql`${col("branch_id")} = ${session.branchId}::uuid`
    : canEditAllLeads(session) ? sql`TRUE`
    : sql`(${col("owner_id")} = ${session.userId}::uuid OR ${seesInsuranceLeads(session) ? insuranceLeadSql(alias) : sql`FALSE`})`;
  return sql`(COALESCE(${col("lost_reason")}, '') <> ${DELETED_LEAD} AND ${theirs} AND ${ownLeadSql(session, alias)})`;
}

export async function loadViewableLead(tx: Tx, session: SessionUser, leadId: string) {
  requireLeadView(session);
  const [lead] = await tx.select().from(leads).where(and(eq(leads.id, leadId), eq(leads.tenantId, session.tenantId))).limit(1);
  if (!lead || lead.lostReason === DELETED_LEAD || !worksOnLine(session, lineOfLeadProduct(lead.insuranceProduct))) return null;
  if (isBranchScoped(session)) return lead.branchId === session.branchId ? lead : null;
  if (canViewAllLeads(session) || lead.ownerId === session.userId || (await isInsuranceLead(tx, session, leadId))) return lead;
  return null;
}
