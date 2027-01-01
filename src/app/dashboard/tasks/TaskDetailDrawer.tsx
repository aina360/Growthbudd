"use client";

import { FileDrop } from "@/components/ui/FileDrop";
import { useCanDelete } from "@/components/common/CanDelete";
import { useId, useState, useEffect } from "react";
import { X, Calendar, User, Sparkles, LifeBuoy, AlertCircle, Trash, Plus, CheckCircle2, ListChecks, Loader2, ShieldCheck, Clock3, Bell, Send, RotateCcw } from "lucide-react";
import { RmSelector } from "@/components/common/RmSelector";
import { SelectField } from "@/components/ui/SelectField";
import { DateField } from "@/components/ui/DateField";
import { useToast } from "@/components/ui/Toast";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { taskChecklist, subTaskStatus, type Task, type TaskChecklistItem, type SubTaskStatus } from "@/db/schema";
import Link from "next/link";
import { RecordProvenance } from "@/components/common/RecordProvenance";
import { TaskComments } from "./TaskComments";
import { TaskTimelineButton } from "./TaskTimeline";
import { TaskInfoRequest } from "./TaskInfoRequest";
import { TaskAttachments } from "./TaskAttachments";
import { SubTaskFiles } from "./SubTaskFiles";
import { TaskWatchersDeps } from "./TaskWatchersDeps";
import { TaskRequestEditor } from "@/components/tasks/TaskRequestEditor";
import { TaskRelatedEntities } from "./TaskRelatedEntities";
import { HowWeDoThis } from "@/components/practice/HowWeDoThis";
import { formatDate } from "@/lib/format";
import { DateTimeField } from "@/components/ui/DateTimeField";
import { addDaysInput, dueToInput, fromIstInput, istDayInput, istNowInput, toIstInput } from "@/lib/dates/ist-input";
import { customReminder, reminderInstant } from "@/lib/tasks/due";
import { TeamMultiSelect } from "@/components/common/TeamMultiSelect";
import { CollaboratorNames } from "@/components/tasks/CollaboratorNames";
import { MAX_COLLABORATORS, cleanCollaborators, collaboratorsOf, worksOnTask } from "@/lib/tasks/collaborators";
import {
  WORK_STATUSES, isFinancialTask, workStatusNeedsReason,
} from "@/lib/tasks/work-status";
import { statusBody, statusBoxOf, workScopeOf, type WorkScope } from "@/lib/tasks/status-choices";
import { TASK_OWNER_FLAG } from "@/lib/tasks/owner";
import { OWN_STEP_FLAG, isStepOnly } from "@/lib/tasks/own-step";
import { useFirmFlag, useFirmFlags } from "@/components/common/FirmFlags";
import { TASK_TIMES_FLAG } from "@/lib/tasks/task-times";
import { TASK_ASSIGN_TO_FLAG, TASK_CLEAR_DESCRIPTION_FLAG } from "@/lib/tasks/form-layout";
import { YourSubTask } from "./YourSubTask";

interface TaskDetailDrawerProps {
  task: Task & {
    assigneeName?: string | null;
    investorName?: string | null;
    leadName?: string | null;
  };
  currentUserId: string;
  /** True for owners / task.view.all — they can approve anyone's tasks. */
  canManageAll?: boolean;
  onClose: () => void;
  onUpdate: () => void;
  /**
   * "modal" (default) — the centred dialog over the list.
   * "page" — the same content as a full page (/dashboard/tasks/[id]): no
   * overlay, full width, the page supplies the title and breadcrumb, and the
   * action bar stays pinned to the bottom of the screen.
   */
  variant?: "modal" | "page";
}

/** The picker value for when a task was entered: its entry moment, else the day it was entered, else when it was created. */
function entryInputOf(task: { entryAt?: string | Date | null; entryDate?: string | null; createdAt?: string | Date | null }): string {
  if (task.entryAt) return toIstInput(task.entryAt);
  if (task.entryDate) return `${String(task.entryDate).slice(0, 10)}T10:00`;
  return toIstInput(task.createdAt);
}

const REMINDER_OFFSETS_MIN: Record<string, number> = { at_due: 0, "1h": 60, "3h": 180, "1d": 1440, "2d": 2880, "1w": 10080 };


