"use client";

/** Edit one DMAT account — the Equity desk's list. */

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { DateField } from "@/components/ui/DateField";
import { SelectField } from "@/components/ui/SelectField";
import { useToast } from "@/components/ui/Toast";
import { FamilyHeadPicker, type HeadCandidate } from "@/components/families/FamilyHeadPicker";
import { CLIENT_RM, dmatDraft, dmatPatch, dmatProblem, type DmatDraft, type DmatRow } from "@/lib/equity/dmat-edit";

export function EditDmatDialog({ account, onClose, onSaved }: { account: DmatRow & { id: string; rmName?: string | null }; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [d, setD] = useState<DmatDraft>(() => dmatDraft(account));
  const [picked, setPicked] = useState<HeadCandidate | null>(null);
  const [team, setTeam] = useState<Array<{ id: string; name: string }>>([]);
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<DmatDraft>) => setD((x) => ({ ...x, ...p }));

  useEffect(() => {
    fetch("/api/employees")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setTeam(j?.rows ?? []))
      .catch(() => {});
  }, []);

  const problem = dmatProblem(d);
  const patch = dmatPatch(account, d);
  const linked = !!d.investorId && d.investorId === account.investorId;
  // An RM who has left is not in the list, but is still this account's RM.
  const rmOptions = account.rmId && !team.some((t) => t.id === account.rmId) ? [{ id: account.rmId, name: account.rmName ?? "Current RM" }, ...team] : team;

  async function save() {
    if (problem || busy) return;
    if (!Object.keys(patch).length) return onClose();
    setBusy(true);
    try {
      const res = await fetch(`/api/equity/dmat/${account.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(patch) });
      if (!res.ok) throw new Error((await res.json().catch(() => ({})))?.error ?? "");
      toast.success("DMAT account updated.", "Saved");
      onSaved();
    } catch (e: any) {
      toast.error(e?.message || "Could not save the account.", "Failed");
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>Edit DMAT account</DialogTitle>
        </DialogHeader>
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1 sm:col-span-2">
            <span className="block text-sm font-medium">Client</span>
            {linked ? (
              <div className="input-base flex items-center justify-between gap-2">
                <span className="truncate">{account.clientName}</span>
                <button type="button" className="btn-icon size-6 shrink-0" aria-label="Change client" onClick={() => set({ investorId: null })}>
                  <X className="size-4" />
                </button>
              </div>
            ) : (
              <FamilyHeadPicker
                label="Client"
                value={picked}
                onPick={(c) => {
                  setPicked(c);
                  set({ investorId: c?.id ?? null, rmId: c ? CLIENT_RM : (account.rmId ?? "") });
                }}
              />
            )}
          </div>
          {!d.investorId && (
            <div className="sm:col-span-2">
              <Field label="Account holder's name (not yet a client)">
                {(id) => <input id={id} value={d.clientName} maxLength={160} onChange={(e) => set({ clientName: e.target.value })} className="input-base w-full" />}
              </Field>
            </div>
          )}
          <Field label="Broker / DP">
            {(id) => <input id={id} value={d.broker} maxLength={80} onChange={(e) => set({ broker: e.target.value })} className="input-base w-full" />}
          </Field>
          <Field label="DP ID / Client ID">
            {(id) => <input id={id} value={d.dmatNumber} maxLength={60} onChange={(e) => set({ dmatNumber: e.target.value })} className="input-base w-full" />}
          </Field>
          <Field label="RM">
            {(id) => (
              <SelectField id={id} value={d.rmId} onChange={(e) => set({ rmId: e.target.value })} className="w-full">
                {picked && <option value={CLIENT_RM}>The client&apos;s RM</option>}
                <option value="">No RM</option>
                {rmOptions.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </SelectField>
            )}
          </Field>
          <Field label="Status">
            {(id) => (
              <SelectField id={id} value={d.status} onChange={(e) => set({ status: e.target.value })} className="w-full">
                <option value="active">Active</option>
                <option value="dormant">Dormant</option>
                <option value="closed">Closed</option>
              </SelectField>
            )}
          </Field>
          <Field label="Opened on" required>
            {(id) => <DateField id={id} value={d.openedDate} onChange={(e) => set({ openedDate: e.target.value })} className="input-base w-full" />}
          </Field>
          {d.status === "closed" && (
            <Field label="Closed on" required>
              {(id) => <DateField id={id} value={d.closedDate} min={d.openedDate || undefined} onChange={(e) => set({ closedDate: e.target.value })} className="input-base w-full" />}
            </Field>
          )}
        </div>
        {problem && <p role="alert" className="mt-3 text-sm text-destructive">{problem}</p>}
        <DialogFooter>
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={busy || !!problem}>{busy ? "Saving…" : "Save"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
