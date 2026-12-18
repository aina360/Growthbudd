import { handleApiError } from "@/lib/api/error-handler";
/**
 * Task file attachments.
 *
 *   GET  /api/tasks/[id]/attachments  — list (uploader names, the sub-task each is on)
 *   POST /api/tasks/[id]/attachments  — multipart upload (field `file`; optional
 *                                       `subTaskId` puts it on one of the task's sub-tasks)
 *
 * The person a sub-task is assigned to attaches to, and sees, the files of their
 * own sub-tasks (lib/tasks/sub-task-files.ts); the rest of the task's files stay
 * with the people who work on the task.
 *
 * Server-side upload (small files): the buffer is written to S3 under a
 * tenant-scoped key. Download is via the secure streaming route.
 */

import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, isNull } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { can, requireAny } from "@/lib/auth/rbac";
import { assertActiveLicense } from "@/lib/auth/license";
import { recordAudit, clientMetaFromHeaders } from "@/lib/audit";
import { tasks, taskAttachments, users, complianceDocuments } from "@/db/schema";
import { loadTenantLicense } from "@/lib/auth/license";
import { putObject } from "@/lib/storage/s3";
import { taskInScope } from "@/lib/tasks/scope";
import { actAs } from "@/lib/tasks/history";
import { worksOnTask } from "@/lib/tasks/collaborators";
import { findSubTask, mySubTaskIds, subTaskOpensFiles } from "@/lib/tasks/sub-task-files";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_BYTES = 25 * 1024 * 1024; // 25 MB

