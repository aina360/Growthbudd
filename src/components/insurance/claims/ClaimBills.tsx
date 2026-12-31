"use client";

/** The bill sheet: every bill in the file, its total, and the sheet to print. */

import { useEffect, useState } from "react";
import { Plus, Printer, Trash2 } from "lucide-react";
import { OpenDocButton } from "@/components/common/SecureLinkButtons";
import { Button } from "@/components/ui/Button";
import { buttonClass } from "@/components/ui/button-class";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { DateField } from "@/components/ui/DateField";
import { SelectField } from "@/components/ui/SelectField";
import { type Bill, BILL_TYPES, billFlag, billTotal, type Route } from "@/lib/insurance/claim-process/core";
import { amountOf, type CardProps } from "./shared";

type Row = Omit<Bill, "amount"> & { amount: string };
const BLANK: Row = { date: "", no: "", from: "", type: "Hospital", amount: "" };
const rowsOf = (bills: Bill[]): Row[] => bills.map((b) => ({ ...b, amount: b.amount ? String(b.amount) : "" }));

export function ClaimBills({ claimId, view, act, busy, route }: CardProps & { route: Route }) {
  const saved = view.process.bills, stamp = JSON.stringify(saved);
  const [rows, setRows] = useState<Row[]>(rowsOf(saved)), [dirty, setDirty] = useState(false), [useTotal, setUseTotal] = useState(!view.claim.claimedAmount);
  // Someone else's saved sheet comes in, unless this one is being typed.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (!dirty) setRows(rowsOf(saved)); }, [stamp]);
  const change = (next: Row[]) => { setRows(next); setDirty(true); };
  const set = (i: number, v: Partial<Row>) => change(rows.map((r, j) => (j === i ? { ...r, ...v } : r)));
  const bills = rows.map((r) => ({ ...r, amount: amountOf(r.amount) ?? 0 })), total = billTotal(bills), discharge = String(view.claim.details.dischargeDate ?? "");
  const off = !view.canWrite;

  async function save() {
    if (await act({ do: "bills", bills, useTotal }, "Bill sheet saved")) setDirty(false);
  }
  if (off && !rows.length) return null;
  return (
    <Card>
      <CardHeader title="Bill sheet" action={saved.length > 0 && !dirty ? <OpenDocButton url={`/api/insurance-claims/${claimId}/process/bill-sheet`} className={buttonClass("secondary", "sm")}><Printer className="size-3.5" aria-hidden />Bill sheet PDF</OpenDocButton> : undefined} />
      <CardBody>
        {rows.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[46rem] text-sm">
              <thead><tr><th className="w-40 py-2 text-left">Date</th><th className="w-28 text-left">Bill no.</th><th className="text-left">From</th><th className="w-36 text-left">Type</th><th className="w-32 text-right">Amount (₹)</th><th className="relative w-10"><span className="sr-only">Remove</span></th></tr></thead>
              <tbody>
                {rows.map((r, i) => {
                  const flag = billFlag(route, r.date, view.claim.admissionDate, discharge, view.times);
                  return (
                    <tr key={i} className="align-top">
                      <td className="py-1 pr-2"><DateField aria-label={`Bill ${i + 1} date`} disabled={off} value={r.date} onChange={(e) => set(i, { date: e.target.value })} />{flag && <span className="mt-0.5 block text-xs text-destructive">{flag}</span>}</td>
                      <td className="py-1 pr-2"><input aria-label={`Bill ${i + 1} number`} disabled={off} className="input-base" value={r.no} onChange={(e) => set(i, { no: e.target.value })} /></td>
                      <td className="py-1 pr-2"><input aria-label={`Bill ${i + 1} from`} disabled={off} className="input-base" value={r.from} onChange={(e) => set(i, { from: e.target.value })} /></td>
                      <td className="py-1 pr-2"><SelectField aria-label={`Bill ${i + 1} type`} disabled={off} className="w-full" value={r.type} onChange={(e) => set(i, { type: e.target.value })}>{BILL_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}</SelectField></td>
                      <td className="py-1 pr-2"><input aria-label={`Bill ${i + 1} amount`} disabled={off} inputMode="decimal" className="input-base text-right tabular-nums" value={r.amount} onChange={(e) => set(i, { amount: e.target.value })} /></td>
                      <td className="py-1">{!off && <Button size="sm" variant="ghost" aria-label={`Remove bill ${i + 1}`} icon={<Trash2 className="size-3.5" />} onClick={() => change(rows.filter((_, j) => j !== i))} />}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot><tr><td colSpan={4} className="py-2 pr-2 text-right font-medium">Total</td><td className="pr-2 text-right font-semibold tabular-nums">₹{total.toLocaleString("en-IN", { minimumFractionDigits: total % 1 ? 2 : 0, maximumFractionDigits: 2 })}</td><td /></tr></tfoot>
            </table>
          </div>
        )}
        {!off && (
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <Button size="sm" icon={<Plus className="size-3.5" />} onClick={() => change([...rows, { ...BLANK, type: rows.at(-1)?.type ?? "Hospital" }])}>Add bill</Button>
            {dirty && <>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={useTotal} onChange={(e) => setUseTotal(e.target.checked)} />Use the total as the claimed amount</label>
              <Button size="sm" variant="primary" loading={busy.startsWith("bills")} onClick={save}>Save bills</Button>
            </>}
          </div>
        )}
      </CardBody>
    </Card>
  );
}
