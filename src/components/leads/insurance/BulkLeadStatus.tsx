"use client";

/** "Status" on the Leads list's bulk bar: one insurance status for every ticked insurance lead. */
import { useState } from "react";
import { ListChecks } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { Field } from "@/components/ui/Field";
import { notify } from "@/components/ui/Toast";
import { LOST_REASONS, PICKABLE_STATUSES, statusProblem, type LeadStatusKey } from "@/lib/insurance/leads/core";

const OTHER = "Other";
const BATCH = 100;
const count = (n: number) => `${n.toLocaleString("en-IN")} lead${n === 1 ? "" : "s"}`;

export function BulkLeadStatus({ ids, onDone }: { ids: string[]; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<LeadStatusKey | "">("");
  const [reason, setReason] = useState("");
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const why = status !== "lost" ? null : reason === OTHER ? typed.trim() : reason;

  async function save() {
    if (!status || busy) return;
    setBusy(true);
    let changed = 0;
    try {
      for (let i = 0; i < ids.length; i += BATCH) {
        const res = await fetch("/api/leads/bulk", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ids: ids.slice(i, i + BATCH), action: "insurance_status", value: status, reason: why }),
        });
        const j = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(j.error ?? "The status could not be saved.");
        changed += Number(j.updated ?? 0);
      }
      const label = PICKABLE_STATUSES.find((s) => s.key === status)!.label;
      const left = ids.length - changed;
      if (changed) notify.success(`${count(changed)} moved to ${label}.${left ? ` ${count(left)} left as they were.` : ""}`);
      else notify.info("Nothing changed. They have this status already, or cannot take it.");
      setOpen(false);
      setStatus(""); setReason(""); setTyped("");
      onDone();
    } catch (e) {
      notify.error(`${e instanceof Error ? e.message : "The status could not be saved."}${changed ? ` ${count(changed)} had been changed before that.` : ""}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1 rounded-lg bg-secondary/80 px-2.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-secondary"
      >
        <ListChecks className="size-3.5" /> Status
      </button>
      <Dialog open={open} onOpenChange={(o) => !busy && setOpen(o)}>
        <DialogContent className="max-w-sm" aria-describedby={undefined}>
          <DialogHeader><DialogTitle>Status for {count(ids.length)}</DialogTitle></DialogHeader>
          <div className="mt-4 space-y-3">
            <Field label="Status" required>
              {(id) => (
                <select id={id} className="input-base" value={status} onChange={(e) => setStatus(e.target.value as LeadStatusKey | "")}>
                  <option value="">Choose a status</option>
                  {PICKABLE_STATUSES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                </select>
              )}
            </Field>
            {status === "lost" && (
              <Field label="Why were they lost?" required>
                {(id) => (
                  <select id={id} className="input-base" value={reason} onChange={(e) => setReason(e.target.value)}>
                    <option value="">Choose a reason</option>
                    {[...LOST_REASONS, OTHER].map((r) => <option key={r} value={r}>{r}</option>)}
                  </select>
                )}
              </Field>
            )}
            {status === "lost" && reason === OTHER && (
              <Field label="Reason" required>
                {(id) => <input id={id} className="input-base" maxLength={300} value={typed} onChange={(e) => setTyped(e.target.value)} />}
              </Field>
            )}
          </div>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setOpen(false)} disabled={busy}>Cancel</Button>
            <Button variant="primary" onClick={save} disabled={busy || !status || !!statusProblem(status, why)}>{busy ? "Saving…" : "Change status"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
