import { handleApiError } from "@/lib/api/error-handler";
/**
 * Single-task endpoints.
 *
 *   GET    /api/tasks/[id]   — fetch one task
 *   PATCH  /api/tasks/[id]   — update status, priority, due, assignee
 *   DELETE /api/tasks/[id]   — soft cancel (status='cancelled')
 */

import { NextRequest, NextResponse } from "next/server";
import { openInfoRequest } from "@/lib/tasks/info-request";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { withIdempotentMutation } from "@/lib/api/idempotent-mutation";
import { requireSession } from "@/lib/auth/session";
import { can, requireAny } from "@/lib/auth/rbac";
import { assertActiveLicense } from "@/lib/auth/license";
import { recordAudit, clientMetaFromHeaders } from "@/lib/audit";
import { createNotification } from "@/lib/notifications/create";
import { assertMobileAssignee, assertMobileSubjects } from "@/lib/mobile/record-access";
import { loadViewableInvestor } from "@/lib/investors/access";
import { loadViewableLead } from "@/lib/leads/access";
import { spawnNextOccurrence } from "@/lib/tasks/recurrence";
import { openSubTasksAsTasks } from "@/lib/tasks/carry-sub-tasks";
import { OWN_STEP_FLAG, isStepOnly, mergeOwnSteps } from "@/lib/tasks/own-step";
import { notifyStepsDone } from "@/lib/tasks/own-step-server";
import { notifyWatchers } from "@/lib/tasks/watchers";
import { taskInScope } from "@/lib/tasks/scope";
import { actAs } from "@/lib/tasks/history";
import { clashBody, findTaskSheetClash } from "@/lib/sheet/conflict-server";
import { taskCells } from "@/lib/sheet/tasks";
import { sopsForTask } from "@/lib/practice/sop-links";
import { syncTaskBusinessEntry } from "@/lib/business/create-entry";
import { applyRequestLines, requestAllowed, requestClientId, requestMark, rowMark, setRowStatus, setRowsBooked, storedLines } from "@/lib/tasks/request-edit";
import { bookableLines, hasTxnStatus, txnStatusOf, type TableLine, type TxnStatus } from "@/lib/tasks/request-table-rules";
import { categoryOfType } from "@/lib/tasks/request-types";
import { RequestEdit, RowStatus } from "@/lib/tasks/request-line-input";
import { LEAD_REQUESTS_FLAG, SERVICE_ROW_STATUS_FLAG, requestLeadId } from "@/lib/tasks/lead-requests";
import { nameRequestLines } from "@/lib/tasks/request-lines-server";
import { lineProblem } from "@/lib/tasks/request-lines";
import { bookRowsOnStatus, bookingKeyOf, rebookBusinessFromLines } from "@/lib/tasks/book-business";
import { ENTRY_ON_STATUS_FLAG, entryFollowsStatus, entryIdsOf, entryStatusProblem } from "@/lib/business/entry-on-status";
import { loadTenantLicense } from "@/lib/auth/license";
import { TASK_WORK_STATUS_FLAG, WORK_STATUS_KEYS, isFinancialTask, statusForWorkStatus, workStatusLabel, workStatusNeedsReason } from "@/lib/tasks/work-status";
import { workScopeOf } from "@/lib/tasks/status-choices";
import { metaWithStatuses, rowSyncScope, rowsRead, taskMoveForRows, taskMoveTo, withStatuses, type SharedStatus } from "@/lib/tasks/row-status-sync";
import { rowsFollowTask } from "@/lib/tasks/row-status-sync-server";
import { formatDate } from "@/lib/format";
import { TASK_OWNER_FLAG } from "@/lib/tasks/owner";
import { resolveTaskOwner } from "@/lib/tasks/owner-server";
import { tasks, users, taskChecklist, type TaskChecklistItem } from "@/db/schema";
import { MAX_COLLABORATORS, cleanCollaborators, collaboratorsOf, sameMembers, worksOnTask } from "@/lib/tasks/collaborators";
import { assertCollaborators } from "@/lib/tasks/collaborators-server";
import { notifyCollaboratorsAdded } from "@/lib/tasks/collaborator-notify";

export const dynamic = "force-dynamic";

/** The assignee or the creator: who may delete it and change who is on it.
 *  Reading and editing are also open to collaborators (worksOnTask). */
function ownsTask(task: { assigneeId: string | null; createdById: string | null }, userId: string): boolean {
  return task.assigneeId === userId || task.createdById === userId;
}

/** True if the user is delegated any sub-task on this task — grants them read +
 *  edit access to the parent task (so they can see it and update their step). */
function isSubtaskAssignee(task: { meta: unknown }, userId: string): boolean {
  return taskChecklist(task.meta).some((c) => c.assigneeId === userId);
}

