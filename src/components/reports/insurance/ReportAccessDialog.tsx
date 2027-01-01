"use client";

/** Keeps an insurance report, or downloading them, to named people. Only what was changed is saved. */

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Lock } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { MultiSelectField } from "@/components/ui/MultiSelectField";
import { SelectField } from "@/components/ui/SelectField";
import { notify } from "@/components/ui/Toast";

type Kept = string[] | null;

export function ReportAccessDialog({ reports, people, access }: { reports: Array<{ key: string; title: string }>; people: Array<{ value: string; label: string }>; access: Record<string, string[]> }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [changed, setChanged] = useState<Record<string, Kept>>({});
  const [busy, setBusy] = useState(false);
  const kept = (key: string): Kept => (key in changed ? changed[key] : access[key] ?? null);
  const change = (key: string, v: Kept) => setChanged((c) => ({ ...c, [key]: v }));
  const close = () => { setOpen(false); setChanged({}); };

  async function save() {
    if (!Object.keys(changed).length) return close();
    setBusy(true);
    try {
      const res = await fetch("/api/insurance/report-access", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ access: changed }) });
      if (!res.ok) return void notify.error((await res.json().catch(() => ({}))).error ?? "Could not save");
      notify.success("Access saved");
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
      <Button size="sm" icon={<Lock className="size-3.5" />} onClick={() => setOpen(true)}>Access</Button>
      <Dialog open={open} onOpenChange={(v) => (v ? setOpen(true) : close())}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Who opens which report</DialogTitle>
            <DialogDescription>The owner always opens every report.</DialogDescription>
          </DialogHeader>
          <div className="mt-4 max-h-[60vh] divide-y overflow-y-auto">
            {reports.map((r) => {
              const list = kept(r.key);
              return (
                <div key={r.key} className="grid items-center gap-2 py-2 text-sm sm:grid-cols-[1fr_11rem_1.4fr]">
                  <span className="font-medium">{r.title}</span>
                  <SelectField aria-label={`Who opens ${r.title}`} value={list ? "named" : "all"} onChange={(e) => change(r.key, e.target.value === "all" ? null : list ?? [])}>
                    <option value="all">Everyone</option>
                    <option value="named">Only these people</option>
                  </SelectField>
                  {list && <MultiSelectField values={list} onChange={(v) => change(r.key, v)} options={people} placeholder="Owner only" />}
                </div>
              );
            })}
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
