"use client";

/**
 * Service-request list table — row selection + bulk actions, with each ticket
 * linking to its workspace (/[id]).
 *
 * Bulk (POST /api/service-requests/bulk): assign · set status · close.
 * Status is a BADGE here. It used to be an inline dropdown that PATCHed on
 * change, so a stray scroll-wheel or mis-click re-routed a client's ticket;
 * status now changes on the ticket itself, where the change is deliberate.
 * Preserves data-table / data-col attributes for the ColumnManager.
 */

import { useCanDelete } from "@/components/common/CanDelete";
import { Fragment, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2, X, UserCog, RefreshCw, Ban, Trash2 } from "lucide-react";
import { RowActions } from "@/components/common/RowActions";
import { RmSelector } from "@/components/common/RmSelector";
import { Avatar } from "@/components/ui/Avatar";
import { formatDate } from "@/lib/utils";
import { formatIstDateTime } from "@/lib/dates/ist-input";
import { useToast } from "@/components/ui/Toast";
import { SERVICE_REQUEST_DEFAULT_COLUMNS } from "@/lib/list-columns/service-request-fields";

const TYPE_LABEL: Record<string, string> = {
  nominee_update: "Nominee Update", bank_update: "Bank Update", mobile_update: "Mobile Update",
  email_update: "Email Update", kyc_update: "KYC Update", minor_to_major: "Minor to Major",
  capital_gain_report: "Capital Gain Report", statement_request: "Statement Request",
  redemption_request: "Redemption Request", switch_request: "Switch Request",
  transmission_case: "Transmission Case", folio_correction: "Folio Correction", other: "Other",
  complaint: "Complaint", redemption_help: "Redemption Request", switch_help: "Switch Request",
  transaction_query: "Other",
};

const STATUSES = [
  ["open", "Open"], ["in_progress", "In progress"], ["waiting_customer", "Waiting on client"],
  ["resolved", "Resolved"], ["closed", "Closed"], ["escalated", "Escalated"],
] as const;
const STATUS_LABEL: Record<string, string> = Object.fromEntries(STATUSES);

/**
 * The SLA as a countdown: "Due in 2 days", "Due today", "Overdue by 22 days".
 * Red once it has passed, amber inside the last day, quiet otherwise. A closed
 * ticket has no deadline left to count.
 */
function slaCountdown(sr: any): { text: string; tone: string; title?: string } {
  if (sr.status === "resolved" || sr.status === "closed") {
    return { text: sr.resolved_at ? `Done ${formatDate(sr.resolved_at)}` : "Done", tone: "text-muted-foreground" };
  }
  if (!sr.sla_resolution_at) return { text: "No SLA", tone: "text-muted-foreground" };
  const due = new Date(sr.sla_resolution_at);
  const ms = due.getTime() - Date.now();
  const title = `Resolve by ${due.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}`;
  const hours = Math.abs(ms) / 3_600_000;
  const days = Math.floor(hours / 24);
  if (ms < 0) {
    return {
      text: days >= 1 ? `Overdue by ${days} day${days === 1 ? "" : "s"}` : `Overdue by ${Math.max(1, Math.floor(hours))}h`,
      tone: "font-semibold text-rose-600",
      title,
    };
  }
  if (hours < 24) return { text: hours < 1 ? "Due within the hour" : `Due in ${Math.floor(hours)}h`, tone: "font-medium text-amber-700", title };
  return { text: `Due in ${days} day${days === 1 ? "" : "s"}`, tone: "text-muted-foreground", title };
}

const STATUS_TONE: Record<string, string> = {
  open: "bg-blue-50 text-blue-700 border-blue-200",
  in_progress: "bg-amber-50 text-amber-700 border-amber-200",
  waiting_customer: "bg-secondary text-foreground border-border",
  resolved: "bg-emerald-50 text-emerald-700 border-emerald-200",
  closed: "bg-secondary text-foreground border-border",
  escalated: "bg-rose-50 text-rose-700 border-rose-200",
};

const PRIORITY_TONE: Record<string, string> = {
  urgent: "text-rose-600", high: "text-amber-600", normal: "text-foreground", low: "text-muted-foreground",
};

