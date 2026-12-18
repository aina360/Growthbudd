import { handleApiError } from "@/lib/api/error-handler";
/**
 * GET /api/tasks/[id]/attachments/[attId]/download — stream a task attachment.
 * Accessed via the secure DownloadButton (blob fetch), so the route never
 * appears in the browser chrome.
 */

import { NextRequest, NextResponse } from "next/server";
import { and, eq, isNull } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { can, requireAny } from "@/lib/auth/rbac";
import { tasks, taskAttachments } from "@/db/schema";
import { getObjectBytes } from "@/lib/storage/s3";
import { taskInScope } from "@/lib/tasks/scope";
import { worksOnTask } from "@/lib/tasks/collaborators";
import { mySubTaskIds, subTaskOpensFiles } from "@/lib/tasks/sub-task-files";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string; attId: string }> }) {
  const { id, attId } = await params;
  try {
    const session = await requireSession();
    requireAny(session.roles, ["task.view.all", "task.view.assigned"], session.permissions);
    const canViewAll = can(session.roles, "task.view.all", session.permissions);

    const att = await withTenant(session.tenantId, async (tx) => {
      const [t] = await tx
        .select({ assigneeId: tasks.assigneeId, createdById: tasks.createdById, collaboratorIds: tasks.collaboratorIds, meta: tasks.meta })
        .from(tasks)
        .where(and(eq(tasks.id, id), eq(tasks.tenantId, session.tenantId)))
        .limit(1);
      if (!t) return null;
      const full = canViewAll || worksOnTask(t, session.userId) || t.createdById === session.userId || (await subTaskOpensFiles(session, t.meta));
      const mine = mySubTaskIds(t.meta, session.userId);
      if (!full && !mine.length) return null;
      if (!(await taskInScope(tx, session, id))) return null;
      const [a] = await tx
        .select()
        .from(taskAttachments)
        .where(and(eq(taskAttachments.id, attId), eq(taskAttachments.taskId, id), eq(taskAttachments.tenantId, session.tenantId), isNull(taskAttachments.deletedAt)))
        .limit(1);
      // A sub-task's assignee opens the files of their own sub-tasks.
      if (a && !full && !(a.subTaskId && mine.includes(a.subTaskId))) return null;
      return a ?? null;
    });
    if (!att) return NextResponse.json({ error: "not found" }, { status: 404 });

    const bytes = await getObjectBytes(att.storageKey);
    return new NextResponse(bytes as any, {
      status: 200,
      headers: {
        "Content-Type": att.contentType || "application/octet-stream",
        "Content-Disposition": `attachment; filename="${encodeURIComponent(att.fileName)}"`,
        "Content-Length": String(bytes.length),
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err: any) {
    return handleApiError(err);
  }
}
