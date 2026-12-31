"use client";

/** "Not renewed" on a policy (lost, or renewed elsewhere, with the reason) and its undo. */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/Dialog";
import { Field } from "@/components/ui/Field";
import { Select } from "@/components/ui/Select";
import { useToast } from "@/components/ui/Toast";
import { OUTCOME_LABEL, RENEWAL_OUTCOMES, type RenewalOutcome } from "@/lib/insurance/policy-care/core";
import { messageOf, send } from "../commission/api";

export function NotRenewedDialog({ policyId, policy }: { policyId: string; policy: string }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [outcome, setOutcome] = useState<RenewalOutcome>("lost");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) { setError("Say why."); return; }
    setSaving(true);
    setError(null);
    try {
      await send(`/api/insurance/${policyId}/renewal`, "POST", { outcome, reason: reason.trim() });
      toast.success("Marked as not renewed.");
      setOpen(false);
      router.refresh();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (next) { setOutcome("lost"); setReason(""); setError(null); } setOpen(next); }}>
      <DialogTrigger asChild><Button size="sm" variant="ghost">Not renewed</Button></DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Not renewed</DialogTitle></DialogHeader>
        <form onSubmit={save} noValidate className="mt-4 space-y-3">
          <p className="text-sm text-muted-foreground">{policy}</p>
          <Field label="What happened">
            {(id) => <Select id={id} value={outcome} onChange={(v) => setOutcome(v as RenewalOutcome)} options={RENEWAL_OUTCOMES.map((o) => ({ value: o, label: OUTCOME_LABEL[o] }))} />}
          </Field>
          <Field label="Reason" required>
            {(id) => <textarea id={id} rows={3} className="input-base" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />}
          </Field>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button variant="primary" type="submit" loading={saving}>Mark as not renewed</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ReopenRenewal({ policyId }: { policyId: string }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const reopen = async () => {
    setBusy(true);
    try {
      await send(`/api/insurance/${policyId}/renewal`, "DELETE");
      toast.success("Due for renewal again.");
      router.refresh();
    } catch (e) {
      toast.error(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  return <Button size="sm" loading={busy} onClick={reopen}>Reopen renewal</Button>;
}