function ownsTask(t: { assigneeId: string | null; collaboratorIds: string[]; createdById: string | null }, userId: string): boolean {
  return worksOnTask(t, userId) || t.createdById === userId;
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await requireSession();
    requireAny(session.roles, ["task.view.all", "task.view.assigned"], session.permissions);
    const canViewAll = can(session.roles, "task.view.all", session.permissions);
    const rows = await withTenant(session.tenantId, async (tx) => {
      const [t] = await tx
        .select({ assigneeId: tasks.assigneeId, createdById: tasks.createdById, collaboratorIds: tasks.collaboratorIds, meta: tasks.meta })
        .from(tasks)
        .where(and(eq(tasks.id, id), eq(tasks.tenantId, session.tenantId)))
        .limit(1);
      if (!t) return null;
      const full = canViewAll || ownsTask(t, session.userId) || (await subTaskOpensFiles(session, t.meta));
      const mine = mySubTaskIds(t.meta, session.userId);
      if (!full && !mine.length) return null;
      if (!(await taskInScope(tx, session, id))) return null;
      const rows = await tx
        .select({ a: taskAttachments, uploaderName: users.name })
        .from(taskAttachments)
        .leftJoin(users, eq(users.id, taskAttachments.uploadedBy))
        .where(and(eq(taskAttachments.taskId, id), eq(taskAttachments.tenantId, session.tenantId), isNull(taskAttachments.deletedAt)))
        .orderBy(desc(taskAttachments.createdAt));
      // Someone here only for their sub-tasks sees those sub-tasks' files.
      return full ? rows : rows.filter((r) => r.a.subTaskId && mine.includes(r.a.subTaskId));
    });
    if (rows === null) return NextResponse.json({ error: "not found" }, { status: 404 });
    return NextResponse.json({ attachments: rows.map((r) => ({ ...r.a, uploaderName: r.uploaderName })) });
  } catch (err: any) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await requireSession();
    requireAny(session.roles, ["task.edit.all", "task.edit.assigned"], session.permissions);
    await assertActiveLicense(session.tenantId, session.roles);
    const canEditAll = can(session.roles, "task.edit.all", session.permissions);
    const clientMeta = clientMetaFromHeaders(req.headers);

    const form = await req.formData().catch(() => null);
    const file = form?.get("file");
    const subTaskRaw = form?.get("subTaskId");
    const subTaskId = typeof subTaskRaw === "string" && subTaskRaw.trim() ? subTaskRaw.trim().slice(0, 80) : null;
    if (!file || typeof file === "string") return NextResponse.json({ error: "file required" }, { status: 400 });
    if (file.size > MAX_BYTES) return NextResponse.json({ error: "file exceeds 25 MB" }, { status: 400 });
    const safeName = (file.name || "attachment").replace(/[^\w.\- ]+/g, "_").slice(0, 180);
    const buf = Buffer.from(await file.arrayBuffer());
    // Tenant-scoped key; a random segment keeps two same-name, same-size files
    // (several picked at once) from overwriting each other.
    const rand = crypto.randomUUID().slice(0, 12);
    const storageKey = `tenants/${session.tenantId}/tasks/${id}/${rand}-${safeName}`;

    const outcome = await withTenant(session.tenantId, async (tx) => {
      await actAs(tx, session.userId); // the task timeline credits this person
      const [t] = await tx
        .select({
          assigneeId: tasks.assigneeId, createdById: tasks.createdById, collaboratorIds: tasks.collaboratorIds,
          meta: tasks.meta, title: tasks.title, relatedInvestorId: tasks.relatedInvestorId, subjectType: tasks.subjectType, subjectId: tasks.subjectId,
        })
        .from(tasks)
        .where(and(eq(tasks.id, id), eq(tasks.tenantId, session.tenantId)))
        .limit(1);
      if (!t) return "not_found" as const;
      const subTask = subTaskId ? findSubTask(t.meta, subTaskId) : null;
      if (subTaskId && !subTask) return "no_sub_task" as const;
      // The sub-task's own assignee may attach to it, whoever else works on the task.
      const onOwnSubTask = !!subTask && subTask.assigneeId === session.userId;
      if (!canEditAll && !ownsTask(t, session.userId) && !onOwnSubTask && !(await subTaskOpensFiles(session, t.meta))) return "forbidden" as const;
      if (!(await taskInScope(tx, session, id))) return "not_found" as const;

      await putObject(storageKey, buf, file.type || "application/octet-stream");

      const [row] = await tx
        .insert(taskAttachments)
        .values({
          tenantId: session.tenantId,
          taskId: id,
          uploadedBy: session.userId,
          fileName: safeName,
          contentType: file.type || null,
          sizeBytes: file.size,
          storageKey,
          subTaskId,
        })
        .returning();

      // taskFilesToClientDocs: a file on a client's task also lands in that
      // client's Documents (Investment Options, 2026-12-07). Its own copy, so
      // removing it from the task never breaks the client's document.
      const clientId = t.relatedInvestorId ?? (t.subjectType === "investor" ? t.subjectId : null);
      if (clientId && (await loadTenantLicense(session.tenantId)).featureFlags?.taskFilesToClientDocs === true) {
        const docKey = `tenants/${session.tenantId}/investors/${clientId}/task-files/${rand}-${safeName}`;
        await putObject(docKey, buf, file.type || "application/octet-stream");
        await tx.insert(complianceDocuments).values({
          tenantId: session.tenantId,
          category: "other",
          name: safeName,
          description: `From task: ${t.title}`.slice(0, 500),
          storageKey: docKey,
          mimeType: file.type || null,
          sizeBytes: String(file.size),
          relatedEntityType: "investor",
          relatedEntityId: clientId,
          tags: ["client", "task"],
          uploadedByUserId: session.userId,
        } as any);
      }
      await recordAudit(tx, {
        tenantId: session.tenantId,
        actorUserId: session.userId,
        action: "task.attachment.add",
        entityType: "task",
        entityId: id,
        after: { attachmentId: row.id, fileName: safeName, ...(subTask ? { subTaskId, subTask: subTask.text } : {}) } as any,
        ...clientMeta,
      });
      return { attachment: row } as const;
    });

    if (outcome === "not_found") return NextResponse.json({ error: "not found" }, { status: 404 });
    if (outcome === "no_sub_task") return NextResponse.json({ error: "That sub-task is no longer on this task" }, { status: 400 });
    if (outcome === "forbidden") return NextResponse.json({ error: "you can only attach to your own tasks" }, { status: 403 });
    return NextResponse.json(outcome, { status: 201 });
  } catch (err: any) {
    return handleApiError(err);
  }
}