const Patch = z.object({
  title: z.string().min(2).max(200).optional(),
  description: z.string().optional(),
  status: z.enum(["open", "in_progress", "blocked", "completed", "cancelled"]).optional(),
  priority: z.enum(["low", "normal", "high", "urgent"]).optional(),
  assigneeId: z.string().uuid().optional(),
  /** The whole list of collaborators (an empty list removes them all). */
  collaboratorIds: z.array(z.string().uuid()).max(MAX_COLLABORATORS).optional(),
  dueAt: z.string().optional(),
  entryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  /** The moment of entry (ISO instant). entry_date follows it — a trigger, migration 0376. */
  entryAt: z.string().datetime({ offset: true }).optional(),
  // Module 18 — explicit related entity + department + remarks
  // null unlinks (the task page's Related section).
  relatedInvestorId: z.string().uuid().nullable().optional(),
  relatedLeadId: z.string().uuid().nullable().optional(),
  relatedServiceRequestId: z.string().uuid().nullable().optional(),
  relatedMeetingId: z.string().uuid().nullable().optional(),
  department: z
    .enum([
      "sales",
      "operations",
      "back_office",
      "compliance",
      "marketing",
      "advisory",
      "support",
      "leadership",
      "other",
    ])
    .optional(),
  remarks: z.string().max(20000).optional(),
  /** Approval loop. `requiresApproval` toggles the loop on/off (creator/owner).
   *  `approvalAction` drives the lifecycle: assignee `submit`s → approver
   *  `approve`s (→ completed) or `reject`s (→ reopened) with an optional note. */
  requiresApproval: z.boolean().optional(),
  approvalAction: z.enum(["submit", "approve", "reject"]).optional(),
  approvalNote: z.string().max(2000).optional(),
  /** Per-task reminder — absolute ISO time (null clears it). Editing it re-arms. */
  remindAt: z.string().nullable().optional(),
  /** Planned effort in minutes (time tracking). */
  estimateMinutes: z.number().int().min(0).max(100000).nullable().optional(),
  /** Free-form tags. */
  tags: z.array(z.string().min(1).max(40)).max(30).optional(),
  /** Dependency — task that blocks this one (null clears it). */
  blockedByTaskId: z.string().uuid().nullable().optional(),
  /** Action points (checklist). Stored under meta.checklist — no schema column.
   *  Every per-item field is validated so none are silently stripped on save
   *  (status / remark / actionDate + the delegate assignee). */
  checklist: z
    .array(
      z.object({
        id: z.string().max(64),
        text: z.string().min(1).max(500),
        done: z.boolean(),
        doneAt: z.string().nullable().optional(),
        status: z.enum(["not_started", "in_progress", "completed", "assigned_to_other"]).optional(),
        actionDate: z.string().nullable().optional(),
        remark: z.string().max(2000).optional(),
        /** Delegate this sub-task to a team member (tenant user id). */
        assigneeId: z.string().uuid().nullable().optional(),
        assigneeName: z.string().max(200).nullable().optional(),
        /** Set by the server; accepted so a save does not strip it. */
        movedToTaskId: z.string().uuid().optional(),
      })
    )
    .max(100)
    .optional(),
  /** The task's requests after an edit: rows added, changed or removed — lib/tasks/request-edit. */
  requestEdit: RequestEdit.optional(),
  /** How one Financial row's transaction went: completed, pending or rejected. */
  rowStatus: RowStatus.optional(),
  /** A Financial task's work step (flag taskFinancialWorkStatus) — lib/tasks/work-status.
   *  Sets the task's status from the step; three steps need a reason. */
  workStatus: z.enum(WORK_STATUS_KEYS).nullable().optional(), // null = a plain status picked where a step showed
  workStatusReason: z.string().trim().max(2000).optional(),
  /** Who the task is from — its created_by_id (flag taskOwnerPicker; lib/tasks/owner). */
  ownerId: z.string().uuid().optional(),
  /** Sheet view: what these cells showed when it was opened (lib/sheet/conflict-server.ts). */
  expected: z.record(z.string(), z.string()).optional(),
});

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await requireSession();
    requireAny(session.roles, ["task.view.all", "task.view.assigned"], session.permissions);
    const canViewAll = can(session.roles, "task.view.all", session.permissions);
    const row = await withTenant(session.tenantId, async (tx) => {
      // Own, or its client / lead in the viewer's scope (lib/tasks/scope.ts).
      if (!(await taskInScope(tx, session, id))) return null;
      // One in Trash opens only once it is restored.
      return (await tx
        .select()
        .from(tasks)
        .where(and(eq(tasks.id, id), eq(tasks.tenantId, session.tenantId), isNull(tasks.deletedAt)))
        .limit(1))[0] ?? null;
    });
    if (!row) return NextResponse.json({ error: "not found" }, { status: 404 });
    // Assigned-only viewers can't read other people's tasks — unless a sub-task
    // is delegated to them (then they may open + update the parent task).
    // …or an open "Need information" question is waiting on them (read only).
    if (!canViewAll && !ownsTask(row, session.userId) && !worksOnTask(row, session.userId) && !isSubtaskAssignee(row, session.userId)
        && openInfoRequest(row.meta)?.askedToId !== session.userId) {
      return NextResponse.json({ error: "not found" }, { status: 404 });
    }
    // "How we do this": the firm's SOPs for this task (additive field). A
    // failure here never costs the caller the task itself.
    const sops = await withTenant(session.tenantId, (tx) => sopsForTask(tx, session.tenantId, row))
      .then((list) => list.map(({ sopId, key, title, category, versionNumber, markdown, matched }) => ({ sopId, key, title, category, versionNumber, markdown, matched })))
      .catch(() => []);
    return NextResponse.json({ ...row, sops });
  } catch (err: any) {
    return handleApiError(err);
  }
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await requireSession();
    requireAny(session.roles, ["task.edit.all", "task.edit.assigned"], session.permissions);
    await assertActiveLicense(session.tenantId, session.roles);
    const parse = Patch.safeParse(await req.json().catch(() => ({})));
    if (!parse.success) return NextResponse.json({ error: "invalid body" }, { status: 400 });
    const clientMeta = clientMetaFromHeaders(req.headers);
    const canEditAll = can(session.roles, "task.edit.all", session.permissions);
    const { expected } = parse.data;
    delete parse.data.expected; // compared, never written

    // checklist + approval verbs live outside the column patch — pull them out.
    // checklist is merged into meta inside the tx; the approval verbs drive the
    // lifecycle branch below.
    // A work step decides the status; the step and its reason go into meta below.
    const { workStatus, workStatusReason } = parse.data;
    if (workStatus) {
      if ((await loadTenantLicense(session.tenantId)).featureFlags?.[TASK_WORK_STATUS_FLAG] !== true) {
        return NextResponse.json({ error: "Work status is not switched on for this firm." }, { status: 403 });
      }
      if (workStatusNeedsReason(workStatus) && !workStatusReason) {
        return NextResponse.json({ error: `Give the reason for “${workStatusLabel(workStatus)}”.`, field: "workStatusReason" }, { status: 400 });
      }
      parse.data.status = statusForWorkStatus(workStatus);
    }
    const { checklist: sentChecklist, approvalAction, approvalNote, requestEdit, rowStatus, workStatus: _ws, workStatusReason: _wsr, ownerId, ...rest } = parse.data;
    let checklist = sentChecklist;
    const patch: any = { ...rest, updatedAt: new Date() };
    // A removed description is stored as none, so the Timeline reads it as removed.
    if (patch.description === "") patch.description = null;
    // The closed date is written by the database when the status BECOMES completed
    // (migration 0254), so re-saving a task that is already completed keeps it.
    // Drizzle timestamp columns require Date objects — coerce the ISO strings
    // the client sends (passing a raw string makes Drizzle call .toISOString()
    // on it and throw a 500). An invalid/null string clears the value.
    for (const k of ["dueAt", "remindAt", "entryAt"] as const) {
      const v = patch[k];
      if (v === null) continue; // explicit clear (remindAt is nullable)
      if (typeof v === "string") {
        const d = new Date(v);
        if (isNaN(d.getTime())) {
          if (k === "remindAt") patch[k] = null;
          else delete patch[k];
        } else {
          patch[k] = d;
        }
      }
    }
    // Editing the reminder re-arms it (clears the fired watermark so it fires again).
    if ("remindAt" in rest) patch.reminderFiredAt = null;

    const firmFlags = (await loadTenantLicense(session.tenantId)).featureFlags;
    // The task's status and its rows' follow each other (flag taskRowStatusSync).
    const rowSync = rowSyncScope(firmFlags) !== null;
    const result = await withIdempotentMutation(session, req, parse.data, async (tx) => {
      await assertMobileSubjects(tx, session, parse.data as any);
      // Linking a record is a claim to know it: the client or lead must be one
      // this user may see, the meeting or ticket one of this firm's. (The
      // mobile check above was the only guard, so on the web any id went in.)
      if (parse.data.relatedInvestorId && !(await loadViewableInvestor(tx, session, parse.data.relatedInvestorId))) {
        throw Object.assign(new Error("Client not found"), { status: 404 });
      }
      if (parse.data.relatedLeadId && !(await loadViewableLead(tx, session, parse.data.relatedLeadId).catch(() => null))) {
        throw Object.assign(new Error("Lead not found"), { status: 404 });
      }
      if (parse.data.relatedMeetingId) {
        const r = await tx.execute(sql`SELECT 1 FROM review_meetings WHERE id = ${parse.data.relatedMeetingId}::uuid AND tenant_id = ${session.tenantId}::uuid`);
        if (!r.rows.length) throw Object.assign(new Error("Meeting not found"), { status: 404 });
      }
      if (parse.data.relatedServiceRequestId) {
        const r = await tx.execute(sql`SELECT 1 FROM service_requests WHERE id = ${parse.data.relatedServiceRequestId}::uuid AND tenant_id = ${session.tenantId}::uuid`);
        if (!r.rows.length) throw Object.assign(new Error("Service request not found"), { status: 404 });
      }
      if (parse.data.assigneeId) await assertMobileAssignee(tx, session, parse.data.assigneeId);
      for (const item of checklist ?? []) if (item.assigneeId) await assertMobileAssignee(tx, session, item.assigneeId);
      // meta is read, changed and written whole: two saves of it at once take turns,
      // so ticking a sub-task never writes back the requests as they were.
      if (requestEdit || rowStatus || checklist !== undefined || workStatus !== undefined || expected || (rowSync && (rest.status || approvalAction))) await tx.execute(sql`SELECT 1 FROM tasks WHERE id = ${id}::uuid AND tenant_id = ${session.tenantId}::uuid FOR UPDATE`);
      const before = (await tx
        .select()
        .from(tasks)
        .where(and(eq(tasks.id, id), eq(tasks.tenantId, session.tenantId)))
        .limit(1))[0];
      if (!before || before.deletedAt) return null;
      // Assigned-only editors may only touch their own tasks, tasks shared with
      // them, or a task where a sub-task is delegated to them.
      if (!canEditAll && !ownsTask(before, session.userId) && !worksOnTask(before, session.userId) && !isSubtaskAssignee(before, session.userId)) {
        return { forbidden: true as const };
      }
      // edit.all reaches only tasks whose client / lead is in scope.
      if (!(await taskInScope(tx, session, id))) return null;
      if (expected) {
        const scope = workScopeOf((await loadTenantLicense(session.tenantId)).featureFlags);
        const clash = await findTaskSheetClash(tx, { tenantId: session.tenantId, taskId: id, now: taskCells(before, scope), expected });
        if (clash) return { clash };
      }
      // A moved due date re-arms the overdue alert (as the bulk reschedule does),
      // so a snoozed task is flagged again when it slips past its new date.
      if (patch.dueAt instanceof Date && patch.dueAt.getTime() !== (before.dueAt ? new Date(before.dueAt).getTime() : null)) {
        patch.overdueNotifiedAt = null;
      }
      // On the task only through a sub-task: their own steps are theirs to move,
      // the task is not (lib/tasks/own-step).
      const ownStepFirm = (await loadTenantLicense(session.tenantId)).featureFlags?.[OWN_STEP_FLAG] === true;
      if (ownStepFirm && !canEditAll && isStepOnly(before, session.userId)) {
        if (Object.entries(parse.data).some(([k, v]) => v !== undefined && k !== "checklist")) return { stepOnly: true as const };
        if (checklist !== undefined) checklist = mergeOwnSteps(taskChecklist(before.meta), checklist as TaskChecklistItem[], session.userId) as typeof checklist;
      }
      // Merge the action-point checklist into meta (read-modify-write inside the
      // tx so we keep any other meta keys the task already carries).
      if (checklist !== undefined) {
        patch.meta = { ...((before.meta as Record<string, unknown>) ?? {}), checklist };
      }
      // The requests: rows added, changed or removed by the assignee, a
      // collaborator, the creator or a manager. Type, total and mode follow the rows; so does the draft
      // Business entry of a task still being worked.
      let requestNote: string | undefined;
      let requestWarn = false; // the person has something to check
      let requestBefore: unknown;
      // Flag taskRowStatusSync: the status these rows give the task, unless it is set in the same save.
      const bySync: { to: SharedStatus | null } = { to: null };
      // A cancelled task its rows reopen is worked again: what follows reads it so.
      let heldStatus: string = before.status;
      const moveWithRows = (was: TableLine[], now: TableLine[], picked?: TxnStatus) => {
        if (rest.status !== undefined || workStatus !== undefined || approvalAction) return;
        bySync.to = taskMoveForRows(before, was, now, firmFlags, picked);
        const next = bySync.to && taskMoveTo(bySync.to).status;
        if (next && before.status === "cancelled" && next !== "cancelled") heldStatus = next === "completed" ? "in_progress" : next;
      };
      // The draft Business entry of a task still being worked follows its rows;
      // a rejected transaction is left out of it.
      const follow = async (was: TableLine[], now: TableLine[]) => {
        const m = (before.meta ?? {}) as Record<string, unknown>;
        const entryIds = [...new Set([m.businessEntryId, ...(Array.isArray(m.businessEntryIds) ? m.businessEntryIds : [])].filter((x): x is string => typeof x === "string"))];
        // Its entry is cancelled with it, or comes back with it, below.
        if (bySync.to && entryIds.length && (heldStatus !== before.status || taskMoveTo(bySync.to).status === "cancelled") && (before.status === "cancelled" || before.status === "completed")) return;
        if (heldStatus === "completed" || heldStatus === "cancelled") {
          requestWarn = entryIds.length > 0;
          if (entryIds.length) requestNote = `This task is ${before.status}, so its Business entry was not changed. Correct it in Business Entries.`;
          return;
        }
        const r = await rebookBusinessFromLines(
          tx,
          { tenantId: session.tenantId, userId: session.userId, roles: session.roles, clientMeta },
          { taskId: id, title: before.title, entryIds, before: bookableLines(was), after: bookableLines(now) },
        );
        const meta = patch.meta as Record<string, unknown>;
        meta.businessEntryId = r.entryIds[0];
        meta.businessEntryIds = r.entryIds;
        if (!r.entryIds.length) {
          delete meta.businessEntryId;
          delete meta.businessEntryIds;
        }
        // So that taking the rejection back can book the row again.
        if (r.cancelled) meta.businessEntryDropped = true;
        if (r.left) {
          requestWarn = true;
          requestNote = entryIds.length
            ? "A Business entry for these requests was not changed: it is confirmed, was edited by hand, or is not yours to edit. Check it in Business Entries."
            : "No Business entry is linked to this task, so none was changed.";
        } else if (r.updated + r.added + r.cancelled) requestNote = "The draft Business entry was updated to match.";
      };
      // Flag taskEntryOnStatus: the rows set to "Business Entry" are the ones in Business Entries.
      const onStatusFirm = (requestEdit || rowStatus) && (await loadTenantLicense(session.tenantId)).featureFlags?.[ENTRY_ON_STATUS_FLAG] === true;
      const onStatus = entryFollowsStatus(!!onStatusFirm, before.meta);
      const nowHeld: { entries?: Record<string, unknown> } = {};
      const bookByStatus = async (was: TableLine[], now: TableLine[]) => {
        const ctx = { tenantId: session.tenantId, userId: session.userId, roles: session.roles, clientMeta };
        if (heldStatus === "cancelled" && now.some((l) => l.txnStatus === "business_entry" && !l.booked)) {
          throw Object.assign(new Error("This task is cancelled. Reopen it to add a Business entry."), { status: 400 });
        }
        // A cancelled task's entries are cancelled with it and come back when it is reopened.
        if (heldStatus === "cancelled") return now;
        const r = await bookRowsOnStatus(tx, ctx, { taskId: id, title: before.title, entryIds: entryIdsOf(before.meta), before: was, after: now });
        nowHeld.entries = { entryOnStatus: true, ...(r.entryIds.length ? { businessEntryId: r.entryIds[0], businessEntryIds: r.entryIds } : {}) };
        // Booked on a task already completed: confirmed at once, as completing it would.
        if (before.status === "completed" && r.added) await syncTaskBusinessEntry(tx, ctx, { ...before, meta: nowHeld.entries }, "completed");
        if (r.left) {
          requestWarn = true;
          requestNote = "A Business entry for these requests was not changed: it is confirmed, was edited by hand, or is not yours to edit. Check it in Business Entries.";
        } else if (r.added) requestNote = before.status === "completed" ? "Added to Business Entries." : "Added to Business Entries as a draft.";
        else if (r.cancelled) requestNote = "Taken out of Business Entries.";
        else if (r.updated) requestNote = "The draft Business entry was updated to match.";
        return r.lines;
      };
      const withEntries = (meta: unknown): Record<string, unknown> => {
        const { businessEntryId: _i, businessEntryIds: _s, ...rest } = (meta ?? {}) as Record<string, unknown>;
        return { ...rest, ...nowHeld.entries };
      };
      if (requestEdit) {
        if (!canEditAll && !ownsTask(before, session.userId) && !worksOnTask(before, session.userId)) return { forbidden: true as const };
        const clientId = requestClientId(before);
        const leadId = !clientId && requestLeadId(before) && (await loadTenantLicense(session.tenantId)).featureFlags?.[LEAD_REQUESTS_FLAG] === true ? requestLeadId(before) : null;
        if (!clientId && !leadId) throw Object.assign(new Error("Link the client under Related first."), { status: 400 });
        if (requestMark(before.type, before.meta) !== requestEdit.mark) {
          throw Object.assign(new Error("Someone changed these requests meanwhile. Reopen the task and try again."), { status: 409 });
        }
        const held = storedLines(before.type, before.meta, { id: clientId ?? "", name: "" });
        let lines: TableLine[] = requestEdit.lines;
        if (lines.some((l) => !requestAllowed(before.type, held, l.requestKey))) {
          throw Object.assign(new Error("That request does not belong to this type of task."), { status: 400 });
        }
        for (const [i, l] of lines.entries()) {
          const problem = lineProblem(l, i, !!leadId) ?? entryStatusProblem(l, i, !!onStatusFirm);
          if (problem) throw Object.assign(new Error(problem), { status: 400 });
        }
        await nameRequestLines(tx, session, clientId, lines, held, leadId);
        moveWithRows(held, lines);
        // The task moves: a row with nothing marked keeps what it read until now.
        if (bySync.to) lines = withStatuses(lines, rowsRead(before, lines, firmFlags, true));
        const rows = !leadId && onStatus ? await bookByStatus(held, lines) : lines;
        const next = applyRequestLines({ type: before.type, meta: patch.meta ?? before.meta }, held, rows);
        patch.type = next.type;
        patch.meta = nowHeld.entries ? withEntries(next.meta) : next.meta;
        requestBefore = held;

        if (!leadId && !onStatus) await follow(held, lines);
      } else if (rowStatus) {
        // One row's transaction status. Nothing else on the row changes.
        if (!canEditAll && !ownsTask(before, session.userId) && !worksOnTask(before, session.userId)) return { forbidden: true as const };
        const held = storedLines(before.type, before.meta, { id: requestClientId(before) ?? "", name: "" });
        const row = held[rowStatus.row];
        if (!row || rowMark(row) !== rowStatus.mark) {
          throw Object.assign(new Error("Someone changed these requests meanwhile. Reopen the task and try again."), { status: 409 });
        }
        const category = categoryOfType(before.type);
        if (!hasTxnStatus(row.requestKey, category)
            && !(hasTxnStatus(row.requestKey, category, true) && (await loadTenantLicense(session.tenantId)).featureFlags?.[SERVICE_ROW_STATUS_FLAG] === true)) {
          throw Object.assign(new Error("Only a Financial request has a transaction status."), { status: 400 });
        }
        const entryProblem = entryStatusProblem({ ...row, txnStatus: rowStatus.status }, rowStatus.row, !!onStatusFirm);
        if (entryProblem) throw Object.assign(new Error(entryProblem), { status: 400 });
        patch.meta = setRowStatus(patch.meta ?? before.meta, rowStatus.row, rowStatus.status);
        requestBefore = { row: rowStatus.row, status: txnStatusOf(row) };
        // Rejected or no longer rejected: the draft Business entry drops or takes the row.
        let lines: TableLine[] = held.map((l, i) => (i === rowStatus.row ? { ...l, txnStatus: rowStatus.status === "pending" ? undefined : rowStatus.status } : l));
        if (rowSync) {
          // The other rows keep what they read until now; this one is as picked.
          const read = rowsRead(before, held, firmFlags).map((s, i) => (i === rowStatus.row ? (rowStatus.status === "pending" ? "started" : rowStatus.status) : s));
          lines = withStatuses(held, read);
          patch.meta = metaWithStatuses(patch.meta, read);
          moveWithRows(held, lines, rowStatus.status === "pending" ? "started" : rowStatus.status);
        }
        if (onStatus && requestClientId(before)) {
          const rows = await bookByStatus(held, lines);
          if (nowHeld.entries) patch.meta = withEntries(setRowsBooked(patch.meta, rows.map((l) => l.booked)));
        }
        const m = (before.meta ?? {}) as Record<string, unknown>;
        const booked = !onStatus && !!(m.businessEntryId || (m.businessEntryIds as unknown[] | undefined)?.length || m.businessEntryDropped);
        if (booked && bookingKeyOf(row) && (heldStatus !== before.status || (txnStatusOf(row) === "rejected") !== (rowStatus.status === "rejected"))) {
          // Reopened by its rows: what the closed task let go of is booked again.
          await follow(heldStatus !== before.status ? [] : held, lines);
        }
      }
      // The task takes the status its rows give it; the reason, when one was typed, is logged as below.
      if (bySync.to) {
        const to = taskMoveTo(bySync.to);
        patch.status = parse.data.status = to.status;
        const meta: Record<string, unknown> = { ...((patch.meta ?? before.meta) as Record<string, unknown> ?? {}), workStatus: to.workStatus };
        delete meta.workStatusReason;
        if (to.reason && workStatusReason) {
          meta.workStatusReason = workStatusReason;
          const entry = `[${formatDate(new Date(), "dateTime")}] ${workStatusLabel(bySync.to)}: ${workStatusReason}`;
          patch.remarks = before.remarks ? `${entry}\n\n${before.remarks}` : entry;
        }
        patch.meta = meta;
      }
      // The work step: on a Financial task, or on any task where the firm has it so.
      // The reason is kept on the task and logged at the top of the remarks (which
      // Zoho receives as Reason).
      if (workStatus) {
        if (!isFinancialTask(before)
            && (workStatus === "rejected" || workScopeOf((await loadTenantLicense(session.tenantId)).featureFlags) !== "all")) {
          throw Object.assign(new Error("Work status is only for Financial tasks."), { status: 400 });
        }
        const reason = workStatusNeedsReason(workStatus) ? workStatusReason! : null;
        const meta: Record<string, unknown> = { ...((patch.meta ?? before.meta) as Record<string, unknown> ?? {}), workStatus };
        if (reason) meta.workStatusReason = reason;
        else delete meta.workStatusReason;
        patch.meta = meta;
        if (reason) {
          const entry = `[${formatDate(new Date(), "dateTime")}] ${workStatusLabel(workStatus)}: ${reason}`;
          const log = patch.remarks ?? before.remarks ?? "";
          patch.remarks = log ? `${entry}\n\n${log}` : entry;
        }
      }
      // A plain status picked where a step showed: the step comes off.
      if (workStatus === null && !isFinancialTask(before)) {
        const meta: Record<string, unknown> = { ...((patch.meta ?? before.meta) as Record<string, unknown> ?? {}), workStatus: "" };
        delete meta.workStatusReason;
        patch.meta = meta;
      }
      // The task owner (who it is from): changed by a manager, the owner, the
      // assignee, or whoever entered it on the owner's behalf.
      if (ownerId !== undefined && ownerId !== before.createdById) {
        if ((await loadTenantLicense(session.tenantId)).featureFlags?.[TASK_OWNER_FLAG] !== true) {
          throw Object.assign(new Error("Choosing a task owner is not switched on for this firm."), { status: 403 });
        }
        const enteredBy = (before.meta as Record<string, unknown> | null)?.enteredById;
        if (!canEditAll && !ownsTask(before, session.userId) && enteredBy !== session.userId) return { forbidden: true as const };
        patch.createdById = await resolveTaskOwner(tx, session, ownerId);
      }
      // A reassignment target must be a user in this tenant.
      if (parse.data.assigneeId !== undefined) {
        const [u] = await tx
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.id, parse.data.assigneeId), eq(users.tenantId, session.tenantId)))
          .limit(1);
        if (!u) return { badAssignee: true as const };
      }

      // ── Who is on the task ────────────────────────────────────────────
      // The assignee is never also a collaborator. A collaborator works on the
      // task but does not decide who else is on it.
      const previousCollaborators = collaboratorsOf(before);
      const nextAssigneeId = parse.data.assigneeId ?? before.assigneeId;
      const nextCollaborators = cleanCollaborators(parse.data.collaboratorIds ?? previousCollaborators, nextAssigneeId);
      const assigneeChanges = parse.data.assigneeId !== undefined && parse.data.assigneeId !== before.assigneeId;
      const askedToChange = parse.data.collaboratorIds !== undefined
        && !sameMembers(cleanCollaborators(parse.data.collaboratorIds, nextAssigneeId), cleanCollaborators(previousCollaborators, nextAssigneeId));
      if (!canEditAll && !ownsTask(before, session.userId)
          && (askedToChange || (assigneeChanges && previousCollaborators.includes(session.userId)))) {
        return { workersForbidden: true as const };
      }
      const addedCollaborators = nextCollaborators.filter((c) => !previousCollaborators.includes(c));
      await assertCollaborators(tx, session, addedCollaborators, canEditAll);
      if (sameMembers(nextCollaborators, previousCollaborators)) delete patch.collaboratorIds;
      else patch.collaboratorIds = nextCollaborators;

      // Actor name — used by both the approval and the generic notifications.
      const actorName =
        (await tx.select({ name: users.name }).from(users).where(eq(users.id, session.userId)).limit(1))[0]?.name ??
        "A teammate";

      // ── Approval / verification loop ──────────────────────────────────
      // The approver is the task's creator or any view-all user (owner). We
      // queue exactly one approval notification and let the generic status
      // notification below stand down (`approvalHandled`).
      const isApprover = canEditAll || before.createdById === session.userId;
      let approvalNotif:
        | null
        | { userId: string; kind: string; title: string; body: string; severity: any; linkUrl: string } = null;
      // Assignee marking a requires-approval task "completed" is re-routed to a
      // submit-for-approval (can't self-complete past the gate).
      const assigneeTriedToComplete =
        patch.status === "completed" && before.requiresApproval && before.approvalStatus !== "approved" && !isApprover;
      const approvalHandled = !!approvalAction || assigneeTriedToComplete;

      if (approvalAction === "submit" || assigneeTriedToComplete) {
        delete patch.status;
        delete patch.completedAt;
        patch.approvalStatus = "pending";
        patch.submittedAt = new Date();
        if (before.createdById && before.createdById !== session.userId) {
          approvalNotif = {
            userId: before.createdById,
            kind: "task.approval_requested",
            title: `Approval needed: ${before.title}`,
            body: `${actorName} submitted this task for your approval`,
            severity: "info",
            linkUrl: "/dashboard/tasks?approval=mine",
          };
        }
      } else if (approvalAction === "approve") {
        if (!isApprover) return { forbidden: true as const };
        patch.approvalStatus = "approved";
        patch.approvedBy = session.userId;
        patch.approvedAt = new Date();
        patch.status = "completed";
        patch.completedAt = new Date();
        if (approvalNote) patch.approvalNote = approvalNote;
        if (before.assigneeId && before.assigneeId !== session.userId) {
          approvalNotif = {
            userId: before.assigneeId,
            kind: "task.approved",
            title: `Approved: ${before.title}`,
            body: `${actorName} approved your completed task`,
            severity: "success",
            linkUrl: `/dashboard/tasks/${id}`,
          };
        }
      } else if (approvalAction === "reject") {
        if (!isApprover) return { forbidden: true as const };
        patch.approvalStatus = "rejected";
        patch.approvedBy = session.userId;
        patch.approvedAt = new Date();
        patch.approvalNote = approvalNote ?? null;
        patch.status = "in_progress";
        if (before.assigneeId && before.assigneeId !== session.userId) {
          approvalNotif = {
            userId: before.assigneeId,
            kind: "task.rejected",
            title: `Reopened: ${before.title}`,
            body: approvalNote ? `${actorName} reopened your task: ${approvalNote}` : `${actorName} reopened your task for changes`,
            severity: "warning",
            linkUrl: `/dashboard/tasks/${id}`,
          };
        }
      }

      // The task's status changed: its rows take it, and its draft entry follows them.
      if (rowSync && !rowStatus && !requestEdit) {
        const r = await rowsFollowTask(
          tx,
          { tenantId: session.tenantId, userId: session.userId, roles: session.roles, clientMeta },
          before,
          { status: patch.status ?? before.status, meta: patch.meta ?? before.meta },
          firmFlags,
          approvalAction === "reject",
        );
        if (r) {
          patch.meta = r.meta;
          if (r.left) {
            requestWarn = true;
            requestNote = "A Business entry for these requests was not changed: it is confirmed, was edited by hand, or is not yours to edit. Check it in Business Entries.";
          }
        }
      }

      const after = await tx
        .update(tasks)
        .set(patch)
        .where(and(eq(tasks.id, id), eq(tasks.tenantId, session.tenantId)))
        .returning();

      if (approvalNotif) {
        await createNotification(tx, { tenantId: session.tenantId, ...approvalNotif, meta: { task_id: id } });
      }
      // The sign-off is news to everyone who worked on it.
      if (approvalAction === "approve" || approvalAction === "reject") {
        for (const userId of nextCollaborators.filter((c) => c !== session.userId && c !== approvalNotif?.userId)) {
          const approved = approvalAction === "approve";
          await createNotification(tx, {
            tenantId: session.tenantId,
            userId,
            kind: approved ? "task.approved" : "task.rejected",
            title: `${approved ? "Approved" : "Reopened"}: ${before.title}`,
            body: `${actorName} ${approved ? "approved this task" : "reopened this task for changes"}`,
            severity: approved ? "success" : "warning",
            linkUrl: `/dashboard/tasks/${id}`,
            meta: { task_id: id },
          });
        }
      }
      const newlyShared = addedCollaborators.filter((c) => c !== session.userId);
      if (newlyShared.length) {
        await notifyCollaboratorsAdded(tx, { tenantId: session.tenantId, taskId: id, title: before.title, actorId: session.userId, userIds: newlyShared });
      }
      await recordAudit(tx, {
        tenantId: session.tenantId,
        actorUserId: session.userId,
        action: "task.update",
        entityType: "task",
        entityId: id,
        before: { status: before.status, assigneeId: before.assigneeId, ...(ownerId !== undefined ? { ownerId: before.createdById } : {}), ...(requestEdit ? { type: before.type, requests: requestBefore } : {}), ...(rowStatus ? { rowStatus: requestBefore } : {}) } as any,
        after: parse.data as any,
        ...clientMeta,
      });

      // ── Notifications ─────────────────────────────────────────────────
      // (actorName already resolved above.) The generic status-change ping to
      // the creator stands down when an approval action already notified the
      // right party (`approvalHandled`) to avoid a confusing double alert.
      const willReassign =
        parse.data.assigneeId !== undefined &&
        parse.data.assigneeId !== before.assigneeId &&
        parse.data.assigneeId !== session.userId;
      const willNotifyCreator =
        !approvalHandled &&
        parse.data.status !== undefined &&
        parse.data.status !== before.status &&
        !!before.createdById &&
        before.createdById !== session.userId;
      if (willReassign || willNotifyCreator) {
        // (1) Reassigned → notify the NEW assignee.
        if (willReassign) {
          await createNotification(tx, {
            tenantId: session.tenantId,
            userId: parse.data.assigneeId!,
            kind: "task.assigned",
            title: `Task assigned: ${before.title}`,
            body: `${actorName} assigned this task to you`,
            linkUrl: `/dashboard/tasks/${id}`,
            severity: "info",
            meta: { task_id: id, assigned_by: session.userId, from_assignee: before.assigneeId },
          });
        }

        // (2) Status changed by someone other than the creator → notify the creator.
        if (willNotifyCreator) {
          const human = (s: string) => s.replace(/_/g, " ");
          await createNotification(tx, {
            tenantId: session.tenantId,
            userId: before.createdById!,
            kind: "task.status_changed",
            title: `Task ${human(parse.data.status!)}: ${before.title}`,
            body: `${actorName} moved it from “${human(before.status)}” to “${human(parse.data.status!)}”`,
            linkUrl: "/dashboard/tasks?view=assigned_by_me",
            severity: parse.data.status === "completed" ? "success" : parse.data.status === "blocked" ? "warning" : "info",
            meta: { task_id: id, changed_by: session.userId, from_status: before.status, to_status: parse.data.status },
          });
        }
      }

      // (2b) The others working on it, then watchers (followers) → notify on a
      //      status change, skipping anyone already covered above.
      if (!approvalHandled && parse.data.status !== undefined && parse.data.status !== before.status) {
        const human = (s: string) => s.replace(/_/g, " ");
        const told = new Set([session.userId, before.createdById ?? ""]);
        // Only a shared task: on any other, the assignee is not pinged for this.
        const workers = nextCollaborators.length ? [nextAssigneeId, ...nextCollaborators] : [];
        for (const userId of workers) {
          if (!userId || told.has(userId)) continue;
          told.add(userId);
          await createNotification(tx, {
            tenantId: session.tenantId,
            userId,
            kind: "task.status_changed",
            title: `Task ${human(parse.data.status)}: ${before.title}`,
            body: `${actorName} moved it to “${human(parse.data.status)}”`,
            linkUrl: `/dashboard/tasks/${id}`,
            severity: parse.data.status === "completed" ? "success" : "info",
            meta: { task_id: id, changed_by: session.userId, from_status: before.status, to_status: parse.data.status },
          });
        }
        await notifyWatchers(tx, {
          tenantId: session.tenantId,
          taskId: id,
          exclude: new Set([...told, before.assigneeId ?? ""]),
          kind: "task.status_changed",
          title: `Task ${human(parse.data.status!)}: ${before.title}`,
          body: `${actorName} moved it to “${human(parse.data.status!)}”`,
          severity: parse.data.status === "completed" ? "success" : "info",
        });
      }

      // (2c) Sub-tasks just finished → the task's assignee and creator.
      if (ownStepFirm && checklist !== undefined) {
        await notifyStepsDone(tx, {
          tenantId: session.tenantId, actorId: session.userId, actorName, task: before,
          before: taskChecklist(before.meta), after: checklist as TaskChecklistItem[],
        });
      }

      // (3) Sub-task delegated to a teammate → notify each NEWLY-assigned
      //     delegate (they can now open + edit this task). Only real members of
      //     this tenant are notified; re-saving an unchanged assignee is silent.
      if (checklist !== undefined) {
        const prevAssignee = new Map(taskChecklist(before.meta).map((c) => [c.id, c.assigneeId ?? null]));
        const newlyAssigned = new Set<string>();
        for (const c of checklist) {
          const a = c.assigneeId ?? null;
          if (a && a !== session.userId && a !== prevAssignee.get(c.id)) newlyAssigned.add(a);
        }
        if (newlyAssigned.size > 0) {
          const members = await tx
            .select({ id: users.id })
            .from(users)
            .where(and(eq(users.tenantId, session.tenantId), inArray(users.id, [...newlyAssigned])));
          for (const m of members) {
            await createNotification(tx, {
              tenantId: session.tenantId,
              userId: m.id,
              kind: "task.subtask_assigned",
              title: `Sub-task assigned: ${before.title}`,
              body: `${actorName} delegated a sub-task on “${before.title}” to you`,
              linkUrl: `/dashboard/tasks?focus=${id}`,
              severity: "info",
              meta: { task_id: id, assigned_by: session.userId },
            });
          }
        }
      }

      // ── Recurring tasks: chain-on-completion ──────────────────────────
      // Spawn the next occurrence when this update makes the task completed for
      // the first time — covers both a direct complete and an approval sign-off
      // (which sets patch.status='completed'). A submit-for-approval does not
      // complete the task, so it correctly does not spawn.
      const finalStatus = patch.status ?? before.status;

      // A task that booked a Business entry keeps it in step: completed →
      // the draft entry is confirmed (and its SIPs join the SIP book),
      // cancelled → the entry is cancelled, reopened → back to draft.
      if (finalStatus !== before.status) {
        const ctx = { tenantId: session.tenantId, userId: session.userId, clientMeta };
        const booked = { ...before, meta: patch.meta ?? before.meta }; // the entries it holds now
        if (finalStatus === "completed") await syncTaskBusinessEntry(tx, ctx, booked, "completed");
        else if (finalStatus === "cancelled") await syncTaskBusinessEntry(tx, ctx, booked, "cancelled");
        else if (before.status === "cancelled" || before.status === "completed")
          await syncTaskBusinessEntry(tx, ctx, booked, "reopened");
      }

      const spawnedId =
        finalStatus === "completed" && before.status !== "completed"
          ? await spawnNextOccurrence(tx, before, session.userId, clientMeta)
          : null;

      // Open sub-tasks with a person live on as their own tasks (per-firm), when
      // the task is completed or a completed task's sub-tasks are changed.
      if (finalStatus === "completed" && (before.status !== "completed" || checklist !== undefined)) {
        await openSubTasksAsTasks(tx, { tenantId: session.tenantId, taskIds: [id], actorUserId: session.userId, clientMeta });
      }

      return { ...after[0], spawnedNextId: spawnedId, ...(requestNote ? { requestNote, requestWarn } : {}) } as any;
    });
    if (!result) return NextResponse.json({ error: "not found" }, { status: 404 });
    if ("clash" in result) return NextResponse.json(clashBody(result.clash!), { status: 409 });
    if ("stepOnly" in result) return NextResponse.json({ error: "Only your own sub-task is yours to update. The task is completed by the person it is assigned to." }, { status: 403 });
    if ("forbidden" in result) return NextResponse.json({ error: "you can only edit tasks assigned to you" }, { status: 403 });
    if ("workersForbidden" in result) {
      return NextResponse.json({ error: "Only the assigned person or the task's creator can change who works on it." }, { status: 403 });
    }
    if ("badAssignee" in result) return NextResponse.json({ error: "assignee not found in this firm" }, { status: 400 });
    return NextResponse.json(result);
  } catch (err: any) {
    return handleApiError(err);
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await requireSession();
    requireAny(session.roles, ["task.edit.all", "task.edit.assigned"], session.permissions);
    await assertActiveLicense(session.tenantId, session.roles);
    const canEditAll = can(session.roles, "task.edit.all", session.permissions);
    const clientMeta = clientMetaFromHeaders(req.headers);
    // `?permanent=1` removes the row entirely (only from the Trash bin). The
    // default soft-deletes the task to Trash (deleted_at) — recoverable until
    // permanently removed. (Cancelling a task is a separate status change.)
    const permanent = req.nextUrl.searchParams.get("permanent") === "1";
    const outcome = await withTenant(session.tenantId, async (tx) => {
      await actAs(tx, session.userId); // the task timeline credits this person
      const before = (await tx
        .select()
        .from(tasks)
        .where(and(eq(tasks.id, id), eq(tasks.tenantId, session.tenantId)))
        .limit(1))[0];
      if (!before) return "not_found" as const;
      if (!canEditAll && !ownsTask(before, session.userId)) return "forbidden" as const;
      if (!(await taskInScope(tx, session, id))) return "not_found" as const;
      // Trashing (or purging) a task cancels the Business entry it booked.
      await syncTaskBusinessEntry(tx, { tenantId: session.tenantId, userId: session.userId, clientMeta }, before, "cancelled");
      if (permanent) {
        await tx.delete(tasks).where(and(eq(tasks.id, id), eq(tasks.tenantId, session.tenantId)));
      } else {
        await tx
          .update(tasks)
          .set({ deletedAt: new Date(), deletedBy: session.userId, updatedAt: new Date() } as any)
          .where(and(eq(tasks.id, id), eq(tasks.tenantId, session.tenantId)));
      }
      await recordAudit(tx, {
        tenantId: session.tenantId,
        actorUserId: session.userId,
        action: permanent ? "task.purge" : "task.delete",
        entityType: "task",
        entityId: id,
        ...clientMeta,
      });
      return "ok" as const;
    });
    if (outcome === "not_found") return NextResponse.json({ error: "not found" }, { status: 404 });
    if (outcome === "forbidden")
      return NextResponse.json({ error: `you can only ${permanent ? "delete" : "cancel"} tasks assigned to you` }, { status: 403 });
    return NextResponse.json({ ok: true });
  } catch (err: any) {
    return handleApiError(err);
  }
}
