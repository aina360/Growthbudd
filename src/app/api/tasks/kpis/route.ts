/**
 * GET /api/tasks/kpis — the 4-card Tasks stats ribbon (mobile parity with the web
 * page): Open / Due today / Overdue. Honours the SAME scope as the
 * list (view tab + search + priority/department/assignee + created range) so the
 * numbers move with the filters; each card pins status='open', or — with
 * `unfinished=1` (the mobile app) — any unfinished status, matching its list.
 */

import { handleApiError } from "@/lib/api/error-handler";
import { NextRequest, NextResponse } from "next/server";
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { can, requireAny } from "@/lib/auth/rbac";
import { tasks, users } from "@/db/schema";
import { taskKpiSelect, taskKpiSelectUnfinished, normalizeTaskKpis } from "@/lib/tasks/kpis";
import { subTaskAssignedToSql, taskScopeSql } from "@/lib/tasks/scope";
import { stepToMeSql } from "@/lib/tasks/own-step-server";
import { OWN_STEP_FLAG } from "@/lib/tasks/own-step";
import { loadTenantLicense } from "@/lib/auth/license";
import { worksOnSql } from "@/lib/tasks/collaborators-sql";
import { mobileTaskScope } from "@/lib/mobile/access";
import { taskSearchSql } from "@/lib/tasks/search";
import { taskFlagConds } from "@/lib/tasks/flag-filter";
import { taskTagConds } from "@/lib/tasks/tags-filter";
import { timeRangeCond } from "@/lib/filters/date-range";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  try {
    const session = await requireSession();
    requireAny(session.roles, ["task.view.all", "task.view.assigned"], session.permissions);
    const canViewAll = can(session.roles, "task.view.all", session.permissions);

    const url = new URL(req.url);
    const g = (k: string) => url.searchParams.get(k) ?? "";
    const csv = (v: string) => v.split(",").filter(Boolean);
    const q = g("q").trim();
    const view = g("view");
    const priorityFilter = csv(g("priority"));
    const deptFilter = csv(g("department"));
    const assigneeFilter = csv(g("assignee"));
    const assignedByFilter = csv(g("assigned_by")).filter((v) => /^[0-9a-f-]{36}$/i.test(v));
    const createdFrom = g("created_from") || g("created");
    const createdTo = g("created_to") || g("created_end");
    const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);

    const data = await withTenant(
      session.tenantId,
      async (tx) => {
        const conds: any[] = [eq(tasks.tenantId, session.tenantId), isNull(tasks.deletedAt)];
        // The list's scope exactly (api/tasks GET), so a count opens onto its rows.
        if (session.mobile) conds.push(mobileTaskScope(session));
        if (!canViewAll) conds.push(or(worksOnSql(session.userId), eq(tasks.createdById, session.userId), subTaskAssignedToSql(sql`${tasks.meta}`, session.userId))!);
        // view.all reaches other people's tasks only when their client / lead is in scope.
        else conds.push(await taskScopeSql(tx, session, "tasks"));
        if (view === "to_me") {
          const ownStep = (await loadTenantLicense(session.tenantId)).featureFlags?.[OWN_STEP_FLAG] === true;
          conds.push(or(worksOnSql(session.userId), stepToMeSql(ownStep, sql`${tasks.meta}`, sql`${tasks.status}`, session.userId))!);
        }
        else if (view === "by_me") conds.push(eq(tasks.createdById, session.userId));
        if (q) conds.push(await taskSearchSql(tx, session, q, sql`${users.name}`));
        if (priorityFilter.length) conds.push(inArray(tasks.priority, priorityFilter as any));
        if (deptFilter.length) conds.push(inArray(tasks.department, deptFilter as any));
        if (assigneeFilter.length) conds.push(inArray(tasks.assigneeId, assigneeFilter as any));
        if (assignedByFilter.length) conds.push(inArray(tasks.createdById, assignedByFilter));
        conds.push(...taskFlagConds(csv(g("flag")), session.userId));
        conds.push(...taskTagConds(csv(g("tags"))));
        // Entry and due ranges take a day or a day and time, India time (the page's filters).
        for (const [key, col] of [["entry", "tasks.entry_at"], ["due", "tasks.due_at"]] as const) {
          const range = timeRangeCond(Object.fromEntries(url.searchParams), key, col);
          if (range) conds.push(range);
        }
        if (isDate(createdFrom)) conds.push(sql`${tasks.createdAt} >= ${createdFrom}::date`);
        if (isDate(createdTo)) conds.push(sql`${tasks.createdAt} < (${createdTo}::date + interval '1 day')`);

        const r = await tx
          .select(g("unfinished") === "1" ? taskKpiSelectUnfinished : taskKpiSelect)
          .from(tasks)
          .leftJoin(users, eq(users.id, tasks.assigneeId))
          .where(and(...conds) as any);
        return r[0] ?? {};
      },
      { userId: session.userId, branchId: session.branchId, roles: session.roles }
    );

    return NextResponse.json(normalizeTaskKpis(data));
  } catch (err) {
    return handleApiError(err);
  }
}
