import { sql } from "drizzle-orm";
import { withTenant, type Tx } from "@/db/client";
import type { SessionUser } from "@/lib/auth/jwt";
import { mobileFirmAccess, mobileMeetingScope, mobileTaskScope } from "./access";
import { loadViewableInvestor } from "@/lib/investors/access";
import { loadViewableLead } from "@/lib/leads/access";
import { loadTenantLicense } from "@/lib/auth/license";
import { TASK_ANY_BRANCH_FLAG } from "@/lib/tasks/any-branch";

/** Guard parent records for ALL detail and child routes, including comments/time. */
export async function assertMobileRecordPath(s: SessionUser, pathname: string) {
  if (!s.mobile) return;
  try { pathname = decodeURIComponent(pathname); }
  catch { throw Object.assign(new Error("Invalid record path"), { status: 400 }); }
  const match = /^\/api\/(tasks|review-meetings)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\/|$)/i.exec(pathname);
  if (!match) return;
  const table = match[1] === "tasks" ? "tasks" : "review_meetings";
  const visible = await withTenant(s.tenantId, async tx => (await tx.execute(sql`SELECT id FROM ${sql.raw(table)}
    WHERE tenant_id = ${s.tenantId}::uuid AND id = ${match[2]}::uuid
    AND ${table === "tasks" ? mobileTaskScope(s) : mobileMeetingScope(s, "review_meetings")} LIMIT 1`)).rows[0]);
  if (!visible) throw Object.assign(new Error("Record not found"), { status: 404 });
}

export async function assertMobileAssignee(tx: Tx, s: SessionUser, id: string) {
  if (!s.mobile) return;
  await assertAssigneeInBranch(tx, s, id);
}

/**
 * Who someone without task.edit.all may give a task to — the same rule on the
 * web and in the mobile app (2026-11-21, the user's call; the web used to allow
 * only themselves): themselves, or an active teammate in their own branch.
 * Owner, ops and back office may choose anyone in the firm. So may everyone
 * where the firm's `taskAssignAnyBranch` switch is on (We Care: a branch of one
 * person had nobody to give a task to).
 */
export async function assertAssigneeInBranch(tx: Tx, s: SessionUser, id: string) {
  const anyBranch = (await loadTenantLicense(s.tenantId)).featureFlags?.[TASK_ANY_BRANCH_FLAG] === true;
  const allowed = anyBranch || mobileFirmAccess(s) ? sql`TRUE` : sql`(id = ${s.userId}::uuid OR ${s.branchId ? sql`branch_id = ${s.branchId}::uuid` : sql`FALSE`})`;
  const found = (await tx.execute(sql`SELECT id FROM users WHERE tenant_id = ${s.tenantId}::uuid
    AND id = ${id}::uuid AND status = 'active' AND ${allowed}`)).rows[0];
  if (!found) throw Object.assign(new Error(anyBranch ? "You can assign a task to an active team member" : "You can assign a task to yourself or to an active teammate in your branch"), { status: 403 });
}

export async function assertMobileSubjects(tx: Tx, s: SessionUser, body: {
  relatedInvestorId?: string; relatedLeadId?: string; subjectType?: string; subjectId?: string | null;
}) {
  if (!s.mobile) return;
  const investorIds = new Set([body.relatedInvestorId, body.subjectType === "investor" ? body.subjectId : null].filter(Boolean));
  const leadIds = new Set([body.relatedLeadId, body.subjectType === "lead" ? body.subjectId : null].filter(Boolean));
  for (const id of investorIds) if (!await loadViewableInvestor(tx, s, id!)) throw Object.assign(new Error("Client not found"), { status: 404 });
  for (const id of leadIds) if (!await loadViewableLead(tx, s, id!)) throw Object.assign(new Error("Lead not found"), { status: 404 });
}