export function TaskDetailDrawer({ task, currentUserId, canManageAll = false, onClose, onUpdate, variant = "modal" }: TaskDetailDrawerProps) {
  const canDelete = useCanDelete();
  const isPage = variant === "page";
  const uid = useId();
  const toast = useToast();
  const [confirmCancelOpen, setConfirmCancelOpen] = useState(false);

  // Approval / verification loop state.
  const [requiresApproval, setRequiresApproval] = useState(!!task.requiresApproval);
  const [approvalStatus, setApprovalStatus] = useState(task.approvalStatus ?? null);
  const [approvalNoteShown, setApprovalNoteShown] = useState(task.approvalNote ?? "");
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectNote, setRejectNote] = useState("");
  const [approvalBusy, setApprovalBusy] = useState(false);
  // A collaborator works on the task as the assignee does.
  const isAssignee = worksOnTask(task, currentUserId);
  const isApprover = task.createdById === currentUserId || canManageAll;
  // Who is on the task is decided by the assignee, the creator or a manager.
  const mayChangeWorkers = canManageAll || task.assigneeId === currentUserId || task.createdById === currentUserId;
  const mayReassign = mayChangeWorkers || !collaboratorsOf(task).includes(currentUserId);

  // Someone given only a sub-task works on that, not on the task (lib/tasks/own-step).
  const ownStep = useFirmFlag(OWN_STEP_FLAG);
  const typeableTime = useFirmFlag(TASK_TIMES_FLAG);
  const assignToLabel = useFirmFlag(TASK_ASSIGN_TO_FLAG);
  const clearableDescription = useFirmFlag(TASK_CLEAR_DESCRIPTION_FLAG);
  const stepOnly = ownStep && !canManageAll && isStepOnly(task, currentUserId);

  // Per-task reminder state. Default to "custom" (pre-filled) when one is set so
  // saving preserves it; otherwise "none".
  const [reminderMode, setReminderMode] = useState<string>(task.remindAt ? "custom" : "none");
  const [reminderCustom, setReminderCustom] = useState<string>(toIstInput(task.remindAt));
  // Only push remindAt to the server when the user actually touched the control
  // (so editing the title doesn't needlessly re-arm an already-fired reminder).
  const [reminderDirty, setReminderDirty] = useState(false);

  const [title, setTitle] = useState(task.title);
  /** The request rows are open for editing (TaskRequestEditor). */
  const [requestsOpen, setRequestsOpen] = useState(false);
  const [description, setDescription] = useState(task.description ?? "");
  const [status, setStatus] = useState(task.status);
  // The firm's work steps in the Status box (lib/tasks/status-choices).
  const firmFlags = useFirmFlags();
  const workScope: WorkScope = workScopeOf(firmFlags);
  // Task owner — who the task is from (flag taskOwnerPicker): its creator.
  const ownerOn = firmFlags[TASK_OWNER_FLAG] === true;
  const [ownerId, setOwnerId] = useState(task.createdById ?? "");
  const enteredById = (task.meta as Record<string, unknown> | null)?.enteredById;
  const mayChangeOwner = mayChangeWorkers || enteredById === currentUserId;
  const usesWorkStatus = workScope === "all" || (workScope === "financial" && isFinancialTask(task));
  const [step, setStep] = useState<string>(task.status);
  const [stepReason, setStepReason] = useState<string>(() => String((task.meta as Record<string, unknown> | null)?.workStatusReason ?? ""));
  const [priority, setPriority] = useState(task.priority);
  const [assigneeId, setAssigneeId] = useState(task.assigneeId ?? "");
  const [collaboratorIds, setCollaboratorIds] = useState<string[]>(() => collaboratorsOf(task));
  // Entry and due are date AND time, on the India clock (lib/dates/ist-input). Each is sent on
  // save only when it was changed, so opening and saving a task never rewrites a date.
  const [entryDate, setEntryDate] = useState<string>(() => entryInputOf(task));
  const [dueDate, setDueDate] = useState(() => dueToInput(task.dueAt));

  // Appending remarks log
  const [remarksHistory, setRemarksHistory] = useState(task.remarks ?? "");
  const [newRemark, setNewRemark] = useState("");
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  // Action points (checklist) — auto-saved on every change, independent of the
  // main "Save Changes" button so ticking a step persists instantly.
  const [checklist, setChecklist] = useState<TaskChecklistItem[]>(() => taskChecklist(task.meta));
  const [newPoint, setNewPoint] = useState("");
  const [checklistBusy, setChecklistBusy] = useState(false);
  const doneCount = checklist.filter((c) => subTaskStatus(c) === "completed").length;
  const allDone = checklist.length > 0 && doneCount === checklist.length;

  async function persistChecklist(next: TaskChecklistItem[]) {
    const prev = checklist;
    setChecklist(next); // optimistic
    setChecklistBusy(true);
    try {
      const res = await fetch(`/api/tasks/${task.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ checklist: next }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d?.error ?? "Failed to save action points");
      }
      onUpdate();
    } catch (e: any) {
      setChecklist(prev); // revert
      toast.error(e?.message ?? "Couldn't save action points", "Save failed");
    } finally {
      setChecklistBusy(false);
    }
  }
  function addPoint() {
    const text = newPoint.trim();
    if (!text) return;
    const id = typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.round(performance.now())}`;
    setNewPoint("");
    persistChecklist([...checklist, { id, text, done: false, status: "not_started" }]);
  }
  /** Finish or reopen one sub-task: only that one is written, so a colleague's tick is never lost. */
  async function markStep(id: string, done: boolean) {
    setChecklistBusy(true);
    try {
      const res = await fetch(`/api/tasks/${task.id}/sub-tasks/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ done }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d?.error ?? "Couldn't update the sub-task");
      setChecklist(d.checklist);
      toast.success(done ? "Sub-task done" : "Sub-task reopened");
      onUpdate();
    } catch (e: any) {
      toast.error(e?.message ?? "Couldn't update the sub-task", "Update failed");
    } finally {
      setChecklistBusy(false);
    }
  }
  /** Set a sub-task's status (the tick box and the status menu both come here). */
  function setStatusOf(id: string, next: SubTaskStatus) {
    if (ownStep && (next === "completed" || subTaskStatus(checklist.find((c) => c.id === id)!) === "completed")) {
      void markStep(id, next === "completed");
      return;
    }
    persistChecklist(
      checklist.map((c) => {
        if (c.id !== id) return c;
        if (subTaskStatus(c) === next) return c;
        return { ...c, status: next, done: next === "completed", doneAt: next === "completed" ? new Date().toISOString() : null };
      })
    );
  }
  /** Local-only update (for typing a remark) — no network round-trip per keystroke. */
  function updateLocal(id: string, patch: Partial<TaskChecklistItem>) {
    setChecklist((cl) => cl.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  }
  function setPointField(id: string, patch: Partial<TaskChecklistItem>) {
    persistChecklist(checklist.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  }
  function removePoint(id: string) {
    persistChecklist(checklist.filter((c) => c.id !== id));
  }
  async function quickReschedule(days: number) {
    // Whole days on, keeping the time of day; with no due date yet, from today at 10:00 am.
    const next = dueDate ? addDaysInput(dueDate, days) : istDayInput(days);
    const instant = fromIstInput(next);
    if (!instant) return;
    setDueDate(next); // optimistic
    try {
      const res = await fetch(`/api/tasks/${task.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dueAt: instant }),
      });
      if (!res.ok) throw new Error("Failed");
      toast.success(`Rescheduled to ${formatDate(new Date(instant), "dayMonth")}`);
      onUpdate();
    } catch {
      toast.error("Couldn't reschedule", "Update failed");
    }
  }
  async function completeTaskNow() {
    setStatus("completed" as any);
    setLoading(true);
    try {
      const res = await fetch(`/api/tasks/${task.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "completed" }),
      });
      if (!res.ok) throw new Error("Failed");
      // A task that needs approval is submitted, not completed (the API's rule).
      const j = await res.json().catch(() => ({}));
      if (j?.status === "completed") {
        toast.success("Task marked complete");
      } else {
        setStatus(task.status);
        if (j?.approvalStatus) setApprovalStatus(j.approvalStatus);
        toast.success("Sent for approval — it completes once signed off");
      }
      onUpdate();
    } catch {
      toast.error("Couldn't complete the task", "Update failed");
    } finally {
      setLoading(false);
    }
  }

  // Re-read the step when the status changes elsewhere (Complete, a save) or
  // the saved step does — not on every refresh, which would undo a pick.
  const tm = (task.meta ?? {}) as Record<string, unknown>;
  const savedStepKey = `${tm.workStatus ?? ""}|${tm.workStatusReason ?? ""}|${tm.zohoStatus ?? ""}`;
  useEffect(() => {
    setStep(statusBoxOf({ status, type: task.type, meta: task.meta }, workScope).value);
    setStepReason(String(tm.workStatusReason ?? ""));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, task.id, savedStepKey, workScope]);

  useEffect(() => {
    setTitle(task.title);
    setDescription(task.description ?? "");
    setStatus(task.status);
    setPriority(task.priority);
    setAssigneeId(task.assigneeId ?? "");
    setOwnerId(task.createdById ?? "");
    setCollaboratorIds(collaboratorsOf(task));
    setEntryDate(entryInputOf(task));
    setDueDate(dueToInput(task.dueAt));
    setRemarksHistory(task.remarks ?? "");
    setChecklist(taskChecklist(task.meta));
    setRequiresApproval(!!task.requiresApproval);
    setApprovalStatus(task.approvalStatus ?? null);
    setApprovalNoteShown(task.approvalNote ?? "");
    setRejectOpen(false);
    setRejectNote("");
    setReminderMode(task.remindAt ? "custom" : "none");
    setReminderCustom(toIstInput(task.remindAt));
    setReminderDirty(false);
    // Re-initialise ONLY when switching to a different task — keyed on task.id,
    // not the whole object. A checklist add saves then triggers router.refresh,
    // which hands us a new (same-id) task object; depending on [task] here would
    // re-run this effect and overwrite the just-added point with the parent's
    // stale copy (the "action point disappears" bug). Same for in-progress edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task.id]);

  async function handleSave() {
    // Rows being edited are saved with their own button: never leave them behind.
    if (requestsOpen) {
      setErr("Save or cancel the requests you are editing first.");
      return;
    }
    // The work step: sent only when it (or its reason) changed; it sets the status.
    const savedStep = statusBoxOf(task, workScope).value;
    const savedReason = String((task.meta as Record<string, unknown> | null)?.workStatusReason ?? "");
    const stepChanged = usesWorkStatus
      && (step !== savedStep || (workStatusNeedsReason(step) && stepReason.trim() !== savedReason));
    if (stepChanged && workStatusNeedsReason(step) && !stepReason.trim()) {
      setErr("Give the reason for this status.");
      return;
    }
    // Checked only when the reminder was changed: one already sent is left as it is.
    if (reminderDirty && reminderMode === "custom") {
      const picked = customReminder(reminderCustom);
      if ("error" in picked) {
        setErr(picked.error);
        return;
      }
    }
    setLoading(true);
    setErr(null);
    try {
      // Append new remark to top if provided
      let finalRemarks = remarksHistory;
      if (newRemark.trim()) {
        const timestamp = formatDate(new Date(), "dateTime");
        const entry = `[${timestamp}] ${newRemark.trim()}`;
        finalRemarks = remarksHistory ? `${entry}\n\n${remarksHistory}` : entry;
      }

      const payload: Record<string, unknown> = {
        title,
        // Emptied: sent as "" (removed) where the firm allows it, else left out.
        description: description.trim() ? description : clearableDescription && task.description ? "" : undefined,
        status,
        priority,
        // Department is no longer edited here (removed 2026-10-01), so it is
        // not sent: a save keeps the task's department, which the Operations
        // Dashboard reads to decide what is operations work.
        assigneeId: assigneeId || undefined,
        // Sent only when changed (and allowed): it moves "assigned by".
        ownerId: ownerOn && mayChangeOwner && ownerId && ownerId !== task.createdById ? ownerId : undefined,
        // Sent only when this person may change it.
        collaboratorIds: mayChangeWorkers ? cleanCollaborators(collaboratorIds, assigneeId) : undefined,
        // Each date goes only when it was changed (a due date cannot be cleared here, as before).
        entryAt: entryDate && entryDate !== entryInputOf(task) ? fromIstInput(entryDate) ?? undefined : undefined,
        dueAt: dueDate && dueDate !== dueToInput(task.dueAt) ? fromIstInput(dueDate) ?? undefined : undefined,
        remarks: finalRemarks || undefined,
      };
      if (stepChanged) {
        delete payload.status;
        Object.assign(payload, statusBody(step, stepReason, savedStep));
      }
      // Only send the reminder when the user changed it (avoids re-arming).
      if (reminderDirty) payload.remindAt = computeRemindAt();
      // Tags are no longer edited here, so they are not sent: a save leaves a
      // task's existing tags exactly as they were.

      const res = await fetch(`/api/tasks/${task.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error ?? `Failed to save task changes`);
      }
      setNewRemark("");
      if (stepChanged && data?.status) setStatus(data.status);
      if (data?.remarks) {
        setRemarksHistory(data.remarks);
      }
      if (data?.requestWarn) toast.warning(data.requestNote, "Task changes saved");
      else toast.success("Task changes saved");
      onUpdate();
    } catch (error: any) {
      const msg = error?.message ?? "An unexpected error occurred";
      setErr(msg);
      toast.error(msg, "Couldn't save task");
    } finally {
      setLoading(false);
    }
  }

  function computeRemindAt(): string | null {
    if (reminderMode === "none") return null;
    if (reminderMode === "custom") return fromIstInput(reminderCustom);
    // Relative to the due date being saved, not the one the task had.
    const dueInstant = fromIstInput(dueDate);
    if (!dueInstant) return null;
    const off = REMINDER_OFFSETS_MIN[reminderMode] ?? 0;
    return reminderInstant(dueInstant, off).toISOString();
  }

  async function runApproval(action: "submit" | "approve" | "reject") {
    setApprovalBusy(true);
    try {
      const res = await fetch(`/api/tasks/${task.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          approvalAction: action,
          ...(action === "reject" ? { approvalNote: rejectNote.trim() || undefined } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error ?? "Action failed");
      if (action === "submit") {
        setApprovalStatus("pending");
        toast.success("Submitted for approval");
      } else if (action === "approve") {
        setApprovalStatus("approved");
        setStatus("completed" as any);
        toast.success("Approved & marked complete");
      } else {
        setApprovalStatus("rejected");
        setApprovalNoteShown(rejectNote.trim());
        setStatus("in_progress" as any);
        setRejectOpen(false);
        toast.success("Task reopened for changes");
      }
      onUpdate();
    } catch (e: any) {
      toast.error(e?.message ?? "Action failed");
    } finally {
      setApprovalBusy(false);
    }
  }

  async function toggleRequiresApproval(v: boolean) {
    setRequiresApproval(v); // optimistic
    try {
      const res = await fetch(`/api/tasks/${task.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requiresApproval: v }),
      });
      if (!res.ok) throw new Error();
      onUpdate();
    } catch {
      setRequiresApproval(!v);
      toast.error("Couldn't update the approval setting");
    }
  }

  async function doCancelTask() {
    setLoading(true);
    setErr(null);
    try {
      const res = await fetch(`/api/tasks/${task.id}`, { method: "DELETE" });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data?.error ?? `Failed to cancel task`);
      }
      setConfirmCancelOpen(false);
      toast.success("Task cancelled");
      onClose();
      onUpdate();
    } catch (error: any) {
      const msg = error?.message ?? "Failed to cancel task";
      setErr(msg);
      toast.error(msg, "Couldn't cancel task");
      setLoading(false);
    }
  }

  return (
    <>
      {/* Backdrop overlay — clicking outside closes the modal. */}
      <div
        className={
          isPage
            ? "w-full"
            : "fixed inset-0 bg-black/40 backdrop-blur-[1px] z-40 transition-opacity flex items-start sm:items-center justify-center p-0 sm:p-6"
        }
        onClick={isPage ? undefined : onClose}
      >
        {/* Centered modal — or, as a page, a full-width card */}
        <div
          onClick={(e) => e.stopPropagation()}
          className={
            isPage
              ? "relative w-full bg-card text-foreground rounded-xl border border-border flex flex-col"
              : "relative w-full h-full sm:h-auto sm:max-h-[88vh] sm:w-[560px] sm:max-w-[calc(100vw-2rem)] bg-white text-foreground sm:rounded-xl border border-border shadow-2xl z-50 flex flex-col overflow-hidden animate-modal-in"
          }
        >

        {/* Header — the page has its own title and breadcrumb */}
        <div className={`px-5 py-4 border-b border-border flex items-center justify-between bg-secondary ${isPage ? "hidden" : ""}`}>
          <div>
            <h3 className="font-bold text-sm text-foreground uppercase tracking-wider">
              Task Details
            </h3>
            <span className="text-2xs text-muted-foreground font-mono">ID: {task.id.slice(0, 8)}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-slate-200 text-muted-foreground hover:text-foreground transition-colors"
          >
            <X className="size-4" />
          </button>
        </div>

        {/* Content */}
        <div className={isPage ? "p-5 sm:p-6 space-y-5" : "flex-1 overflow-y-auto p-5 space-y-5 scrollbar-thin"}>
          {err && (
            <div className="p-3 text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg flex items-center gap-1.5">
              <AlertCircle className="size-4 flex-shrink-0" />
              <span>{err}</span>
            </div>
          )}

          {ownStep && <YourSubTask steps={checklist.filter((c) => c.assigneeId === currentUserId)} busy={checklistBusy} onDone={markStep} />}

          {/* Need information: the assignee's question and who it waits on. */}
          <TaskInfoRequest
            taskId={task.id}
            meta={task.meta}
            status={task.status}
            assigneeId={task.assigneeId ?? null}
            collaboratorIds={collaboratorsOf(task)}
            createdById={task.createdById ?? null}
            currentUserId={currentUserId}
            canManageAll={canManageAll}
            onChanged={onUpdate}
          />

          <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
            <RecordProvenance
              entityType="task"
              entityId={task.id}
              createdAt={task.createdAt}
              updatedAt={task.updatedAt}
              className="min-w-0 flex-1"
            />
            <TaskTimelineButton taskId={task.id} />
          </div>

          {/* The task itself is read-only for someone who is on it only through a sub-task. */}
          <fieldset disabled={stepOnly} className="min-w-0 space-y-5">
          {/* Title and Description */}
          <div className="space-y-3">
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Task title"
              className="text-lg font-bold bg-transparent border-none focus:outline-none w-full border-b focus:border-slate-300 py-0.5"
            />

            {/* Related records — right under the title, above the description. Linked and
                unlinked from here; reads both of a task's links to a client or lead
                (TaskRelatedEntities). */}
            <TaskRelatedEntities taskId={task.id} onChanged={onUpdate} />

            {/* A financial / non-financial request's details (New task form). */}
            <TaskRequestEditor
              key={task.id}
              task={task}
              mayEdit={mayChangeWorkers || isAssignee}
              onEditing={(open) => {
                setRequestsOpen(open);
                setErr(null);
              }}
              onSaved={(t, saved) => {
                // A row's status may have moved the task's own (flag taskRowStatusSync).
                if (saved?.status && saved.status !== task.status) setStatus(saved.status as typeof task.status);
                if (saved?.remarks && saved.remarks !== task.remarks) setRemarksHistory(saved.remarks);
                // The title follows the rows only while nobody is retyping it here.
                if (t && title === task.title) setTitle(t);
                onUpdate();
              }}
            />

            <div>
              <label htmlFor={`${uid}-description`} className="text-2xs uppercase font-bold text-muted-foreground block mb-1">Description</label>
              <textarea id={`${uid}-description`}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={3}
                placeholder="No description provided. Click to add details..."
                className="input-base text-xs py-2 bg-secondary border-border focus:bg-white transition-colors"
              />
            </div>
          </div>

          <hr className="border-slate-100" />

          {/* Quick Stats Grid */}
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div>
              <label htmlFor={`${uid}-status`} className="text-2xs uppercase font-bold text-muted-foreground block mb-1">Status</label>
              {usesWorkStatus ? (
                <SelectField id={`${uid}-status`}
                  value={step}
                  onChange={(e) => setStep(e.target.value)}
                  size="sm"
                  className="w-full"
                >
                  {statusBoxOf({ status, type: task.type, meta: task.meta }, workScope).options
                    .map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </SelectField>
              ) : (
              <SelectField id={`${uid}-status`}
                value={status}
                onChange={(e) => setStatus(e.target.value as any)}
                size="sm"
                className="w-full"
              >
                <option value="open">Open</option>
                <option value="in_progress">In Progress</option>
                <option value="blocked">Blocked</option>
                <option value="completed">Completed</option>
                <option value="cancelled">Cancelled</option>
              </SelectField>
              )}
            </div>

            <div>
              <label htmlFor={`${uid}-priority`} className="text-2xs uppercase font-bold text-muted-foreground block mb-1">Priority</label>
              <SelectField id={`${uid}-priority`}
                value={priority}
                onChange={(e) => setPriority(e.target.value as any)}
                size="sm"
                className="w-full"
              >
                <option value="low">Low</option>
                <option value="normal">Normal</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </SelectField>
            </div>

            {usesWorkStatus && step !== "completed" && workStatusNeedsReason(step) && (
              <div className="col-span-2">
                <label htmlFor={`${uid}-step-reason`} className="text-2xs uppercase font-bold text-muted-foreground block mb-1">
                  Reason <span className="text-destructive">*</span>
                </label>
                <textarea id={`${uid}-step-reason`}
                  value={stepReason}
                  onChange={(e) => setStepReason(e.target.value)}
                  rows={2}
                  maxLength={2000}
                  placeholder={`Why is it ${WORK_STATUSES.find((w) => w.key === step)?.label ?? ""}?`}
                  className="input-base text-xs py-2"
                />
              </div>
            )}

            <div>
              <label htmlFor={`${uid}-entry-date`} className="text-2xs uppercase font-bold text-muted-foreground block mb-1">Entry Date &amp; Time</label>
              <DateTimeField id={`${uid}-entry-date`}
                value={entryDate}
                onChange={(e) => setEntryDate(e.target.value)}
                typeableTime={typeableTime}
                aria-label="Entry"
                size="sm"
                className="w-full"
              />
            </div>

            {task.completedAt && task.status === "completed" && (
              <div>
                <div className="text-2xs uppercase font-bold text-muted-foreground block mb-1">Closed Date</div>
                <div className="rounded-md border border-border bg-secondary/40 px-2.5 py-1.5 text-sm" data-testid="task-closed-date">
                  {formatDate(task.completedAt)}
                </div>
              </div>
            )}

            <div>
              <label htmlFor={`${uid}-due-date`} className="text-2xs uppercase font-bold text-muted-foreground block mb-1">Due Date &amp; Time</label>
              <DateTimeField id={`${uid}-due-date`}
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                typeableTime={typeableTime}
                aria-label="Due"
                size="sm"
                className="w-full"
              />
              <div className="mt-1 flex items-center gap-1">
                <span className="text-2xs uppercase text-muted-foreground font-semibold">Snooze</span>
                {[["+1d", 1], ["+1w", 7], ["+1m", 30]].map(([label, days]) => (
                  <button
                    key={label as string}
                    type="button"
                    onClick={() => quickReschedule(days as number)}
                    className="text-2xs px-1.5 py-0.5 rounded border border-border text-muted-foreground hover:bg-secondary hover:text-foreground"
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="col-span-2">
              <label className="text-2xs uppercase font-bold text-muted-foreground mb-1 flex items-center gap-1">
                <Bell className="size-3" /> Reminder <span className="normal-case font-medium text-muted-foreground">— pings the assignee</span>
              </label>
              <SelectField
                value={reminderMode}
                onChange={(e) => { setReminderMode(e.target.value); setReminderDirty(true); }}
                size="sm"
                className="w-full"
              >
                <option value="none">No reminder</option>
                <option value="at_due" disabled={!dueDate}>At the due time</option>
                <option value="1h" disabled={!dueDate}>1 hour before</option>
                <option value="3h" disabled={!dueDate}>3 hours before</option>
                <option value="1d" disabled={!dueDate}>1 day before</option>
                <option value="2d" disabled={!dueDate}>2 days before</option>
                <option value="1w" disabled={!dueDate}>1 week before</option>
                <option value="custom">Custom date &amp; time…</option>
              </SelectField>
              {reminderMode === "custom" && (
                <DateTimeField
                  value={reminderCustom}
                  onChange={(e) => { setReminderCustom(e.target.value); setReminderDirty(true); }}
                  min={istNowInput()}
                  aria-label="Reminder"
                  className="input-base text-xs mt-1.5 w-full"
                />
              )}
              {task.remindAt && !reminderDirty && (
                <p className="text-2xs text-muted-foreground mt-1">
                  Reminds {formatDate(new Date(task.remindAt), "dateTime")}
                  {task.reminderFiredAt ? " · sent" : ""}.
                </p>
              )}
              {reminderDirty && reminderMode !== "none" && (
                <p className="text-2xs text-muted-foreground mt-1">Saved when you click “Save Changes”.</p>
              )}
            </div>
          </div>

          {ownerOn && (
            <div>
              <label htmlFor={`${uid}-owner`} className="text-2xs uppercase font-bold text-muted-foreground block mb-1">Task Owner</label>
              <RmSelector
                id={`${uid}-owner`}
                value={ownerId || null}
                onChange={(id) => setOwnerId(id ?? "")}
                placeholder={task.createdById ? "—" : "Created automatically"}
                allowClear={false}
                disabled={!mayChangeOwner}
              />
            </div>
          )}

          <div>
            <label className="text-2xs uppercase font-bold text-muted-foreground block mb-1">{assignToLabel ? "Assign To" : ownerOn ? "Assignee" : "Assigned To"}</label>
            <RmSelector
              value={assigneeId || null}
              onChange={(id) => setAssigneeId(id ?? "")}
              placeholder="Unassigned (defaults to creator)"
              disabled={!mayReassign}
            />
          </div>

          <div>
            <div className="text-2xs uppercase font-bold text-muted-foreground block mb-1">Collaborators</div>
            {mayChangeWorkers ? (
              <TeamMultiSelect
                value={cleanCollaborators(collaboratorIds, assigneeId)}
                onChange={setCollaboratorIds}
                exclude={[assigneeId]}
                max={MAX_COLLABORATORS}
                placeholder="+ Add a collaborator"
              />
            ) : (
              <CollaboratorNames ids={collaboratorIds} />
            )}
          </div>

          <hr className="border-slate-100" />

          {/* Approval / verification loop */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h4 className="text-2xs uppercase font-bold text-muted-foreground flex items-center gap-1.5">
                <ShieldCheck className="size-3.5" /> Approval
              </h4>
              {isApprover && (
                <label className="flex items-center gap-1.5 text-2xs text-muted-foreground cursor-pointer">
                  <input
                    type="checkbox"
                    checked={requiresApproval}
                    onChange={(e) => toggleRequiresApproval(e.target.checked)}
                    className="size-3.5 rounded border-slate-300"
                  />
                  Requires sign-off
                </label>
              )}
            </div>

            {requiresApproval ? (
              <>
                {approvalStatus === "pending" ? (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-2xs text-amber-800 flex items-center gap-1.5">
                    <Clock3 className="size-3.5 shrink-0" /> Submitted — awaiting sign-off.
                  </div>
                ) : approvalStatus === "approved" ? (
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-2xs text-emerald-800 flex items-center gap-1.5">
                    <ShieldCheck className="size-3.5 shrink-0" /> Approved.
                  </div>
                ) : approvalStatus === "rejected" ? (
                  <div className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-2xs text-rose-800">
                    <div className="flex items-center gap-1.5 font-semibold">
                      <RotateCcw className="size-3.5 shrink-0" /> Reopened for changes
                    </div>
                    {approvalNoteShown && <div className="mt-1 text-rose-700">“{approvalNoteShown}”</div>}
                  </div>
                ) : (
                  <div className="text-2xs text-muted-foreground">Needs an approver's sign-off before it can be completed.</div>
                )}

                {approvalStatus === "pending" && isApprover ? (
                  rejectOpen ? (
                    <div className="space-y-1.5">
                      <textarea
                        value={rejectNote}
                        onChange={(e) => setRejectNote(e.target.value)}
                        rows={2}
                        placeholder="Reason for reopening (optional)…"
                        className="input-base text-xs bg-white"
                      />
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={approvalBusy}
                          onClick={() => runApproval("reject")}
                          className="flex-1 text-xs py-1.5 rounded-md border border-rose-200 bg-rose-50 text-rose-700 font-semibold hover:bg-rose-100"
                        >
                          Confirm reopen
                        </button>
                        <button type="button" onClick={() => setRejectOpen(false)} className="text-xs py-1.5 px-3 rounded-md border bg-white">
                          Back
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={approvalBusy}
                        onClick={() => runApproval("approve")}
                        className="flex-1 btn-primary text-xs py-1.5 flex items-center justify-center gap-1.5"
                      >
                        <CheckCircle2 className="size-3.5" /> Approve
                      </button>
                      <button
                        type="button"
                        disabled={approvalBusy}
                        onClick={() => setRejectOpen(true)}
                        className="flex-1 text-xs py-1.5 rounded-md border border-rose-200 text-rose-700 bg-white font-semibold hover:bg-rose-50 flex items-center justify-center gap-1.5"
                      >
                        <RotateCcw className="size-3.5" /> Reopen
                      </button>
                    </div>
                  )
                ) : approvalStatus !== "approved" && isAssignee ? (
                  <button
                    type="button"
                    disabled={approvalBusy}
                    onClick={() => runApproval("submit")}
                    className="w-full btn-primary text-xs py-1.5 flex items-center justify-center gap-1.5"
                  >
                    <Send className="size-3.5" /> {approvalStatus === "pending" ? "Re-submit for approval" : "Submit for approval"}
                  </button>
                ) : null}
              </>
            ) : (
              isApprover && (
                <p className="text-2xs text-muted-foreground">
                  Turn on sign-off to require an approver to verify this task before it's marked complete.
                </p>
              )
            )}
          </div>

          </fieldset>

          <hr className="border-slate-100" />

          {/* "How we do this" — the firm's SOPs for this task (renders nothing,
              not even its divider, when none is linked). */}
          <HowWeDoThis taskId={task.id} />

          {/* Action points (checklist) — the sub-steps to complete this task. */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-2xs uppercase font-bold text-muted-foreground flex items-center gap-1.5">
                <ListChecks className="size-3.5" /> Sub-tasks
                {checklist.length > 0 && (
                  <span className="text-muted-foreground normal-case font-semibold">· {doneCount}/{checklist.length} done</span>
                )}
              </h4>
              {checklistBusy && <Loader2 className="size-3 animate-spin text-brand-cyan" />}
            </div>

            {checklist.length > 0 && (
              <div className="h-1.5 w-full rounded-full bg-secondary overflow-hidden">
                <div
                  className="h-full bg-emerald-500 transition-all"
                  style={{ width: `${Math.round((doneCount / checklist.length) * 100)}%` }}
                />
              </div>
            )}

            <div className="space-y-2">
              {checklist.map((c) => {
                const st = subTaskStatus(c);
                const meta = ({
                  not_started: { label: "Not started", dot: "bg-slate-300", text: "text-muted-foreground" },
                  in_progress: { label: "In progress", dot: "bg-sky-500", text: "text-sky-700" },
                  completed: { label: "Completed", dot: "bg-emerald-500", text: "text-emerald-700" },
                  assigned_to_other: { label: "Assigned to other", dot: "bg-violet-500", text: "text-violet-700" },
                } as const)[st];
                return (
                  <FileDrop key={c.id} label="Drop to attach to this sub-task"><fieldset disabled={stepOnly && c.assigneeId !== currentUserId} className="group min-w-0 rounded-lg border border-slate-100 bg-secondary/60 px-2.5 py-2 space-y-1.5">
                    <div className="flex items-center gap-2">
                      {/* Tick = done. Untick puts it back to Not started. */}
                      <input
                        type="checkbox"
                        checked={st === "completed"}
                        onChange={(e) => setStatusOf(c.id, e.target.checked ? "completed" : "not_started")}
                        disabled={checklistBusy}
                        className="size-4 shrink-0 rounded accent-emerald-600"
                        aria-label={st === "completed" ? "Mark sub-task not done" : "Mark sub-task completed"}
                        title={st === "completed" ? "Completed — untick to reopen" : "Tick when this sub-task is done"}
                      />
                      <span className={`shrink-0 relative inline-flex items-center gap-1.5 rounded-full bg-white border border-border pl-2 pr-1 py-0.5 text-2xs font-semibold ${meta.text}`}>
                        <span className={`size-2 rounded-full ${meta.dot}`} />
                        <select
                          value={st}
                          onChange={(e) => setStatusOf(c.id, e.target.value as SubTaskStatus)}
                          disabled={checklistBusy}
                          aria-label="Sub-task status"
                          className="bg-transparent text-2xs font-semibold cursor-pointer focus:outline-none"
                        >
                          <option value="not_started">Not started</option>
                          <option value="in_progress">In progress</option>
                          <option value="completed">Completed</option>
                          {st === "assigned_to_other" && <option value="assigned_to_other">Assigned to other</option>}
                        </select>
                      </span>
                      <span className={`flex-1 text-xs leading-relaxed ${st === "completed" ? "line-through text-muted-foreground" : "text-foreground"}`}>
                        {c.text}
                      </span>
                      {!stepOnly && <button
                        type="button"
                        onClick={() => removePoint(c.id)}
                        className="shrink-0 text-muted-foreground hover:text-rose-600 opacity-0 group-hover:opacity-100 transition-opacity"
                        aria-label="Remove sub-task"
                      >
                        <Trash className="size-3.5" />
                      </button>}
                    </div>
                    <div className="flex items-center gap-2">
                      <DateField
                        value={c.actionDate ?? ""}
                        onChange={(e) => setPointField(c.id, { actionDate: e.target.value || null })}
                        size="sm"
                        className="w-[8.5rem]"
                        aria-label="Action date"
                      />
                      <input
                        value={c.remark ?? ""}
                        onChange={(e) => updateLocal(c.id, { remark: e.target.value })}
                        onBlur={(e) => setPointField(c.id, { remark: e.target.value })}
                        placeholder="Remark…"
                        className="input-base h-7 text-2xs flex-1 bg-white"
                        aria-label="Remark"
                      />
                    </div>
                    {c.movedToTaskId && (
                      <a href={`/dashboard/tasks/${c.movedToTaskId}`} className="inline-block text-2xs font-semibold text-primary hover:underline">
                        Opened as its own task →
                      </a>
                    )}
                    {/* Delegate this sub-task to a teammate — they're notified and
                        can open + edit this task. */}
                    <fieldset disabled={stepOnly} className="flex min-w-0 items-center gap-2">
                      <span className="text-2xs uppercase font-bold text-muted-foreground shrink-0">Assign</span>
                      <RmSelector
                        value={c.assigneeId ?? null}
                        onChange={(uid) =>
                          setPointField(c.id, {
                            assigneeId: uid,
                            status: uid
                              ? subTaskStatus(c) === "completed"
                                ? c.status
                                : "assigned_to_other"
                              : subTaskStatus(c) === "assigned_to_other"
                                ? "not_started"
                                : c.status,
                          })
                        }
                        placeholder="Unassigned — assign to a teammate…"
                        className="flex-1"
                      />
                    </fieldset>
                    {/* The sub-task's own files (they show in Attachments below too). */}
                    <SubTaskFiles taskId={task.id} subTaskId={c.id} />
                  </fieldset></FileDrop>
                );
              })}
            </div>

            {!stepOnly && <div className="flex gap-2">
              <input
                value={newPoint}
                onChange={(e) => setNewPoint(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addPoint(); } }}
                placeholder="Add a sub-task and press Enter…"
                className="input-base text-xs flex-1 bg-white"
              />
              <button
                type="button"
                onClick={addPoint}
                disabled={!newPoint.trim() || checklistBusy}
                className="btn-secondary text-xs px-2.5 disabled:opacity-50"
                aria-label="Add action point"
              >
                <Plus className="size-3.5" />
              </button>
            </div>}

            {allDone && status !== "completed" && !stepOnly && (
              <button
                type="button"
                onClick={completeTaskNow}
                disabled={loading}
                className="w-full btn-primary text-xs py-1.5 flex items-center justify-center gap-1.5"
              >
                <CheckCircle2 className="size-3.5" /> All points done — mark task complete
              </button>
            )}
          </div>

          <hr className="border-slate-100" />

          {/* Dependency (blocked by). Watchers, time tracking and tags were
              taken off the editor at the firm's request (2026-10-01); a task's
              existing watchers, time log and tags are kept, just not shown. */}
          <TaskWatchersDeps
            taskId={task.id}
            currentUserId={currentUserId}
            initialBlockedById={task.blockedByTaskId ?? null}
            onChanged={onUpdate}
            showWatchers={false}
          />

          <hr className="border-slate-100" />

          {/* Attachments */}
          <TaskAttachments taskId={task.id} subTasks={checklist.map((c) => ({ id: c.id, text: c.text }))} />

          <hr className="border-slate-100" />

          {/* Comments — real threaded log with author + @mentions. */}
          <div className="space-y-3">
            <h4 className="text-2xs uppercase font-bold text-muted-foreground">Comments</h4>
            <TaskComments taskId={task.id} currentUserId={currentUserId} />

            {/* Legacy prepend-only remarks (pre-comments) — read-only, collapsed. */}
            {remarksHistory && (
              <details className="mt-1">
                <summary className="text-2xs uppercase font-bold text-muted-foreground cursor-pointer">Earlier notes (legacy log)</summary>
                <div className="space-y-3 max-h-48 overflow-y-auto pr-1 scrollbar-thin mt-2">
                  {remarksHistory.split("\n\n").map((chunk, idx) => {
                    const match = chunk.match(/^\[(.*?)\]\s*([\s\S]*)$/);
                    const timestamp = match ? match[1] : null;
                    const content = match ? match[2] : chunk;
                    return (
                      <div key={idx} className="flex gap-2.5 items-start">
                        <div className="w-6 h-6 rounded-full bg-secondary border text-2xs font-bold text-muted-foreground flex items-center justify-center flex-shrink-0 mt-0.5">
                          💬
                        </div>
                        <div className="flex-1 min-w-0 bg-secondary border border-slate-100 rounded-lg p-2.5">
                          {timestamp && <div className="text-2xs text-muted-foreground font-semibold mb-1">{timestamp}</div>}
                          <div className="text-xs text-foreground whitespace-pre-wrap leading-relaxed">{content}</div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </details>
            )}
          </div>
        </div>

        {/* Footer controls */}
        <div className={`px-5 py-4 border-t border-border bg-secondary flex justify-between gap-3 flex-shrink-0 ${isPage ? "sticky bottom-0 z-10 rounded-b-xl" : ""}`}>
          {/* A collaborator cannot remove the task, so is not offered it. It moves to Trash, so it is a delete. */}
          {mayReassign && canDelete && !stepOnly && (
            <button
              type="button"
              onClick={() => setConfirmCancelOpen(true)}
              disabled={loading}
              className="px-3 py-1.5 border border-rose-200 text-rose-700 hover:bg-rose-50 text-xs font-semibold rounded-md flex items-center gap-1 bg-white"
            >
              <Trash className="size-3.5" /> Cancel Task
            </button>
          )}

          <div className="flex gap-2 ml-auto">
            <button
              type="button"
              onClick={onClose}
              disabled={loading}
              className="px-3 py-1.5 border hover:bg-secondary text-xs font-semibold rounded-md bg-white"
            >
              Close
            </button>
            {!stepOnly && <button
              type="button"
              onClick={handleSave}
              disabled={loading}
              className="btn-primary text-xs py-1.5 px-4 font-semibold rounded-md flex items-center gap-1"
            >
              {loading ? "Saving..." : "Save Changes"}
            </button>}
          </div>
        </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirmCancelOpen}
        title="Cancel this task?"
        message="The task will be marked cancelled. This can't be undone from here."
        confirmLabel="Cancel task"
        cancelLabel="Keep task"
        tone="danger"
        busy={loading}
        onConfirm={doCancelTask}
        onCancel={() => setConfirmCancelOpen(false)}
      />

      {/* Modal open animation (fade + subtle scale) */}
      <style jsx global>{`
        @keyframes modal-in {
          from {
            opacity: 0;
            transform: translateY(8px) scale(0.98);
          }
          to {
            opacity: 1;
            transform: translateY(0) scale(1);
          }
        }
        .animate-modal-in {
          animation: modal-in 0.18s cubic-bezier(0.16, 1, 0.3, 1) forwards;
        }
      `}</style>
    </>
  );
}
