"use client";

import { useCanDelete } from "@/components/common/CanDelete";
import { Fragment, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { openInfoRequest } from "@/lib/tasks/info-request";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { RowActions } from "@/components/common/RowActions";
import { SelectField } from "@/components/ui/SelectField";
import { RmSelector } from "@/components/common/RmSelector";
import { useToast } from "@/components/ui/Toast";
import { Avatar } from "@/components/ui/Avatar";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { promptDialog } from "@/components/ui/ConfirmProvider";
import { statusBody, statusBoxOf, type WorkScope } from "@/lib/tasks/status-choices";
import { workStatusLabel, workStatusNeedsReason } from "@/lib/tasks/work-status";
import { collaboratorsOf } from "@/lib/tasks/collaborators";
import { taskChecklist, type Task } from "@/db/schema";
import { Loader2, ListChecks, Trash2, Clock3, ShieldCheck, CalendarClock, Gauge, Check, X, Pencil, ChevronDown } from "lucide-react";
import { DateField } from "@/components/ui/DateField";
import { isPastDue } from "@/lib/tasks/due";
import { CollaboratorCount } from "@/components/tasks/CollaboratorNames";
import { useFirmFlag } from "@/components/common/FirmFlags";
import { OWN_STEP_FLAG, isStepOnly, openStepsOf, stepsOf } from "@/lib/tasks/own-step";
import { TASK_CLIENT_COLUMN_FIRST_FLAG, clientColumnWidth } from "@/lib/tasks/client-column-first";
import { EXTRA_PREFIX } from "@/lib/list-columns/prefs";

// Priority → left-accent stripe colour (row hierarchy at a glance).
const PRIORITY_ACCENT: Record<string, string> = {
  urgent: "bg-rose-500",
  high: "bg-amber-400",
  normal: "bg-slate-300",
  low: "bg-slate-200",
};
// Priority / status → tinted select text so the inline controls read as pills.
const PRIORITY_TEXT: Record<string, string> = {
  urgent: "text-rose-700",
  high: "text-amber-700",
  normal: "text-muted-foreground",
  low: "text-muted-foreground",
};
// Due-date buckets for the "Group by due" view — fixed display order.
const BUCKET_ORDER = ["overdue", "today", "week", "later", "nodate", "done"] as const;
const BUCKET_META: Record<string, { label: string; tone: string }> = {
  overdue: { label: "Overdue", tone: "text-rose-600" },
  today: { label: "Due today", tone: "text-amber-600" },
  week: { label: "This week", tone: "text-foreground" },
  later: { label: "Later", tone: "text-muted-foreground" },
  nodate: { label: "No due date", tone: "text-muted-foreground" },
  done: { label: "Completed & closed", tone: "text-muted-foreground" },
};
function dueBucketKey(t: { status: string; dueAt: Date | string | null }): string {
  if (t.status === "completed" || t.status === "cancelled") return "done";
  if (!t.dueAt) return "nodate";
  const due = new Date(t.dueAt).getTime();
  const now = Date.now();
  if (due < now) return "overdue";
  if (new Date(t.dueAt).toDateString() === new Date().toDateString()) return "today";
  if (due < now + 7 * 86400000) return "week";
  return "later";
}

/**
 * "Today", "Tomorrow", "in 3 days", "5 days ago", else the date. A due date is
 * usually in the future, and the shared formatRelative only speaks the past.
 */
function dueRelative(value: Date | string): string {
  const due = new Date(value);
  if (isNaN(due.getTime())) return "—";
  const now = new Date();
  const dayOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((dayOf(due) - dayOf(now)) / 86_400_000);
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days === -1) return "Yesterday";
  if (days > 1 && days < 7) return `in ${days} days`;
  if (days < -1 && days > -7) return `${-days} days ago`;
  return due.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    ...(due.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
}

const PRIORITY_LABEL: Record<string, string> = { urgent: "Urgent", high: "High", normal: "Normal", low: "Low" };

interface TaskRow {
  task: Task;
  assignee: string | null;
  /** Names of the teammates working on it with the assignee. */
  collaborators?: string[];
  /** Creator's name ("assigned by"). */
  createdBy?: string | null;
  /** Resolved from related_investor_id or the older subject link. */
  investorId?: string | null;
  investorName: string | null;
  /** The client's own PAN, when the firm shows it (lib/tasks/client-pan.ts). */
  investorPan?: string | null;
  investorAvatarUrl?: string | null;
  leadId?: string | null;
  leadName: string | null;
  leadAvatarUrl?: string | null;
}

interface TaskListProps {
  initialRows: TaskRow[];
  currentUserId: string;
  canManageAll?: boolean;
  /** ?task=<id> deep-link (e.g. from the Service tracker) — opens the drawer. */
  initialOpenTaskId?: string;
  /** The PAN column after Client / Lead — a firm switch. */
  showPan?: boolean;
  /** The columns in the order to draw them ("Manage columns"); an added field's key is `x:<field>`. */
  columns: string[];
  extraLabels?: Record<string, string>;
  /** Added fields' values, by task id then field key. */
  extraValues?: Record<string, Record<string, string>>;
  /** Total tasks matching the current filters (across all pages). */
  total?: number;
  /** Search + filter + sort + view controls, rendered in the table header. */
  toolbar?: ReactNode;
  /** A Status box on every row — a firm switch (lib/tasks/status-choices). */
  statusInList?: { workStatus: WorkScope; canEdit: boolean; canEditAll: boolean } | null;
}

export function TaskList({ initialRows, currentUserId, canManageAll = false, initialOpenTaskId, total = 0, toolbar, showPan = false, statusInList = null, columns, extraLabels = {}, extraValues = {} }: TaskListProps) {
  const router = useRouter();
  // Shah Financial: Client / Lead is the first column, Task the second (lib/tasks/client-column-first.ts).
  const clientFirst = useFirmFlag(TASK_CLIENT_COLUMN_FIRST_FLAG);
  const clientW = clientColumnWidth(clientFirst);
  // A sub-task given to me is shown, and finished, on its own (lib/tasks/own-step).
  const ownStep = useFirmFlag(OWN_STEP_FLAG);
  const toast = useToast();
  const [rows, setRows] = useState(initialRows);
  // A task opens as its own page (/dashboard/tasks/[id]) — the dialog was too
  // small for the description, checklist, comments and time log.
  const openTask = (id: string) => router.push(`/dashboard/tasks/${id}`);

  // Clone: the same task again (lib/tasks/clone), opened on its page to be changed.
  const cloning = useRef(false);
  async function cloneTask(id: string) {
    if (cloning.current) return;
    cloning.current = true;
    try {
      const res = await fetch(`/api/tasks/${id}/clone`, { method: "POST" });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error ?? "Couldn't clone the task");
      const booked = j.businessEntryIds?.length || j.businessEntryId;
      toast.success(booked ? "Task cloned, with its own draft Business Entry" : "Task cloned");
      openTask(j.id);
    } catch (err: any) {
      toast.error(err?.message ?? "Couldn't clone the task", "Clone failed");
    } finally {
      cloning.current = false;
    }
  }

  // Old ?task=<id> deep-links (notifications, emails) go to that page.
  useEffect(() => {
    if (initialOpenTaskId) router.replace(`/dashboard/tasks/${initialOpenTaskId}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialOpenTaskId]);
  const [completingTaskId, setCompletingTaskId] = useState<string | null>(null);

  // Bulk-select states
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const canDelete = useCanDelete();
  const [selectMenuOpen, setSelectMenuOpen] = useState(false);
  const [selectingAll, setSelectingAll] = useState(false);
  const selectMenuRef = useRef<HTMLDivElement>(null);
  const sp = useSearchParams();

  // Human-readable name for whatever narrowed the list, so an empty result can
  // say WHICH filter found nothing ("No cancelled tasks") instead of a generic
  // "all caught up" that reads like the filter silently failed.
  const activeFilterLabel = (() => {
    const parts: string[] = [];
    const q = sp.get("q");
    if (q) parts.push(`matching “${q}”`);
    for (const [key, prefix] of [
      ["status", ""],
      ["priority", " priority"],
      ["type", ""],
      ["department", ""],
    ] as const) {
      const v = sp.get(key);
      if (!v) continue;
      parts.push(
        v
          .split(",")
          .filter(Boolean)
          .map((s) => s.replace(/_/g, " "))
          .join(" / ") + prefix
      );
    }
    if (sp.get("mine") === "1") parts.push("assigned to me");
    if (sp.get("overdue") === "1") parts.push("overdue");
    return parts.join(" · ");
  })();

  // Sync rows from parent when query changes
  if (JSON.stringify(initialRows.map(r => r.task.id)) !== JSON.stringify(rows.map(r => r.task.id))) {
    setRows(initialRows);
    setSelected(new Set());
  }

  useEffect(() => {
    if (!selectMenuOpen) return;
    function onDown(e: MouseEvent) {
      if (selectMenuRef.current && !selectMenuRef.current.contains(e.target as Node)) setSelectMenuOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [selectMenuOpen]);

  const pageIds = rows.map((r) => r.task.id);
  const allPageSelected = rows.length > 0 && pageIds.every((id) => selected.has(id));
  function toggleSelect(id: string) {
    setSelected((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  }
  function selectThisPage() {
    setSelected(new Set(pageIds));
    setSelectMenuOpen(false);
  }
  /** Select every task matching the current filters (across all pages). */
  async function selectAllPages() {
    setSelectMenuOpen(false);
    setSelectingAll(true);
    try {
      const res = await fetch(`/api/tasks/ids?${sp.toString()}`);
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j?.error ?? "Failed");
      setSelected(new Set(Array.isArray(j.ids) ? j.ids : []));
      if (j.capped) toast.success(`Selected the first ${j.limit} tasks (the max per bulk action).`);
    } catch {
      toast.error("Couldn't select all tasks");
    } finally {
      setSelectingAll(false);
    }
  }

  async function runBulk(action: "status" | "priority" | "assign" | "cancel" | "delete" | "reschedule", value?: string) {
    if (selected.size === 0 || bulkBusy) return;
    setBulkBusy(true);
    try {
      const res = await fetch("/api/tasks/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: [...selected], action, value }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error ?? "Bulk action failed");
      const n = j.updated ?? j.deleted ?? 0;
      // Tasks that need approval are submitted for it instead of completing.
      const sent = Number(j.sentForApproval ?? 0);
      toast.success(
        (action === "delete" ? `Deleted ${n} task${n === 1 ? "" : "s"}` : `Updated ${n} task${n === 1 ? "" : "s"}`) +
          (sent > 0 ? ` · ${sent} sent for approval` : ""),
      );
      setSelected(new Set());
      setConfirmBulkDelete(false);
      router.refresh();
    } catch (e: any) {
      toast.error(e?.message ?? "Bulk action failed", "Action failed");
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleToggleComplete(taskId: string, isCompleted: boolean, e: React.MouseEvent) {
    e.stopPropagation(); // prevent opening the drawer
    setCompletingTaskId(taskId);
    
    // Optimistic Update
    const previousRows = [...rows];
    setRows(prev =>
      prev.map(r =>
        r.task.id === taskId
          ? { ...r, task: { ...r.task, status: isCompleted ? "completed" : "open" } }
          : r
      )
    );

    try {
      const res = await fetch(`/api/tasks/${taskId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: isCompleted ? "completed" : "open" }),
      });

      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d?.error ?? "Failed to update status");
      // A task that needs approval is submitted, not completed (the API's rule).
      if (isCompleted && d?.status !== "completed") {
        setRows(previousRows);
        toast.success("Sent for approval — it completes once signed off");
      } else {
        toast.success(isCompleted ? "Task marked complete" : "Task reopened");
      }
      // Allow some animation feedback, then reload to filter out
      setTimeout(() => {
        router.refresh();
      }, 300);
    } catch (err: any) {
      // Revert on error
      setRows(previousRows);
      toast.error(err?.message ?? "Could not update the task", "Update failed");
    } finally {
      setCompletingTaskId(null);
    }
  }

  /** Finish my own sub-task; the task around it stays with its assignee. */
  async function finishStep(taskId: string, stepId: string, e: React.MouseEvent) {
    e.stopPropagation();
    setCompletingTaskId(taskId);
    try {
      const res = await fetch(`/api/tasks/${taskId}/sub-tasks/${stepId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ done: true }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d?.error ?? "Couldn't update the sub-task");
      setRows((prev) => prev.map((r) => (r.task.id === taskId
        ? { ...r, task: { ...r.task, meta: { ...((r.task.meta as Record<string, unknown>) ?? {}), checklist: d.checklist } as Task["meta"] } }
        : r)));
      toast.success("Your sub-task is done");
      setTimeout(() => router.refresh(), 300);
    } catch (err: any) {
      toast.error(err?.message ?? "Couldn't update the sub-task", "Update failed");
    } finally {
      setCompletingTaskId(null);
    }
  }

  const [savingStatus, setSavingStatus] = useState<string | null>(null);
  /** The row's Status box: the same choices, and the same save, as the task page's. */
  async function changeStatus(task: Task, value: string) {
    if (savingStatus) return;
    let reason: string | undefined;
    if (workStatusNeedsReason(value)) {
      const answer = await promptDialog({
        title: workStatusLabel(value),
        label: "Reason",
        placeholder: `Why is it ${workStatusLabel(value)}?`,
        multiline: true,
        maxLength: 2000,
        confirmLabel: "Save",
      });
      if (!answer?.trim()) return;
      reason = answer;
    }
    setSavingStatus(task.id);
    try {
      const body = statusBody(value, reason, statusInList ? statusBoxOf(task, statusInList.workStatus).value : undefined);
      const res = await fetch(`/api/tasks/${task.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d?.error ?? "Failed to update status");
      setRows((prev) => prev.map((r) => (r.task.id === task.id ? { ...r, task: { ...r.task, status: d.status, meta: d.meta, remarks: d.remarks } } : r)));
      // A task that needs approval is submitted, not completed (the API's rule).
      if ((value === "completed" || value === "link_approved") && d.status !== "completed") {
        toast.success("Sent for approval — it completes once signed off");
      } else if (d.requestWarn) {
        toast.warning(d.requestNote, "Status updated");
      } else {
        toast.success("Status updated");
      }
      router.refresh();
    } catch (err: any) {
      toast.error(err?.message ?? "Could not update the status", "Update failed");
    } finally {
      setSavingStatus(null);
    }
  }

  async function handlePriorityChange(taskId: string, newPriority: string) {
    const previousRows = [...rows];
    setRows(prev =>
      prev.map(r =>
        r.task.id === taskId
          ? { ...r, task: { ...r.task, priority: newPriority as any } }
          : r
      )
    );
    try {
      const res = await fetch(`/api/tasks/${taskId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ priority: newPriority }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d?.error ?? "Failed to update priority");
      }
      toast.success(`Priority set to ${newPriority}`);
      router.refresh();
    } catch (err: any) {
      setRows(previousRows);
      toast.error(err?.message ?? "Could not update the priority", "Update failed");
    }
  }

  // Added fields widen the list past the screen: it scrolls sideways rather than squeeze the task's name.
  const added = columns.filter((k) => k.startsWith(EXTRA_PREFIX)).length;
  const widths: Record<string, number> = { title: 240, client: clientFirst ? 192 : 128, pan: 96, due: 80, priority: 56, assignee: 128, source: 80, status: 160 };
  const minWidth = added ? columns.reduce((px, k) => px + (widths[k] ?? 128) + 8, 180) : 0;
  const headCell: Record<string, { className: string; label: string }> = {
    title: { className: "flex-1 min-w-0", label: "Task" },
    client: { className: `hidden xl:block ${clientW} shrink-0`, label: "Client / Lead" },
    pan: { className: "hidden xl:block w-24 shrink-0", label: "PAN" },
    due: { className: "hidden sm:block w-20 shrink-0", label: "Due" },
    status: { className: "hidden sm:block w-40 shrink-0", label: "Status" },
    priority: { className: "hidden sm:block w-14 shrink-0", label: "Priority" },
    assignee: { className: "w-32 shrink-0", label: "Assigned to" },
    source: { className: "hidden xl:block w-20 shrink-0", label: "Source" },
  };

  return (
    // Clipped sideways only: overflow-hidden also cut the Filters panel off at the foot of a short list.
    <div data-table="tasks" className="border rounded-lg bg-card bg-white overflow-x-clip shadow-sm flex flex-col">
      {/* Bulk action bar — appears when rows are selected. */}
      {selected.size > 0 && (
        <div className="rounded-t-lg px-3 py-2 border-b bg-brand-cyan-light/20 flex items-center gap-2 flex-wrap text-xs">
          <span className="font-semibold text-foreground">{selected.size} selected</span>
          {/* The three things a selection is for, first: done, whose, when. */}
          <button onClick={() => runBulk("status", "completed")} disabled={bulkBusy} className="btn-secondary text-xs py-1 px-2.5 inline-flex items-center gap-1">
            <Check className="size-3.5" /> Mark done
          </button>
          <div className="w-44">
            <RmSelector value={null} onChange={(id) => id && runBulk("assign", id)} placeholder="Reassign to…" />
          </div>
          <div className="inline-flex items-center gap-1">
            <span className="text-muted-foreground">Change due date:</span>
            <button
              onClick={() => { const d = new Date(); d.setHours(18, 0, 0, 0); runBulk("reschedule", d.toISOString()); }}
              disabled={bulkBusy}
              className="btn-ghost text-xs py-1 px-2"
            >
              Today
            </button>
            <button
              onClick={() => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(18, 0, 0, 0); runBulk("reschedule", d.toISOString()); }}
              disabled={bulkBusy}
              className="btn-ghost text-xs py-1 px-2"
            >
              Tomorrow
            </button>
            <button
              onClick={() => { const d = new Date(); d.setDate(d.getDate() + 7); d.setHours(18, 0, 0, 0); runBulk("reschedule", d.toISOString()); }}
              disabled={bulkBusy}
              className="btn-ghost text-xs py-1 px-2"
            >
              Next week
            </button>
            <DateField
              onChange={(e) => { if (e.target.value) { const d = new Date(e.target.value); d.setHours(18, 0, 0, 0); runBulk("reschedule", d.toISOString()); } }}
              className="input-base h-7 text-xs w-[130px]"
              aria-label="Change due date to"
            />
          </div>
          <span className="h-4 w-px bg-border" aria-hidden />
          <div onClick={(e) => e.stopPropagation()}>
            <SelectField value="" onChange={(e) => e.target.value && runBulk("priority", e.target.value)} size="sm" className="w-32">
              <option value="">Set priority…</option>
              <option value="low">Low</option>
              <option value="normal">Normal</option>
              <option value="high">High</option>
              <option value="urgent">Urgent</option>
            </SelectField>
          </div>
          <button onClick={() => runBulk("cancel")} disabled={bulkBusy} className="btn-ghost text-xs py-1 px-2 text-rose-600">Cancel tasks</button>
          {canDelete && (
            <button onClick={() => setConfirmBulkDelete(true)} disabled={bulkBusy} className="text-xs py-1 px-2.5 rounded-md border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 inline-flex items-center gap-1 font-medium">
              <Trash2 className="size-3.5" /> Delete
            </button>
          )}
          {bulkBusy && <Loader2 className="size-3.5 animate-spin text-brand-cyan" />}
          <button onClick={() => setSelected(new Set())} className="ml-auto text-muted-foreground hover:underline">Clear</button>
        </div>
      )}

      {/* The header always renders — including when the list is empty — so the
          search / filter / sort / view controls stay reachable. */}
      <div className="group/list">
        {/* Table header — select control (hover-reveal) + search/filter/sort/view toolbar. */}
        <div className="rounded-t-lg px-3 sm:px-4 py-2 border-b bg-white flex items-center gap-3">
          <div className={`flex items-center gap-2 shrink-0 transition-opacity ${selected.size > 0 ? "opacity-100" : "opacity-0 group-hover/list:opacity-100 focus-within:opacity-100"}`}>
            <input
              type="checkbox"
              checked={allPageSelected}
              onChange={() => (allPageSelected ? setSelected(new Set()) : selectThisPage())}
              className="size-3.5 rounded border-slate-300"
              aria-label="Select tasks on this page"
            />
            <div className="relative" ref={selectMenuRef}>
              <button
                type="button"
                onClick={() => setSelectMenuOpen((o) => !o)}
                className="inline-flex items-center gap-1 text-2xs text-muted-foreground hover:text-foreground"
              >
                {selectingAll ? <Loader2 className="size-3 animate-spin" /> : null}
                Select <ChevronDown className="size-3 opacity-60" />
              </button>
              {selectMenuOpen && (
                <div className="absolute left-0 top-full mt-1 z-20 w-56 rounded-md border bg-popover shadow-md py-1 text-xs">
                  <button type="button" onClick={selectThisPage} className="w-full text-left px-3 py-1.5 hover:bg-accent">
                    This page <span className="text-muted-foreground">({rows.length})</span>
                  </button>
                  <button type="button" onClick={selectAllPages} className="w-full text-left px-3 py-1.5 hover:bg-accent">
                    All tasks <span className="text-muted-foreground">({total.toLocaleString("en-IN")})</span>
                  </button>
                  {selected.size > 0 && (
                    <button type="button" onClick={() => { setSelected(new Set()); setSelectMenuOpen(false); }} className="w-full text-left px-3 py-1.5 hover:bg-accent text-rose-600">
                      Clear selection
                    </button>
                  )}
                </div>
              )}
            </div>
            {selected.size > 0 && <span className="text-2xs text-muted-foreground whitespace-nowrap">· {selected.size} selected</span>}
          </div>
          {toolbar && <div className="flex-1 min-w-0">{toolbar}</div>}
        </div>
        {/* min-h keeps the table the same height when a filter returns nothing,
            so the page doesn't collapse under the toolbar. The header above is
            always rendered — previously the empty state replaced it, which hid
            the very filter controls needed to undo the filter. */}
        {/* Column headings — named ONCE here instead of repeating a tiny
            "Assigned by / Assigned to" caption inside all 50 rows, which was
            most of the visual noise in the list. Hidden on the breakpoints
            where those columns themselves are hidden. */}
        <div className={added ? "overflow-x-auto" : undefined}>
        <div className={added ? "md:min-w-[var(--list-min)]" : undefined} style={added ? ({ "--list-min": `${minWidth}px` } as CSSProperties) : undefined}>
        {rows.length > 0 && (
          <div className="hidden md:flex items-center gap-2 px-4 py-1.5 border-b border-border bg-secondary/40 text-2xs font-semibold uppercase tracking-wide text-muted-foreground">
            <span className="size-3.5 shrink-0" aria-hidden />
            <span className="size-5 shrink-0" aria-hidden />
            {columns.map((key) => (
              <span key={key} data-col={key} className={headCell[key]?.className ?? "hidden md:block w-32 shrink-0 truncate"}>
                {headCell[key]?.label ?? extraLabels[key] ?? ""}
              </span>
            ))}
            <span className="w-[68px] shrink-0 text-right">Actions</span>
          </div>
        )}
        <ul className="divide-y divide-border max-h-[60vh] min-h-[240px] overflow-y-auto scrollbar-thin">
          {rows.length === 0 && (
            <li className="p-12 text-center">
              <div className="mx-auto size-12 rounded-full bg-secondary flex items-center justify-center mb-3">
                <ListChecks className="size-6 text-muted-foreground" />
              </div>
              <div className="text-sm font-semibold text-foreground">
                {activeFilterLabel ? `No ${activeFilterLabel} tasks` : "You're all caught up"}
              </div>
              <p className="text-xs text-muted-foreground mt-1 max-w-sm mx-auto">
                {activeFilterLabel
                  ? `Nothing matches ${activeFilterLabel}. Clear the filter to see the rest.`
                  : "No tasks match this view. Create one, or let workflows add them automatically when SIPs fail, reviews come due, or KYC expires."}
              </p>
              <div className="mt-4 flex items-center justify-center gap-2">
                {activeFilterLabel && (
                  <button
                    type="button"
                    onClick={() => router.push("/dashboard/tasks")}
                    className="btn-secondary !px-3 !py-1.5"
                  >
                    <X className="size-4" /> Clear filters
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => router.push("/dashboard/tasks/new")}
                  className="inline-flex items-center gap-1.5 rounded-md bg-primary text-primary-foreground px-3 py-1.5 text-sm font-medium"
                >
                  <ListChecks className="size-4" /> New task
                </button>
              </div>
            </li>
          )}
          {rows.map((row) => {
            const t = row.task;
            // `cancelled` and `completed` are different outcomes and must not
            // look identical: filtering by Cancelled used to render rows with
            // the green completed tick, so a correct result looked like the
            // filter was returning completed tasks.
            const isCompleted = t.status === "completed";
            const isCancelled = t.status === "cancelled";
            const isDone = isCompleted || isCancelled;
            const creatorName = row.createdBy ?? "System";
            // "You", not "Me": the list talks to the reader.
            const isYou = !!row.assignee && t.assigneeId === currentUserId;
            const assigneeLabel = row.assignee ? (isYou ? "You" : row.assignee) : "Unassigned";
            // A workflow stamps its run id; a task with no creator came from the
            // system too (imports, older automations).
            const automated = !!t.workflowRunId || !t.createdById;
            const overdue = !isDone && isPastDue(t.dueAt);
            // On this task only through a sub-task: the tick is for that, not the task.
            const mySteps = ownStep && !isDone && isStepOnly(t, currentUserId) ? stepsOf(t.meta, currentUserId) : [];
            const myOpen = mySteps.length ? openStepsOf(t.meta, currentUserId) : [];
            const stepDone = mySteps.length > 0 && myOpen.length === 0 && !canManageAll;
            const statusBox = statusInList ? statusBoxOf(t, statusInList.workStatus) : null;
            // Where the save would refuse it, the box only reads.
            const statusLocked = !statusInList?.canEdit || (!statusInList.canEditAll && (
              mySteps.length > 0
              || !(t.assigneeId === currentUserId || t.createdById === currentUserId || collaboratorsOf(t).includes(currentUserId) || taskChecklist(t.meta).some((c) => c.assigneeId === currentUserId))
            ));
            const tickLabel = isDone ? "Reopen task"
              : stepDone ? "Your sub-task is done"
              : myOpen.length === 1 ? `Mark your sub-task done: ${myOpen[0].text}`
              : myOpen.length ? "Open your sub-tasks"
              : "Mark complete";
            const investorId = row.investorId ?? t.relatedInvestorId;
            const leadId = row.leadId ?? t.relatedLeadId;
            const related = investorId && row.investorName
              ? { href: `/dashboard/investors/${investorId}`, name: row.investorName, kind: "Client" }
              : leadId && row.leadName
                ? { href: `/dashboard/leads/${leadId}`, name: row.leadName, kind: "Lead" }
                : null;
            return (
              <li
                key={t.id}
                onClick={() => openTask(t.id)}
                className={`group/row px-4 py-2.5 flex items-center gap-2 transition-colors cursor-pointer select-none hover:bg-secondary/70 ${isDone ? "opacity-70" : ""}`}
              >
                {/* Bulk-select checkbox — revealed on row hover (or when checked). */}
                <input
                  type="checkbox"
                  checked={selected.has(t.id)}
                  onClick={(e) => e.stopPropagation()}
                  onChange={() => toggleSelect(t.id)}
                  className={`size-3.5 rounded border-slate-300 flex-shrink-0 transition-opacity ${
                    selected.has(t.id) ? "opacity-100" : "opacity-0 group-hover/row:opacity-100 focus:opacity-100"
                  }`}
                  aria-label="Select task"
                />

                {/* Complete / reopen — strikes through the title when done.
                    Cancelled shows a slate ✕ rather than the green tick. */}
                <button
                  type="button"
                  onClick={(e) => {
                    if (myOpen.length === 1) return finishStep(t.id, myOpen[0].id, e);
                    if (myOpen.length > 1) return; // the row's own click opens the task
                    handleToggleComplete(t.id, !isDone, e);
                  }}
                  disabled={completingTaskId === t.id || stepDone}
                  className={`shrink-0 rounded-full border size-7 flex items-center justify-center transition ${
                    isCompleted || stepDone
                      ? "bg-emerald-500 border-emerald-500 text-white"
                      : isCancelled
                        ? "bg-muted-foreground border-muted-foreground text-white"
                        : "border-border text-transparent hover:border-success hover:text-success"
                  }`}
                  title={tickLabel}
                  aria-label={tickLabel}
                >
                  {completingTaskId === t.id ? (
                    <Loader2 className="size-3.5 animate-spin text-muted-foreground" />
                  ) : isCancelled ? (
                    <X className="size-3.5" />
                  ) : (
                    <Check className="size-3.5" />
                  )}
                </button>

                {(() => {
                  const cells: Record<string, ReactNode> = {
                    // The task, with what it is waiting on beside its name.
                    title: (
                      <div data-col="title" className="flex-1 min-w-0 flex items-center gap-2">
                        <span className={`min-w-0 flex-1 text-sm truncate ${isDone ? "line-through text-muted-foreground font-normal" : "font-medium text-foreground"}`}>
                          {t.title}
                          {mySteps.length > 0 && (
                            <span className="block truncate text-xs font-normal text-primary">
                              {stepDone ? "Your sub-task is done" : `Your sub-task: ${(myOpen.length ? myOpen : mySteps).map((c) => c.text).join(" · ")}`}
                            </span>
                          )}
                        </span>
                        {isCancelled && !statusBox && (
                          <span className="shrink-0 text-2xs font-semibold uppercase tracking-wide text-muted-foreground bg-secondary border border-border rounded px-1.5 py-0.5">
                            Cancelled
                          </span>
                        )}

                        {/* Need information: who the task is waiting on (lib/tasks/info-request). */}
                        {!isDone && openInfoRequest(t.meta) && (
                          <span
                            className="shrink-0 text-2xs font-medium rounded px-1.5 py-0.5 border text-amber-800 bg-amber-50 border-amber-200"
                            title={`Question: ${openInfoRequest(t.meta)!.question}`}
                          >
                            {openInfoRequest(t.meta)!.askedToId === currentUserId
                              ? "Waiting for your reply"
                              : `Waiting for info${openInfoRequest(t.meta)!.askedToName ? ` · ${openInfoRequest(t.meta)!.askedToName}` : ""}`}
                          </span>
                        )}
                        {!statusBox && (t.status === "in_progress" || (t.status === "blocked" && !openInfoRequest(t.meta))) && (
                          <span className={`shrink-0 text-2xs font-medium rounded px-1.5 py-0.5 border ${
                            t.status === "blocked" ? "text-rose-700 bg-rose-50 border-rose-200" : "text-violet-700 bg-violet-50 border-violet-200"
                          }`}>
                            {t.status === "blocked" ? "Blocked" : "In progress"}
                          </span>
                        )}
                      </div>
                    ),
                    // Client / Lead — opens the record, not the task.
                    client: (
                      <div data-col="client" className={`hidden xl:block ${clientW} shrink-0 min-w-0 text-xs`}>
                        {related ? (
                          <Link
                            href={related.href}
                            onClick={(e) => e.stopPropagation()}
                            className="block truncate text-foreground hover:underline"
                            title={`${related.kind}: ${related.name}`}
                          >
                            {related.name}
                          </Link>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </div>
                    ),
                    // The client's PAN — blank for a lead and for a client with none of their own.
                    pan: showPan ? (
                      <div data-col="pan" className="hidden xl:block w-24 shrink-0 text-xs tabular-nums tracking-wide text-muted-foreground">
                        {row.investorPan ?? "—"}
                      </div>
                    ) : null,
                    // Due — red only when it has passed.
                    due: (
                      <div data-col="due" className="hidden sm:block w-20 shrink-0 text-xs">
                        {t.dueAt ? (
                          <span
                            className={`inline-flex items-center gap-1 ${overdue ? "font-semibold text-destructive" : "text-muted-foreground"}`}
                            title={`${overdue ? "Overdue — was due" : "Due"} ${new Date(t.dueAt).toLocaleDateString("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" })}`}
                          >
                            <CalendarClock className="size-3" />
                            {dueRelative(t.dueAt)}
                          </span>
                        ) : (
                          <span className="text-muted-foreground">No date</span>
                        )}
                      </div>
                    ),
                    // Status — changed here, without opening the task (a firm switch).
                    status: (
                      <div data-col="status" className="hidden sm:block w-40 shrink-0" onClick={(e) => e.stopPropagation()}>
                        {statusBox && (
                          <SelectField
                            value={statusBox.value}
                            onChange={(e) => e.target.value !== statusBox.value && changeStatus(t, e.target.value)}
                            disabled={statusLocked || savingStatus === t.id}
                            size="sm"
                            className="w-full"
                            aria-label={`Status of ${t.title}`}
                          >
                            {statusBox.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                          </SelectField>
                        )}
                      </div>
                    ),
                    // Priority — tinted only when it asks for attention.
                    priority: (
                      <div data-col="priority"
                        className={`hidden sm:block w-14 shrink-0 text-xs ${
                          isDone ? "text-muted-foreground" : t.priority === "urgent" ? "font-semibold text-rose-700" : t.priority === "high" ? "font-medium text-amber-700" : "text-muted-foreground"
                        }`}
                      >
                        {PRIORITY_LABEL[t.priority] ?? t.priority}
                      </div>
                    ),
                    // Assigned to — avatar + name.
                    assignee: (
                      <div data-col="assignee" className="w-32 shrink-0 min-w-0 flex items-center gap-2 text-xs" title={`Assigned to ${assigneeLabel}${row.collaborators?.length ? ` · with ${row.collaborators.join(", ")}` : ""}`}>
                        {row.assignee ? (
                          <Avatar name={row.assignee} size={24} className="shrink-0" />
                        ) : (
                          <span className="size-6 shrink-0 rounded-full border border-dashed border-border" aria-hidden />
                        )}
                        <span className={`truncate ${row.assignee ? "font-medium text-foreground" : "text-muted-foreground"}`}>{assigneeLabel}</span>
                        <CollaboratorCount names={row.collaborators} />
                      </div>
                    ),
                    // Source — taxonomy, so no colour.
                    source: (
                      <div data-col="source"
                        className="hidden xl:block w-20 shrink-0 text-xs text-muted-foreground"
                        title={automated ? "Created automatically by a workflow" : `Created by ${creatorName}`}
                      >
                        {automated ? "Automation" : "Manual"}
                      </div>
                    ),
                  };
                  return columns.map((key) => {
                    if (!key.startsWith(EXTRA_PREFIX)) return <Fragment key={key}>{cells[key]}</Fragment>;
                    const value = extraValues[t.id]?.[key.slice(EXTRA_PREFIX.length)];
                    return (
                      <div key={key} data-col={key} className="hidden md:block w-32 shrink-0 truncate text-xs text-muted-foreground" title={value}>
                        {value ?? "—"}
                      </div>
                    );
                  });
                })()}

                {/* Edit (opens the modal) + delete */}
                <div onClick={(e) => e.stopPropagation()} className="flex items-center gap-0.5 flex-shrink-0">
                  <button
                    type="button"
                    onClick={() => openTask(t.id)}
                    className="btn-icon"
                    aria-label="Edit task"
                    title="Edit"
                  >
                    <Pencil className="size-4" />
                  </button>
                  {/* Delete lives behind the ⋯ menu — not one accidental click away. */}
                  <RowActions
                    deleteUrl={`/api/tasks/${t.id}`}
                    itemLabel="task"
                    itemName={t.title}
                    verb="Delete"
                    // A row shown only for the viewer's own sub-task is not theirs to clone.
                    items={mySteps.length && !canManageAll ? undefined : [{ label: "Clone", onSelect: () => cloneTask(t.id) }]}
                  />
                </div>
              </li>
            );
          })}
        </ul>
        </div>
        </div>
      </div>


      <ConfirmDialog
        open={confirmBulkDelete}
        title="Delete tasks?"
        message={`Move ${selected.size} selected task${selected.size === 1 ? "" : "s"} to Trash? You can restore ${selected.size === 1 ? "it" : "them"} from the Trash bin.`}
        confirmLabel="Delete"
        tone="danger"
        busy={bulkBusy}
        onConfirm={() => runBulk("delete")}
        onCancel={() => setConfirmBulkDelete(false)}
      />
    </div>
  );
}
