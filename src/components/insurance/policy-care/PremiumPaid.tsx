"use client";

/** "Mark renewed" with the day the premium was paid: the next due date follows the one it was for. */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { DateField } from "@/components/ui/DateField";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/Dialog";
import { Field } from "@/components/ui/Field";
import { useToast } from "@/components/ui/Toast";
import { formatDate } from "@/lib/format";
import { messageOf, send } from "../commission/api";

const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

export function PremiumPaid({ policyId, frequency, dueOn }: { policyId: string; frequency: string | null; dueOn: string | null }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [paidOn, setPaidOn] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (frequency === "single") return null;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const { nextPremiumDueDate } = await send<{ nextPremiumDueDate: string | null }>(`/api/insurance/${policyId}/renew`, "POST", { paidOn });
      toast.success(nextPremiumDueDate ? `Next due on ${formatDate(nextPremiumDueDate)}.` : "Premium recorded.");
      setOpen(false);
      router.refresh();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (next) { setPaidOn(today()); setError(null); } setOpen(next); }}>
      <DialogTrigger asChild><Button size="sm">Premium paid</Button></DialogTrigger>
      <DialogContent className="max-w-sm">
        <DialogHeader><DialogTitle>Premium paid</DialogTitle></DialogHeader>
        <form onSubmit={save} noValidate className="mt-4 space-y-3">
          <Field label="Paid on" required hint={dueOn ? `For the premium due on ${formatDate(dueOn)}.` : undefined}>
            {(id, d) => <DateField id={id} aria-describedby={d} value={paidOn} max={today()} onChange={(e) => setPaidOn(e.target.value)} />}
          </Field>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button variant="primary" type="submit" loading={saving} disabled={!paidOn}>Save</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
