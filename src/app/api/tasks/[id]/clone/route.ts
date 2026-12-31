/**
 * POST /api/tasks/[id]/clone — the same task again, open, for the person to change.
 *
 * The copy is made by the create route itself (POST /api/tasks, as the assistant's approvals do),
 * so permissions, branch limits, the draft Business entry, notifications and the audit row are
 * those of a new task. What is copied: lib/tasks/clone.
 */

import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { handleApiError } from "@/lib/api/error-handler";
import { withTenant } from "@/db/client";
import { tasks, users } from "@/db/schema";
import { requireSession } from "@/lib/auth/session";
import { can, requireAny } from "@/lib/auth/rbac";
import { taskInScope } from "@/lib/tasks/scope";
import { worksOnTask } from "@/lib/tasks/collaborators";
import { cloneTaskBody } from "@/lib/tasks/clone";
import { POST as createTask } from "../../route";

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await requireSession();
    requireAny(session.roles, ["task.edit.all", "task.edit.assigned"], session.permissions);
    const canViewAll = can(session.roles, "task.view.all", session.permissions);
    const source = await withTenant(session.tenantId, async (tx) => {
      if (!(await taskInScope(tx, session, id))) return null;
      const [task] = await tx.select().from(tasks).where(and(eq(tasks.id, id), eq(tasks.tenantId, session.tenantId))).limit(1);
      if (!task || task.deletedAt) return null;
      // As opening the whole task: their own, one they work on, or a firm-wide viewer.
      if (!canViewAll && task.createdById !== session.userId && !worksOnTask(task, session.userId)) return null;
      const active = await tx.select({ id: users.id }).from(users).where(and(eq(users.tenantId, session.tenantId), eq(users.status, "active")));
      return { task, active: new Set(active.map((u) => u.id)) };
    });
    if (!source) return NextResponse.json({ error: "not found" }, { status: 404 });

    const headers = new Headers(req.headers);
    headers.set("content-type", "application/json");
    headers.delete("content-length");
    const body = cloneTaskBody(source.task, { userId: session.userId, active: source.active });
    return await createTask(new NextRequest(new URL("/api/tasks", req.url), { method: "POST", headers, body: JSON.stringify(body) }));
  } catch (err: any) {
    return handleApiError(err);
  }
}