/** `canDelete`: the viewer holds service_request.delete (lib/service-requests/delete.ts).
 *  A complaint is never offered for deletion — it can only be closed.
 *  `colOrder`: column keys in the order to draw them (built-in keys and `x:<field>`), decided
 *  on the server from the person's cookie; `extraCols`: the fields they added, for headings
 *  (values are on each row's `extra`). */
export function ServiceRequestsTable({
  rows,
  canDelete: mayDelete = false,
  colOrder,
  extraCols = [],
}: {
  rows: any[];
  canDelete?: boolean;
  colOrder?: string[];
  extraCols?: { key: string; label: string }[];
}) {
  const router = useRouter();
  const canDelete = useCanDelete() && mayDelete;
  const toast = useToast();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState<null | "assign" | "status" | "close" | "delete">(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [assignRm, setAssignRm] = useState<string | null>(null);
  const [statusVal, setStatusVal] = useState("in_progress");
  const allSelected = rows.length > 0 && selected.size === rows.length;
  function toggle(id: string) {
    setSelected((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  }
  function toggleAll() { setSelected(allSelected ? new Set() : new Set(rows.map((r) => r.id))); }

  async function runBulk() {
    if (!bulk) return;
    let value: string | null = null;
    if (bulk === "assign") value = assignRm;
    if (bulk === "status") value = statusVal;
    setBusy(true); setErr(null);
    try {
      const res = await fetch("/api/service-requests/bulk", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ ids: [...selected], action: bulk, value }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { setErr(j.error ?? `Failed (${res.status})`); return; }
      if (bulk === "delete") {
        const kept = Number(j.complaintsSkipped ?? 0);
        toast.success(`Deleted ${j.deleted ?? 0} ticket(s).${kept ? ` ${kept} complaint(s) kept: complaints can only be closed.` : ""}`);
      } else if (Number(j.complaintsSkipped ?? 0) > 0) {
        toast.warning(`${j.complaintsSkipped} complaint(s) left as they were: add resolution notes on the ticket first.`, `Updated ${j.updated ?? 0} ticket(s)`);
      }
      setBulk(null); setSelected(new Set()); router.refresh();
    } finally { setBusy(false); }
  }

  if (rows.length === 0) {
    return (
      <div className="card-surface p-12 text-center text-sm text-muted-foreground">
        <div className="font-medium">No service requests match these filters.</div>
        <p className="mt-2 text-xs max-w-md mx-auto">
          Click <strong>New request</strong> to raise one. Tickets auto-track TAT and escalate to the owner if the SLA breaches.
        </p>
      </div>
    );
  }

  const order = (colOrder && colOrder.length ? colOrder : SERVICE_REQUEST_DEFAULT_COLUMNS).filter(
    (k) => !k.startsWith("x:") || extraCols.some((c) => `x:${c.key}` === k),
  );
  const extraLabel = (k: string) => extraCols.find((c) => `x:${c.key}` === k)?.label ?? k.slice(2);

  const heads: Record<string, ReactNode> = {
    ticket: <th data-col="ticket" className="text-left px-1 py-2 font-medium">Ticket #</th>,
    client: <th data-col="client" className="text-left py-2 font-medium">Client</th>,
    type: <th data-col="type" className="text-left py-2 font-medium">Request type</th>,
    subject: <th data-col="subject" className="text-left py-2 font-medium">Subject</th>,
    assignee: <th data-col="assignee" className="text-left py-2 font-medium">Assigned to</th>,
    due: <th data-col="due" className="text-left py-2 font-medium" title="Time left before the resolution SLA">Due</th>,
    status: <th data-col="status" className="text-left py-2 font-medium">Status</th>,
    received: <th data-col="received" className="text-left py-2 font-medium" title="When the request reached the firm">Request received</th>,
    raised: <th data-col="raised" className="text-left py-2 font-medium">Raised</th>,
    priority: <th data-col="priority" className="text-left py-2 font-medium">Priority</th>,
    tat: <th data-col="tat" className="text-right py-2 font-medium" title="Days since the ticket was raised">Age (days)</th>,
    attachments: <th data-col="attachments" className="text-right py-2 font-medium pr-4">Att.</th>,
    actions: <th data-col="actions" className="px-4 py-2"></th>,
  };
  for (const k of order) {
    if (k.startsWith("x:")) {
      heads[k] = <th data-col={k} className="text-left py-2 pr-3 font-medium whitespace-nowrap">{extraLabel(k)}</th>;
    }
  }

  function cellFor(k: string, sr: any): ReactNode {
    switch (k) {
      case "ticket":
        return (
          <td data-col="ticket" className="px-1 py-3 font-mono text-xs whitespace-nowrap">
            <Link href={`/dashboard/service-requests/${sr.id}`} className="hover:underline text-brand-cyan-deep">{sr.ticket_no}</Link>
          </td>
        );
      case "client":
        return (
          <td data-col="client" className="py-3 whitespace-nowrap">
            <div className="flex items-center gap-2">
              <Avatar src={sr.investor_id && sr.investor_avatar_url ? `/api/investors/${sr.investor_id}/avatar` : null} name={sr.investor_name ?? sr.requester_name} size={26} />
              {sr.investor_id ? (
                <Link href={`/dashboard/investors/${sr.investor_id}`} className="hover:underline">{sr.investor_name}</Link>
              ) : sr.investor_name || !sr.requester_name ? (
                <span>{sr.investor_name ?? "—"}</span>
              ) : (
                <span title="No client record is linked to this request">
                  {sr.requester_name} <span className="text-xs text-muted-foreground">(not linked)</span>
                </span>
              )}
            </div>
          </td>
        );
      case "type":
        return <td data-col="type" className="py-3 pr-2 text-xs !whitespace-normal">{TYPE_LABEL[sr.type] ?? sr.type}</td>;
      case "subject":
        return (
          <td data-col="subject" className="py-3 pr-3 text-sm !whitespace-normal">
            {/* Wraps to two lines rather than forcing the table wider
                than a laptop screen and pushing Status off the edge. */}
            <Link href={`/dashboard/service-requests/${sr.id}`} className="line-clamp-2 font-medium hover:underline" title={sr.subject ?? undefined}>
              {sr.subject || <span className="font-normal text-muted-foreground">No subject</span>}
            </Link>
          </td>
        );
      case "assignee":
        return <td data-col="assignee" className="py-3 text-xs whitespace-nowrap">{sr.assignee_name ?? <span className="text-muted-foreground">Unassigned</span>}</td>;
      case "due":
        return (
          <td data-col="due" className="py-3 text-xs whitespace-nowrap tabular-nums">
            {(() => {
              const c = slaCountdown(sr);
              return <span className={c.tone} title={c.title}>{c.text}</span>;
            })()}
          </td>
        );
      case "status":
        return (
          <td data-col="status" className="py-3 whitespace-nowrap">
            {/* A badge, not a control: change status on the ticket. */}
            <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${STATUS_TONE[sr.status] ?? ""}`}>
              {STATUS_LABEL[sr.status] ?? sr.status}
            </span>
          </td>
        );
      case "received":
        return <td data-col="received" className="py-3 text-xs text-muted-foreground tabular-nums whitespace-nowrap">{formatIstDateTime(sr.received_at ?? sr.created_at)}</td>;
      case "raised":
        return <td data-col="raised" className="py-3 text-xs text-muted-foreground tabular-nums whitespace-nowrap">{formatDate(sr.created_at)}</td>;
      case "priority":
        return <td data-col="priority" className={`py-3 text-xs capitalize ${PRIORITY_TONE[sr.priority]}`}>{sr.priority}</td>;
      case "tat":
        return (
          <td data-col="tat" className="py-3 text-right tabular-nums">
            {sr.breached ? <span className="text-rose-600 font-semibold" title="Past the promised resolution date">{sr.tat_days}</span> : <span className="text-muted-foreground">{sr.tat_days}</span>}
          </td>
        );
      case "attachments":
        return <td data-col="attachments" className="py-3 text-right tabular-nums text-muted-foreground">{sr.attach_count > 0 ? sr.attach_count : "—"}</td>;
      case "actions":
        return (
          <td data-col="actions" className="px-4 py-3 text-right">
            <div className="inline-flex items-center justify-end gap-1">
              {canDelete && sr.type !== "complaint" && (
                <RowActions inline deleteUrl={`/api/service-requests/${sr.id}?permanent=1`} itemLabel="ticket" itemName={sr.ticket_no} verb="Delete" permanent />
              )}
              <RowActions editHref={`/dashboard/service-requests/${sr.id}`} deleteUrl={`/api/service-requests/${sr.id}`} itemLabel="ticket" itemName={sr.ticket_no} verb="Close" deleteIcon={Ban} />
            </div>
          </td>
        );
      default: {
        if (!k.startsWith("x:")) return null;
        const v = sr.extra?.[k.slice(2)];
        return (
          <td data-col={k} className={`py-3 pr-3 text-xs whitespace-nowrap ${v ? "" : "text-muted-foreground"}`}>
            {v ?? "—"}
          </td>
        );
      }
    }
  }

  return (
    <div className="card-surface">
      {selected.size > 0 && (
        <div className="flex items-center gap-2 flex-wrap border-b bg-brand-cyan-light/40 px-4 py-2 text-sm">
          <span className="font-semibold">{selected.size} selected</span>
          <button onClick={() => setBulk("assign")} className="btn-ghost text-xs inline-flex items-center gap-1"><UserCog className="size-3.5" /> Assign</button>
          <button onClick={() => setBulk("status")} className="btn-ghost text-xs inline-flex items-center gap-1"><RefreshCw className="size-3.5" /> Set status</button>
          <button onClick={() => setBulk("close")} className="btn-ghost text-xs inline-flex items-center gap-1 text-rose-600"><Ban className="size-3.5" /> Close</button>
          {canDelete && (
            <button onClick={() => setBulk("delete")} className="btn-ghost text-xs inline-flex items-center gap-1 text-rose-600"><Trash2 className="size-3.5" /> Delete</button>
          )}
          <button onClick={() => setSelected(new Set())} className="text-xs text-muted-foreground hover:underline ml-auto">Clear</button>
        </div>
      )}
      {bulk && (
        <div className="border-b bg-secondary/40 px-4 py-3 flex items-center gap-3 flex-wrap text-sm">
          {bulk === "assign" && <div className="min-w-[240px]"><RmSelector value={assignRm} onChange={setAssignRm} placeholder="— Choose assignee (or unassign) —" /></div>}
          {bulk === "status" && (
            <select value={statusVal} onChange={(e) => setStatusVal(e.target.value)} className="input-base text-sm">
              {STATUSES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          )}
          {bulk === "close" && <span className="text-rose-600">Close {selected.size} ticket(s).</span>}
          {bulk === "delete" && (
            <span className="text-rose-600">Permanently delete {selected.size} ticket(s)? This cannot be undone. Complaints are kept.</span>
          )}
          <button onClick={runBulk} disabled={busy} className="btn-primary text-xs inline-flex items-center gap-1">
            {busy && <Loader2 className="size-3.5 animate-spin" />} Apply to {selected.size}
          </button>
          <button onClick={() => { setBulk(null); setErr(null); }} className="text-xs text-muted-foreground hover:underline inline-flex items-center gap-0.5"><X className="size-3" /> Cancel</button>
          {err && <span className="text-xs text-rose-600">{err}</span>}
        </div>
      )}

      <div className="table-scroll group/tbl">
        <table className="w-full text-sm" data-table="service-requests">
          <thead className="text-xs text-muted-foreground border-b sticky top-0 z-10 bg-card">
            <tr>
              <th className="px-3 py-2 w-8"><input type="checkbox" checked={allSelected} onChange={toggleAll} className={`size-4 rounded transition-opacity ${selected.size > 0 ? "opacity-100" : "opacity-0 group-hover/tbl:opacity-100 focus:opacity-100"}`} aria-label="Select all" /></th>
              {order.map((k) => (
                <Fragment key={k}>{heads[k] ?? null}</Fragment>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((sr) => {
              const isSel = selected.has(sr.id);
              return (
                <tr key={sr.id} className={`group/row border-b last:border-0 hover:bg-secondary/40 ${isSel ? "bg-brand-cyan-light/30" : ""}`}>
                  <td className="px-3 py-3"><input type="checkbox" checked={isSel} onChange={() => toggle(sr.id)} className={`size-3.5 rounded transition-opacity ${isSel ? "opacity-100" : "opacity-0 group-hover/row:opacity-100 focus:opacity-100"}`} aria-label={`Select ${sr.ticket_no}`} /></td>
                  {order.map((k) => (
                    <Fragment key={k}>{cellFor(k, sr)}</Fragment>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
