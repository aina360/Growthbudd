"use client";

/**
 * The rows of the SIP / STP / SWP reconciliation, with what the team records
 * against each: an action (saved on change), a remark (saved when the box is
 * left) and a follow-up task for the client's RM. Figures and reasons come from
 * the server (lib/reports/systematic-recon.ts); nothing here recomputes them.
 */
import Link from "next/link";
import { useState } from "react";
import { ListPlus, ExternalLink } from "lucide-react";
import { InlineEmpty } from "@/components/common/EmptyState";
import { notify } from "@/components/ui/Toast";
import { formatMoney } from "@/lib/format";
import { RECON_ACTIONS } from "@/lib/reports/systematic-recon-core";

export type ReconTableRow = {
  key: string;
  investorId: string;
  clientName: string;
  rmName: string | null;
  scheme: string;
  source: string | null;
  folio: string | null;
  prev: number;
  cur: number;
  diff: number;
  balance: number | null;
  reason: string;
  reasonLabel: string;
  detail: string;
  extraPurchase: number;
  action: string | null;
  remark: string | null;
  taskId: string | null;
  updatedBy: string | null;
};

const TONE: Record<string, string> = {
  bounced: "bg-destructive/10 text-destructive",
  missing: "bg-destructive/10 text-destructive",
  stopped: "bg-warning/10 text-warning-foreground",
  completed: "bg-secondary text-secondary-foreground",
  no_record: "bg-warning/10 text-warning-foreground",
  no_file: "bg-warning/10 text-warning-foreground",
  new: "bg-success/10 text-success",
  resumed: "bg-success/10 text-success",
};

