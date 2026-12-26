import { handleApiError } from "@/lib/api/error-handler";
/**
 * PATCH /api/tasks/[id]/sub-tasks/[subTaskId] { done, remark? } — finish (or
 * reopen) one sub-task. Only that step is written, under the task's lock, so
 * two people finishing their steps together never undo each other. For the
 * step's own person, whoever works on the task, its creator, or a manager.
 */

import { NextRequest, NextResponse } from "next/server";
import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { tasks, taskChecklist, users } from "@/db/schema";
import { requireSession } from "@/lib/auth/session";
import { can, requireAny } from "@/lib/auth/rbac";
import { assertActiveLicense, loadTenantLicense } from "@/lib/auth/license";
import { clientMetaFromHeaders, recordAudit } from "@/lib/audit";
import { actAs } from "@/lib/tasks/history";
import { taskInScope } from "@/lib/tasks/scope";
import { worksOnTask } from "@/lib/tasks/collaborators";
import { openSubTasksAsTasks } from "@/lib/tasks/carry-sub-tasks";
import { OWN_STEP_FLAG, withStatus } from "@/lib/tasks/own-step";
import { notifyStepsDone } from "@/lib/tasks/own-step-server";

export const dynamic = "force-dynamic";

const Body = z.object({ done: z.boolean(), remark: z.string().trim().max(2000).optional() });

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string; subTaskId: string }> }) {
  try {
    const session = await requireSession();
    requireAny(session.roles, ["task.edit.all", "task.edit.assigned"], session.permissions);
    await assertActiveLicense(session.tenantId);
    const { id, subTaskId } = await params;
    if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "not found" }, { status: 404 });
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "invalid input" }, { status: 400 });
    const { done, remark } = parsed.data;
    const own = (await loadTenantLicense(session.tenantId)).featureFlags?.[OWN_STEP_FLAG] === true;

    const out = await withTenant(session.tenantId, async (tx) => {
      await actAs(tx, session.userId);
      await tx.execute(sql`SELECT 1 FROM tasks WHERE id = ${id}::uuid AND tenant_id = ${session.tenantId}::uuid FOR UPDATE`);
      const [task] = await tx.select().from(tasks).where(and(eq(tasks.id, id), eq(tasks.tenantId, session.tenantId), isNull(tasks.deletedAt))).limit(1);
      if (!task || !(await taskInScope(tx, session, id))) return { status: 404 as const, error: "not found" };
      const before = taskChecklist(task.meta);
      const step = before.find((c) => c.id === subTaskId);
      if (!step) return { status: 404 as const, error: "This sub-task is no longer on the task." };
      const mayEdit = step.assigneeId === session.userId || task.createdById === session.userId
        || worksOnTask(task, session.userId) || can(session.roles, "task.edit.all", session.permissions);
      if (!mayEdit) return { status: 403 as const, error: "This sub-task is not assigned to you." };

      const checklist = before.map((c) => (c.id === subTaskId
        ? { ...withStatus(c, done, new Date().toISOString()), ...(remark !== undefined ? { remark } : {}) }
        : c));
      await tx.update(tasks)
        .set({ meta: { ...((task.meta as Record<string, unknown>) ?? {}), checklist }, updatedAt: new Date() })
        .where(and(eq(tasks.id, id), eq(tasks.tenantId, session.tenantId)));
      const clientMeta = clientMetaFromHeaders(req.headers);
      await recordAudit(tx, {
        tenantId: session.tenantId, actorUserId: session.userId, action: "task.update", entityType: "task", entityId: id,
        before: { subTask: step.text, status: step.status ?? null },
        after: { subTask: step.text, status: done ? "completed" : "in_progress", ...(remark ? { remark } : {}) },
        ...clientMeta,
      });
      if (own) {
        const [me] = await tx.select({ name: users.name }).from(users).where(eq(users.id, session.userId)).limit(1);
        await notifyStepsDone(tx, { tenantId: session.tenantId, actorId: session.userId, actorName: me?.name ?? "A teammate", task, before, after: checklist });
      }
      // As the task's own save does when a finished task's sub-tasks change.
      if (task.status === "completed") await openSubTasksAsTasks(tx, { tenantId: session.tenantId, taskIds: [id], actorUserId: session.userId, clientMeta });
      return { status: 200 as const, checklist };
    });
    if (out.status !== 200) return NextResponse.json({ error: out.error }, { status: out.status });
    return NextResponse.json({ checklist: out.checklist });
  } catch (err) {
    return handleApiError(err);
  }
}
