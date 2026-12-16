import { handleApiError } from "@/lib/api/error-handler";
/**
 * GET /api/mobile/approvals — the app's Approvals inbox: everything waiting on
 * the VIEWER'S decision, in one list.
 *
 *   tasks   awaiting sign-off whose approver is me — the task's creator, or
 *           anyone with task.view.all (the rule of PATCH /api/tasks/[id])
 *   leave   requested leave I may decide — owner / branch head any, else my
 *           direct reports; never my own unless I am the owner
 *           (PATCH /api/leave-applications/[id])
 *   claims  submitted reimbursement claims I may decide — payroll.manage any,
 *           else my direct reports; never my own (canDecideClaim)
 *
 * Deciding stays on those routes; this only lists, oldest first.
 */

import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { mobileSeesAll, mobileTaskScope } from "@/lib/mobile/access";
import { taskInScopeSql } from "@/lib/tasks/scope";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- raw SQL rows
type Row = Record<string, any>;

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const session = await requireSession();
    const uid = session.userId;
    const roles = session.roles;
    const taskAll = can(roles, "task.view.all", session.permissions);
    const leaveAll = roles.some((r) => r === "owner" || r === "branch_head");
    const isOwner = roles.includes("owner");
    const claimAll = can(roles, "payroll.manage", session.permissions);

    const data = await withTenant(session.tenantId, async (tx) => {
      const rows = async (q: any): Promise<any[]> => {
        try { return (await tx.execute(q)).rows as Row[]; } catch { return []; }
      };

      const tasks = await rows(sql`
        SELECT t.id, t.title, t.updated_at AS at, u.name AS who
        FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id
        WHERE t.tenant_id = ${session.tenantId}::uuid
          AND t.approval_status = 'pending' AND t.deleted_at IS NULL
          AND ${taskAll
            // Only sign-offs this person can also open in the app (the same scope as its Tasks list).
            ? (mobileSeesAll(session, "task.view.all")
              ? await taskInScopeSql(tx, session, "t")
              : sql`(t.created_by_id = ${uid}::uuid OR (${mobileTaskScope(session, "t")} AND ${await taskInScopeSql(tx, session, "t")}))`)
            : sql`t.created_by_id = ${uid}::uuid`}
        ORDER BY t.updated_at ASC LIMIT 100`);

      const leave = await rows(sql`
        SELECT l.id, l.leave_type, l.duration, l.from_date::text AS from_date, l.to_date::text AS to_date,
               l.no_of_days::float AS days, l.reason, l.created_at AS at, u.name AS who
        FROM leave_applications l JOIN users u ON u.id = l.employee_user_id
        WHERE l.tenant_id = ${session.tenantId}::uuid AND l.status = 'requested'
          AND ${isOwner ? sql`TRUE` : sql`l.employee_user_id <> ${uid}::uuid`}
          AND ${leaveAll ? sql`TRUE` : sql`u.reporting_manager_id = ${uid}::uuid`}
        ORDER BY l.from_date ASC LIMIT 100`);

      const claims = await rows(sql`
        SELECT c.id, c.category, c.claim_date::text AS claim_date, c.amount::float AS amount,
               c.description, c.created_at AS at, u.name AS who
        FROM reimbursement_claims c JOIN users u ON u.id = c.user_id
        WHERE c.tenant_id = ${session.tenantId}::uuid AND c.status = 'submitted'
          AND c.user_id <> ${uid}::uuid
          AND ${claimAll ? sql`TRUE` : sql`u.reporting_manager_id = ${uid}::uuid`}
        ORDER BY c.created_at ASC LIMIT 100`);

      return { tasks, leave, claims };
    });

    return NextResponse.json({ ...data, total: data.tasks.length + data.leave.length + data.claims.length });
  } catch (err) {
    return handleApiError(err);
  }
}
