import { sql } from "drizzle-orm";
import type { SessionUser } from "@/lib/auth/session";
import type { MetricScope } from "@/lib/metrics";
import { can, SHARED_BOOK_MARKER, type Capability } from "@/lib/auth/rbac";
import { collaboratorSql, worksOnSql } from "@/lib/tasks/collaborators-sql";

/**
 * The mobile app's own-book rule (the firm's decision, kept 2026-12-16):
 * on the phone an RM sees their own book and a branch head their branch, even
 * where the web shows more — owner, ops and back office see the firm.
 *
 * What the CRM grants still reaches the app (same decision): a capability the
 * owner TICKED for this person beyond their roles' defaults widens the app the
 * way it widens the web, and a capability UNTICKED for a firm-wide role takes
 * the firm view away. The firm's shared-book switches are applied in
 * lib/investors/access.ts (mobileOwnBookApplies).
 */
const FIRM_ROLES = ["owner", "ops", "back_office"];

export function mobileFirmAccess(s: SessionUser) { return s.roles.some(r => FIRM_ROLES.includes(r)); }

function customised(s: SessionUser) { return !s.roles.includes("owner") && (s.permissions?.length ?? 0) > 0; }

/** `cap` was ticked for this person in "Customize access permissions" and their roles do not give it by default. */
export function mobileStepUp(s: SessionUser, cap: Capability): boolean {
  if (!customised(s) || !s.permissions!.includes(cap)) return false;
  return !can(s.roles.filter(r => r !== SHARED_BOOK_MARKER), cap);
}

/** Does this viewer see the whole firm for `cap` in the app? */
export function mobileSeesAll(s: SessionUser, cap: Capability): boolean {
  if (s.roles.includes("owner")) return true;
  if (mobileFirmAccess(s)) return !customised(s) || s.permissions!.includes(cap);
  return mobileStepUp(s, cap);
}

/** A branch head locked to a branch in the app (no branch → treated as their own work, never nothing). */
function appBranch(s: SessionUser): string | null {
  return s.roles.includes("branch_head") && s.branchId ? s.branchId : null;
}

export function mobileActivityScope(s: SessionUser, alias = "a") {
  if (mobileSeesAll(s, "dashboard.view.owner")) return sql`TRUE`;
  const branch = appBranch(s);
  if (branch) return sql`${sql.raw(`${alias}.branch_id`)} = ${branch}::uuid`;
  return sql`${sql.raw(`${alias}.owner_user_id`)} = ${s.userId}::uuid`;
}

export function mobileOwnerScope(s: SessionUser, ownerColumn: string, cap: Capability = "investor.view.all") {
  if (mobileSeesAll(s, cap)) return sql`TRUE`;
  const branch = appBranch(s);
  if (branch) return sql`${sql.raw(ownerColumn)} IN
    (SELECT id FROM users WHERE tenant_id = ${s.tenantId}::uuid AND branch_id = ${branch}::uuid)`;
  return sql`${sql.raw(ownerColumn)} = ${s.userId}::uuid`;
}

/** The viewer's own tasks — the web's definition (lib/tasks/scope.ts `own`), escalations included. */
function ownTasks(s: SessionUser, alias: string) {
  const c = (x: string) => sql.raw(`${alias}.${x}`);
  return sql`(${worksOnSql(s.userId, alias)} OR ${c("created_by_id")} = ${s.userId}::uuid
    OR ${c("meta")}->'checklist' @> ${JSON.stringify([{ assigneeId: s.userId }])}::jsonb
    OR (${c("meta")} -> 'escalation' -> 'to') ? ${s.userId})`;
}

export function mobileTaskScope(s: SessionUser, alias = "tasks") {
  if (mobileSeesAll(s, "task.view.all")) return sql`TRUE`;
  const branch = appBranch(s);
  if (branch) return sql`(${mobileOwnerScope(s, `${alias}.assignee_id`, "task.view.all")} OR ${collaboratorSql(s.userId, alias)} OR ${ownTasks(s, alias)})`;
  return ownTasks(s, alias);
}

/**
 * The app's viewer scope as a lib/metrics MetricScope — firm, the branch (a
 * branch head: clients of the branch, work of its people) or the viewer's own
 * book — so the app's figures are the dashboards'. A ticked owner view, "View
 * all clients" or "All branches" opens the firm, as on the web.
 */
export function mobileMetricScope(s: SessionUser): MetricScope {
  if (mobileSeesAll(s, "dashboard.view.owner") || mobileStepUp(s, "investor.view.all") || mobileStepUp(s, "dashboard.view.all_branches")) return { tenantId: s.tenantId };
  const branch = appBranch(s);
  if (branch) return { tenantId: s.tenantId, branchIds: [branch] };
  return { tenantId: s.tenantId, rmIds: [s.userId] };
}

/**
 * Meetings the viewer's scope covers: the RM's own, AND the ones a team member
 * in scope attends (the CRM's rule of 2026-10-01 — an attendee sees the
 * meeting in their meetings, calendar and day). `alias` is review_meetings.
 */
export function mobileMeetingScope(s: SessionUser, alias = "m") {
  const rm = sql.raw(`${alias}.rm_id`);
  const att = sql.raw(`COALESCE(${alias}.attendees, '[]'::jsonb)`);
  if (mobileSeesAll(s, "review_meeting.manage.all")) return sql`TRUE`;
  const mine = sql`(${rm} = ${s.userId}::uuid OR ${att} @> ${JSON.stringify([{ kind: "user", refId: s.userId }])}::jsonb)`;
  const branch = appBranch(s);
  if (branch) {
    const branchUsers = sql`SELECT id FROM users WHERE tenant_id = ${s.tenantId}::uuid AND branch_id = ${branch}::uuid`;
    return sql`(${mine} OR ${rm} IN (${branchUsers}) OR EXISTS (
      SELECT 1 FROM jsonb_array_elements(${att}) a
       WHERE a->>'kind' = 'user' AND a->>'refId' IN (SELECT id::text FROM users WHERE tenant_id = ${s.tenantId}::uuid AND branch_id = ${branch}::uuid)))`;
  }
  return mine;
}