export function ReconTable({ month, kind, prevLabel, curLabel, rows }: {
  month: string; kind: "SIP" | "STP" | "SWP"; prevLabel: string; curLabel: string; rows: ReconTableRow[];
}) {
  const [state, setState] = useState<Record<string, { action: string | null; remark: string | null; taskId: string | null }>>(
    () => Object.fromEntries(rows.map((r) => [r.key, { action: r.action, remark: r.remark, taskId: r.taskId }])),
  );
  const [busy, setBusy] = useState<string | null>(null);
  const withBalance = kind !== "SIP";

  async function save(r: ReconTableRow, next: { action: string | null; remark: string | null }) {
    setState((s) => ({ ...s, [r.key]: { ...s[r.key], ...next } }));
    const res = await fetch("/api/reports/systematic-recon/notes", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ month, rowKey: r.key, investorId: r.investorId, action: next.action, remark: next.remark }),
    });
    if (!res.ok) notify.error("Could not save — try again");
  }

  async function makeTask(r: ReconTableRow) {
    setBusy(r.key);
    try {
      const res = await fetch("/api/reports/systematic-recon/task", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ month, rowKey: r.key, investorId: r.investorId, kind, scheme: r.scheme, folio: r.folio, detail: r.detail }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.taskId) { notify.error("Could not make the task"); return; }
      setState((s) => ({ ...s, [r.key]: { ...s[r.key], taskId: j.taskId } }));
      notify.success(j.created ? `Task made for ${r.rmName ?? "you"}` : "This row already has a task");
    } finally {
      setBusy(null);
    }
  }

  if (!rows.length) {
    return <div className="card-surface p-4"><InlineEmpty message="Nothing to show for this filter." /></div>;
  }

  return (
    <div className="card-surface overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr>
            <th className="text-left px-3 py-2 font-medium">Client</th>
            <th className="text-left px-3 py-2 font-medium">Scheme</th>
            <th className="text-left px-3 py-2 font-medium">Folio</th>
            <th className="text-right px-3 py-2 font-medium">{prevLabel}</th>
            <th className="text-right px-3 py-2 font-medium">{curLabel}</th>
            <th className="text-right px-3 py-2 font-medium">Difference</th>
            {withBalance && <th className="text-right px-3 py-2 font-medium">{kind === "STP" ? "Source balance" : "Balance"}</th>}
            <th className="text-left px-3 py-2 font-medium">Reason</th>
            <th className="text-left px-3 py-2 font-medium">Action</th>
            <th className="text-left px-3 py-2 font-medium">Remark</th>
            <th className="text-left px-3 py-2 font-medium">Task</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const st = state[r.key] ?? { action: null, remark: null, taskId: null };
            const low = withBalance && r.balance != null && r.cur > 0 && r.balance < r.cur;
            return (
              <tr key={r.key} className="align-top">
                <td className="px-3 py-2">
                  <Link href={`/dashboard/investors/${r.investorId}`} className="hover:underline font-medium">{r.clientName}</Link>
                  {r.rmName && <div className="text-xs text-muted-foreground">{r.rmName}</div>}
                </td>
                <td className="px-3 py-2 text-xs">
                  {r.source ? <><span className="text-muted-foreground">{r.source} → </span>{r.scheme}</> : r.scheme}
                </td>
                <td className="px-3 py-2 text-xs whitespace-nowrap">{r.folio ?? "—"}</td>
                <td className="px-3 py-2 text-right tabular-nums">{r.prev ? formatMoney(r.prev) : "—"}</td>
                <td className="px-3 py-2 text-right tabular-nums">{r.cur ? formatMoney(r.cur) : "—"}</td>
                <td className={`px-3 py-2 text-right tabular-nums ${r.diff < 0 ? "text-destructive" : ""}`}>
                  {r.diff ? `${r.diff > 0 ? "+" : "−"}${formatMoney(Math.abs(r.diff))}` : "—"}
                </td>
                {withBalance && (
                  <td className={`px-3 py-2 text-right tabular-nums ${low ? "text-destructive font-medium" : ""}`} title={low ? "Less than one instalment left" : undefined}>
                    {r.balance != null ? formatMoney(r.balance) : "—"}
                  </td>
                )}
                <td className="px-3 py-2 text-xs" style={{ minWidth: "14rem" }}>
                  <span className={`chip ${TONE[r.reason] ?? "bg-secondary text-secondary-foreground"}`}>{r.reasonLabel}</span>
                  {r.detail !== "OK" && <div className="mt-1 text-muted-foreground">{r.detail}</div>}
                  {r.extraPurchase > 0 && <div className="mt-1 text-muted-foreground">+ {formatMoney(r.extraPurchase)} additional purchase</div>}
                </td>
                <td className="px-3 py-2">
                  <select
                    aria-label={`Action for ${r.clientName}`}
                    className="input-base w-auto text-xs"
                    value={st.action ?? ""}
                    onChange={(e) => save(r, { action: e.target.value || null, remark: st.remark })}
                  >
                    <option value="">—</option>
                    {RECON_ACTIONS.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
                  </select>
                </td>
                <td className="px-3 py-2">
                  <input
                    aria-label={`Remark for ${r.clientName}`}
                    className="input-base text-xs w-48"
                    defaultValue={st.remark ?? ""}
                    maxLength={1000}
                    onBlur={(e) => {
                      const v = e.target.value.trim() || null;
                      if (v !== (st.remark ?? null)) save(r, { action: st.action, remark: v });
                    }}
                  />
                </td>
                <td className="px-3 py-2">
                  {st.taskId ? (
                    <Link href={`/dashboard/tasks/${st.taskId}`} className="btn-icon" aria-label="Open the task" title="Open the task">
                      <ExternalLink className="size-4" />
                    </Link>
                  ) : (
                    <button
                      type="button"
                      className="btn-icon"
                      aria-label={`Make a follow-up task for ${r.clientName}`}
                      title={`Task for ${r.rmName ?? "you"}`}
                      disabled={busy === r.key}
                      onClick={() => makeTask(r)}
                    >
                      <ListPlus className="size-4" />
                    </button>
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
