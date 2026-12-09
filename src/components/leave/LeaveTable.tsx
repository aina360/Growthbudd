"use client";

import { useState } from "react";
import { notify } from "@/components/ui/Toast";
import { useRouter } from "next/navigation";
import { Loader2, Check, X, Ban } from "lucide-react";
import { formatDate } from "@/lib/utils";
import { LEAVE_TYPE_LABELS, LEAVE_DURATION_LABELS } from "@/lib/leave/policy";
import { confirmDialog, promptDialog } from "@/components/ui/ConfirmProvider";
import { leaveCancelCheck } from "@/lib/leave/cancel";

const STATUS_TONE: Record<string, string> = {
  requested: "bg-blue-50 text-blue-700",
  approved: "bg-emerald-50 text-emerald-700",
  rejected: "bg-rose-50 text-rose-700",
  cancelled: "bg-secondary text-foreground",
};

export type LeaveRow = {
  id: string;
  employee_user_id: string;
  employee_name: string | null;
  leave_type: string;
  duration: string;
  from_date: string;
  to_date: string;
  no_of_days: string;
  status: string;
  approver_name: string | null;
  reason: string | null;
  created_at: string;
};

/** "0.5 day", "1 day", "1.5 days", "3 days". */
function daysLabel(v: string | number | null | undefined): string {
  const n = Number(v);
  if (!Number.isFinite(n)) return "—";
  const shown = Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10);
  return `${shown} ${n <= 1 ? "day" : "days"}`;
}

export function LeaveTable({
  rows,
  canApprove,
  currentUserId,
  today,
  emptyTitle = "No leave applications match.",
  emptyHint = "File one with “New request”.",
}: {
  rows: LeaveRow[];
  canApprove: boolean;
  currentUserId: string;
  /** Today in India (YYYY-MM-DD) — decides whether an approved leave can still be cancelled. */
  today: string;
  /** What an empty list says — differs per tab. */
  emptyTitle?: string;
  emptyHint?: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);

  async function act(id: string, action: "approve" | "reject" | "cancel", approved = false) {
    let decisionNotes: string | undefined;
    if (action === "reject") {
      const reason = await promptDialog({
        title: "Reject this leave request?",
        label: "Reason",
        placeholder: "Shared with the applicant",
        confirmLabel: "Reject request",
        multiline: true,
        optional: true,
        maxLength: 500,
      });
      if (reason === null) return;
      decisionNotes = reason || undefined;
    }
    if (
      action === "cancel" &&
      !(await confirmDialog(approved
        ? {
            title: "Cancel this approved leave?",
            message: "The dates are released and the days go back to the leave balance.",
            confirmLabel: "Cancel leave",
            cancelLabel: "Keep leave",
            tone: "danger",
          }
        : {
            title: "Cancel this leave request?",
            message: "The dates are released.",
            confirmLabel: "Cancel request",
            cancelLabel: "Keep request",
            tone: "danger",
          }))
    )
      return;
    setBusy(id);
    try {
      const res = await fetch(`/api/leave-applications/${id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, decisionNotes }),
      });
      if (!res.ok) { const j = await res.json().catch(() => ({})); notify.error(j.error ?? "Action failed"); return; }
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  if (rows.length === 0) {
    return (
      <div className="card-surface p-12 text-center text-sm text-muted-foreground">
        <div className="font-medium">{emptyTitle}</div>
        {emptyHint && <p className="mt-2 text-xs">{emptyHint}</p>}
      </div>
    );
  }

  return (
    <div className="card-surface overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-xs text-muted-foreground border-b">
          <tr>
            <th className="text-left px-4 py-2 font-medium">Employee</th>
            <th className="text-left py-2 font-medium">Type</th>
            <th className="text-left py-2 font-medium">From → To</th>
            <th className="text-right py-2 pr-4 font-medium">Days</th>
            <th className="text-left py-2 pl-4 font-medium">Reason</th>
            <th className="text-left py-2 font-medium">Status</th>
            <th className="text-left py-2 font-medium">Approver</th>
            <th className="text-right py-2 font-medium pr-4">Actions</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const isOwnRow = r.employee_user_id === currentUserId;
            const pending = r.status === "requested";
            const approved = r.status === "approved";
            const cancel = leaveCancelCheck(
              { status: r.status, employeeUserId: r.employee_user_id, fromDate: r.from_date },
              { userId: currentUserId, isManager: canApprove },
              today,
            );
            return (
              <tr key={r.id} className="border-b last:border-0 hover:bg-secondary/40">
                <td className="px-4 py-3 font-medium whitespace-nowrap">{r.employee_name ?? "—"}</td>
                <td className="py-3 text-xs">{LEAVE_TYPE_LABELS[r.leave_type] ?? r.leave_type}</td>
                <td className="py-3 text-xs whitespace-nowrap tabular-nums">
                  {formatDate(r.from_date)}
                  {r.to_date !== r.from_date ? ` → ${formatDate(r.to_date)}` : ""}
                  {r.duration === "half_day" && <span className="text-2xs text-muted-foreground ml-1">({LEAVE_DURATION_LABELS.half_day})</span>}
                </td>
                <td className="py-3 pr-4 text-right tabular-nums whitespace-nowrap">{daysLabel(r.no_of_days)}</td>
                <td className="py-3 pl-4 text-xs text-muted-foreground max-w-[220px] truncate" title={r.reason ?? undefined}>{r.reason ?? "—"}</td>
                <td className="py-3"><span className={`chip capitalize ${STATUS_TONE[r.status] ?? ""}`}>{r.status}</span></td>
                <td className="py-3 text-xs whitespace-nowrap">{r.approver_name ?? "—"}</td>
                <td className="py-3 pr-4 text-right whitespace-nowrap">
                  {busy === r.id ? (
                    <Loader2 className="size-4 animate-spin inline" />
                  ) : (
                    <div className="inline-flex items-center gap-1">
                      {pending && canApprove && (
                        <>
                          <button onClick={() => act(r.id, "approve")} className="btn-ghost text-xs text-emerald-700 inline-flex items-center gap-1"><Check className="size-3.5" /> Approve</button>
                          <button onClick={() => act(r.id, "reject")} className="btn-ghost text-xs text-rose-600 inline-flex items-center gap-1"><X className="size-3.5" /> Reject</button>
                        </>
                      )}
                      {cancel.ok && (
                        <button onClick={() => act(r.id, "cancel", approved)} className="btn-ghost text-xs text-muted-foreground inline-flex items-center gap-1"><Ban className="size-3.5" /> {approved ? "Cancel leave" : "Cancel"}</button>
                      )}
                      {!pending && !cancel.ok && (
                        // Why one's own approved leave offers nothing.
                        <span className="text-xs text-muted-foreground" title={approved && isOwnRow ? cancel.reason : undefined}>—</span>
                      )}
                    </div>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
