"use client";

/** The Weekly Meeting's dates, and the form that sets its targets. */

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Target } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { DateField } from "@/components/ui/DateField";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { Field } from "@/components/ui/Field";
import { notify } from "@/components/ui/Toast";
import { formatDate } from "@/lib/format";

export function WeeklyDates({ line, from, to }: { line: string; from: string; to: string }) {
  const router = useRouter();
  const go = (a: string, b: string) => { if (a && b) router.push(`?line=${line}&from=${a}&to=${b < a ? a : b}`); };
  return (
    <div className="flex items-center gap-2 print:hidden">
      <DateField aria-label="From" value={from} onChange={(e) => go(e.target.value, to)} className="w-36" />
      <span className="text-sm text-muted-foreground">to</span>
      <DateField aria-label="To" value={to} min={from} onChange={(e) => go(from, e.target.value)} className="w-36" />
    </div>
  );
}

type TargetRow = { key: string; label: string; target: number; due: boolean };

/** Targets from this week onwards. Only what was changed is saved. */
export function SetWeekTargets({ weekStart, rows }: { weekStart: string; rows: TargetRow[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const shown = (r: TargetRow) => typed[r.key] ?? (r.due || !r.target ? "" : String(r.target));

  async function save() {
    const targets: Record<string, number | null> = {};
    for (const [k, v] of Object.entries(typed)) {
      const n = v.trim() === "" ? null : Number(v.replace(/,/g, ""));
      if (n !== null && !(Number.isFinite(n) && n >= 0)) return notify.error("Enter amounts of 0 or more.");
      targets[k] = n;
    }
    if (!Object.keys(targets).length) return setOpen(false);
    setBusy(true);
    try {
      const res = await fetch("/api/insurance/week-targets", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ weekStart, targets }) });
      if (!res.ok) return notify.error((await res.json().catch(() => ({}))).error ?? "Could not save");
      notify.success("Targets saved");
      setTyped({});
      setOpen(false);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button size="sm" icon={<Target className="size-3.5" />} onClick={() => setOpen(true)} className="print:hidden">Set targets</Button>
      <Dialog open={open} onOpenChange={(v) => { setOpen(v); if (!v) setTyped({}); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Weekly targets</DialogTitle>
            <DialogDescription>From the week of {formatDate(weekStart)}, until you change them.</DialogDescription>
          </DialogHeader>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {rows.map((r) => (
              <Field key={r.key} label={r.label} hint={r.due && !shown(r) ? `₹${r.target.toLocaleString("en-IN")} due` : undefined}>
                {(id, d) => <input id={id} aria-describedby={d} className="input-base" inputMode="decimal" value={shown(r)} onChange={(e) => setTyped({ ...typed, [r.key]: e.target.value })} />}
              </Field>
            ))}
          </div>
          <DialogFooter>
            <Button onClick={() => setOpen(false)}>Cancel</Button>
            <Button variant="primary" loading={busy} onClick={save}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
