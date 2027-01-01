/**
 * Several leads or clients at once for the insurance desk. Its people do not
 * hold "edit all", so each ticked record is held to the rule for changing it on
 * its own page; the rest are left as they were and counted. Server only.
 */

import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { investors, leads, users } from "@/db/schema";
import { INSURANCE_DESK_FLAG } from "@/lib/auth/insurance-desk";
import { loadTenantLicense } from "@/lib/auth/license";
import { can } from "@/lib/auth/rbac";
import type { SessionUser } from "@/lib/auth/session";
import { investorScopeCondition, seesInsuranceClients } from "@/lib/investors/access";
import { insuranceLeadSql, isBranchScoped, leadEditSql } from "@/lib/leads/access";
import { INSURANCE_LEADS_FLAG, type LeadStatusKey } from "./leads/core";
import { setInsuranceLeadStatus } from "./leads/service";
import { ownLeadSql, TEAM_LINES_FLAG } from "./staff-line";

const flagOn = async (s: SessionUser, flag: string) => (await loadTenantLicense(s.tenantId, s.roles)).featureFlags?.[flag] === true;

/** May this person change several insurance leads at once without "edit all"? */
export const deskMayBulkLeads = async (s: SessionUser): Promise<boolean> =>
  can(s.roles, "lead.edit.assigned", s.permissions) && can(s.roles, "lead.view.insurance", s.permissions) && flagOn(s, INSURANCE_LEADS_FLAG);

/** May this person give several insurance clients another RM without "edit all"? */
export const deskMayBulkClients = async (s: SessionUser): Promise<boolean> =>
  can(s.roles, "investor.edit.assigned", s.permissions) && seesInsuranceClients(s) && flagOn(s, INSURANCE_DESK_FLAG);

/** Of these leads, the insurance ones this person may change one by one. */
export async function deskLeads(tx: Tx, s: SessionUser, ids: string[]): Promise<string[]> {
  const rows = await tx.select({ id: leads.id }).from(leads)
    .where(and(eq(leads.tenantId, s.tenantId), inArray(leads.id, ids), insuranceLeadSql("leads"), leadEditSql(s, "leads")));
  return rows.map((l) => l.id);
}

/** Of these leads, the ones the new owner works on: someone on one line is not given the other line's. */
export async function leadsForOwner(tx: Tx, s: SessionUser, ids: string[], ownerId: string): Promise<string[]> {
  const [owner] = await tx.select({ status: users.status, line: users.insuranceLine }).from(users).where(and(eq(users.id, ownerId), eq(users.tenantId, s.tenantId))).limit(1);
  if (owner?.status !== "active") throw Object.assign(new Error("Choose an active team member as the owner."), { status: 400 });
  if (!owner.line || !(await flagOn(s, TEAM_LINES_FLAG))) return ids;
  const rows = await tx.select({ id: leads.id }).from(leads)
    .where(and(eq(leads.tenantId, s.tenantId), inArray(leads.id, ids), ownLeadSql({ insuranceLine: owner.line as SessionUser["insuranceLine"] }, "leads")));
  return rows.map((l) => l.id);
}

/** Put the insurance leads this person may change in one status. A lead that cannot take it (already a client, no insurance product) stays as it is. Returns how many changed. */
export async function setLeadStatuses(
  tx: Tx, s: SessionUser, ids: string[], to: { status: LeadStatusKey; reason: string | null }, meta: Parameters<typeof setInsuranceLeadStatus>[4],
): Promise<number> {
  const rows = await tx.select().from(leads).where(and(eq(leads.tenantId, s.tenantId), inArray(leads.id, ids), leadEditSql(s, "leads")));
  let changed = 0;
  for (const lead of rows) {
    if (!lead.insuranceProduct || lead.convertedInvestorId) continue;
    try {
      if ((await setInsuranceLeadStatus(tx, s, lead, to, meta)) !== lead) changed++;
    } catch (e) {
      // 409: this lead's journey does not take the move. Anything else is a fault.
      if ((e as { status?: number }).status !== 409) throw e;
    }
  }
  return changed;
}

/**
 * Of these clients, the ones the desk may give another RM: those this person
 * sees, looked after by them or by someone on the insurance team. A family moves
 * together, so a client whose family has a member with any other RM stays put;
 * for someone who sees only their own work, a teammate is such an RM too, unless
 * the client has the same one.
 */
export async function deskClients(tx: Tx, s: SessionUser, ids: string[]): Promise<string[]> {
  const theirs = (alias: string): SQL => {
    const col = (c: string) => sql.raw(`${alias}.${c}`);
    if (isBranchScoped(s)) return sql`${col("branch_id")} = ${s.branchId}::uuid`;
    return sql`(${col("rm_id")} = ${s.userId}::uuid OR ${col("rm_id")} IN
      (SELECT desk_u.id FROM users desk_u WHERE desk_u.tenant_id = ${s.tenantId}::uuid AND 'insurance_team' = ANY(desk_u.roles)))`;
  };
  const kin = s.insuranceOwnBook && !isBranchScoped(s) ? sql`(kin.rm_id = ${s.userId}::uuid OR kin.rm_id = investors.rm_id)` : theirs("kin");
  const rows = await tx.select({ id: investors.id }).from(investors).where(and(
    await investorScopeCondition(tx, s),
    eq(investors.tenantId, s.tenantId), inArray(investors.id, ids), sql`investors.deleted_at IS NULL AND investors.merged_into_id IS NULL`, theirs("investors"),
    sql`NOT EXISTS (SELECT 1 FROM investors kin WHERE kin.tenant_id = investors.tenant_id AND kin.family_id = investors.family_id AND kin.id <> investors.id
      AND kin.deleted_at IS NULL AND kin.merged_into_id IS NULL AND kin.rm_id IS NOT NULL AND NOT ${kin})`,
  ));
  return rows.map((i) => i.id);
}
