"use client";

/** Sets people's premium and policy targets for one month. Only what was changed is saved. */

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Copy, Target } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { SelectField } from "@/components/ui/SelectField";
import { notify } from "@/components/ui/Toast";
import type { MonthTarget } from "@/lib/reports/insurance/targets";

type Person = { id: string; name: string };
type Typed = { premium: string; policies: string };
type Props = {
  month: string; monthLabel: string;
  /** Listed at once; the others can be added. */
  people: Person[]; others: Person[];
  set: Record<string, MonthTarget>; last: Record<string, MonthTarget>;
  /** A twelfth of the yearly target, used while the premium is blank. */
  yearly: Record<string, number>;
};

const text = (t?: MonthTarget): Typed => ({ premium: t?.premium == null ? "" : String(t.premium), policies: t?.policies == null ? "" : String(t.policies) });
const amount = (v: string) => (v.trim() === "" ? null : Number(v.replace(/,/g, "")));

export function SetMonthTargets({ month, monthLabel, people, others, set, last, yearly }: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [added, setAdded] = useState<string[]>([]);
  const [typed, setTyped] = useState<Record<string, Typed>>({});
  const [busy, setBusy] = useState(false);
  const rows = [...people, ...others.filter((p) => added.includes(p.id))], left = others.filter((p) => !added.includes(p.id));
  const shown = (id: string) => typed[id] ?? text(set[id]);
  const type = (id: string, part: Partial<Typed>) => setTyped((t) => ({ ...t, [id]: { ...(t[id] ?? text(set[id])), ...part } }));
  const close = () => { setOpen(false); setTyped({}); setAdded([]); };

  /** Fills only what is still blank. */
  function copyLast() {
    const next = { ...typed }, more: string[] = [];
    let filled = 0;
    for (const p of [...people, ...others]) {
      const from = text(last[p.id]), now = shown(p.id);
      const row = { premium: now.premium || from.premium, policies: now.policies || from.policies };
      if (row.premium === now.premium && row.policies === now.policies) continue;
      next[p.id] = row;
      filled += 1;
      if (left.some((o) => o.id === p.id)) more.push(p.id);
    }
    if (!filled) return void notify.info("Nothing to copy from last month.");
    setTyped(next);
    setAdded([...added, ...more]);
  }

  async function save() {
    const targets: Array<{ userId: string } & MonthTarget> = [];
    for (const [userId, t] of Object.entries(typed)) {
      const premium = amount(t.premium), policies = amount(t.policies), was = set[userId];
      if ([premium, policies].some((n) => n !== null && !(Number.isFinite(n) && n >= 0)) || (policies !== null && !Number.isInteger(policies))) return void notify.error("Enter amounts of 0 or more.");
      if (premium !== (was?.premium ?? null) || policies !== (was?.policies ?? null)) targets.push({ userId, premium, policies });
    }
    if (!targets.length) return close();
    setBusy(true);
    try {
      const res = await fetch("/api/insurance/person-targets", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ month, targets }) });
      if (!res.ok) return void notify.error((await res.json().catch(() => ({}))).error ?? "Could not save");
      notify.success("Targets saved");
      close();
      router.refresh();
    } catch {
      notify.error("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button size="sm" icon={<Target className="size-3.5" />} onClick={() => setOpen(true)}>Set targets</Button>
      <Dialog open={open} onOpenChange={(v) => (v ? setOpen(true) : close())}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>Targets for {monthLabel}</DialogTitle>
            <DialogDescription>A blank premium uses a twelfth of the yearly target.</DialogDescription>
          </DialogHeader>
          <div className="mt-4 space-y-2">
            <div className="grid grid-cols-[1fr_6.5rem_4rem] sm:grid-cols-[1fr_8rem_5rem] gap-2 text-xs text-muted-foreground"><span>Team member</span><span>Premium (₹)</span><span>Policies</span></div>
            <div className="max-h-[50vh] space-y-2 overflow-y-auto">
              {rows.map((p) => (
                <div key={p.id} className="grid grid-cols-[1fr_6.5rem_4rem] sm:grid-cols-[1fr_8rem_5rem] items-center gap-2 text-sm">
                  <span>{p.name}</span>
                  <input aria-label={`Premium target of ${p.name}`} className="input-base tabular-nums" inputMode="decimal" value={shown(p.id).premium} placeholder={yearly[p.id] ? yearly[p.id].toLocaleString("en-IN") : ""} onChange={(e) => type(p.id, { premium: e.target.value })} />
                  <input aria-label={`Policies target of ${p.name}`} className="input-base tabular-nums" inputMode="numeric" value={shown(p.id).policies} onChange={(e) => type(p.id, { policies: e.target.value })} />
                </div>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {left.length > 0 && (
                <SelectField aria-label="Add a person" value="" className="min-w-40" onChange={(e) => { if (e.target.value) setAdded([...added, e.target.value]); }}>
                  <option value="">Add a person</option>
                  {left.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </SelectField>
              )}
              <Button size="sm" icon={<Copy className="size-3.5" />} onClick={copyLast}>Copy last month</Button>
            </div>
          </div>
          <DialogFooter>
            <Button onClick={close}>Cancel</Button>
            <Button variant="primary" loading={busy} onClick={save}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
