/** The rows of commissions, on the Commission page and on a policy (where the policy columns are left out). */
import Link from "next/link";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { formatDate } from "@/lib/format";
import { differenceOf, FOR_LABEL, isOverdue, KIND_LABEL, percent, rupees, STATUS_LABEL, type Status } from "@/lib/insurance/commission/core";
import type { CommissionRow } from "@/lib/insurance/commission/list";
import { CommissionActions } from "./CommissionActions";

const TONE: Record<Status, BadgeTone> = { pending: "warning", received: "success", paid: "success", cancelled: "neutral" };

export function CommissionTable({ rows, today, canWrite, onPolicy = false }: { rows: CommissionRow[]; today: string; canWrite: boolean; onPolicy?: boolean }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead><tr>
          <th className="px-4 py-2 text-left">Type</th>
          {!onPolicy && <th className="px-3 py-2 text-left">Policy</th>}
          <th className="px-3 py-2 text-left">From / to</th>
          <th className="px-3 py-2 text-right">Rate</th>
          <th className="px-3 py-2 text-right">Amount</th>
          <th className="px-3 py-2 text-right">Difference</th>
          <th className="px-3 py-2 text-left">Due by</th>
          <th className="px-3 py-2 text-left">Status</th>
          <th className="relative px-4 py-2"><span className="sr-only">Actions</span></th>
        </tr></thead>
        <tbody>
          {rows.map((c) => {
            const late = isOverdue(c, today), diff = differenceOf(c);
            return (
              <tr key={c.id} className="align-top">
                <td className="px-4 py-2.5">
                  <div className="font-medium">{KIND_LABEL[c.kind]}</div>
                  {(c.isClawback || c.commissionFor) && <div className="text-xs text-muted-foreground">{c.isClawback ? "Clawback" : FOR_LABEL[c.commissionFor ?? ""] ?? c.commissionFor}</div>}
                </td>
                {!onPolicy && (
                  <td className="px-3 py-2.5">
                    {c.investorId && c.holder ? <Link href={`/dashboard/investors/${c.investorId}`} className="font-medium hover:underline">{c.holder}</Link> : <span className="text-muted-foreground">Policy removed</span>}
                    <div className="text-xs text-muted-foreground">
                      {c.policyId ? <Link href={`/dashboard/insurance/${c.policyId}`} className="text-primary hover:underline">{c.policyNumber ?? "No policy number"}</Link> : c.policyNumber ?? "No policy number"}
                      {c.insurer && c.insurer !== c.party && ` · ${c.insurer}`}
                    </div>
                  </td>
                )}
                <td className="px-3 py-2.5">{c.party ?? "—"}</td>
                <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                  {c.rate ? percent(c.rate) : "—"}
                  {c.rate > 0 && <div className="text-xs text-muted-foreground">on {rupees(c.basePremium)}</div>}
                </td>
                <td className={`whitespace-nowrap px-3 py-2.5 text-right font-medium tabular-nums ${c.status === "cancelled" ? "text-muted-foreground line-through" : ""}`}>{rupees(c.amount)}</td>
                <td className={`whitespace-nowrap px-3 py-2.5 text-right tabular-nums ${diff && diff < 0 ? "text-destructive" : diff ? "" : "text-muted-foreground"}`}>{diff == null ? "—" : diff === 0 ? "None" : rupees(diff)}</td>
                <td className={`whitespace-nowrap px-3 py-2.5 ${late ? "font-medium text-destructive" : ""}`}>{c.dueOn ? formatDate(c.dueOn) : "—"}</td>
                <td className="px-3 py-2.5">
                  <Badge tone={late ? "danger" : TONE[c.status]} raw>{late ? "Overdue" : STATUS_LABEL[c.status]}</Badge>
                  {(c.settledOn || c.reference || c.statementRef) && <div className="mt-1 text-xs text-muted-foreground">{[c.settledOn && formatDate(c.settledOn), c.reference ?? c.statementRef].filter(Boolean).join(" · ")}</div>}
                </td>
                <td className="px-4 py-2"><CommissionActions commission={c} canWrite={canWrite} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
