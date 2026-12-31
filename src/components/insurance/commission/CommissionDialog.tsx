"use client";

/** Add or edit one commission. The amount follows premium × rate until one is typed. */
import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { Pencil, Plus } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { DateField } from "@/components/ui/DateField";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/Dialog";
import { Field } from "@/components/ui/Field";
import { Select } from "@/components/ui/Select";
import { useToast } from "@/components/ui/Toast";
import {
  amountFrom, CommissionBody, FOR_LABEL, isSettled, KIND_LONG, KINDS, PARTY_LABEL, rupees, STATUS_LABEL, statusesFor,
  type CommissionInput, type Kind, type Status,
} from "@/lib/insurance/commission/core";
import type { CommissionRow, PolicyChoice } from "@/lib/insurance/commission/list";
import { API, messageOf, send } from "./api";
import { PolicyPicker, type PickedPolicy } from "./PolicyPicker";

type Form = {
  kind: Kind; status: Status; party: string; basePremium: string; rate: string; amount: string; dueOn: string; receivedAmount: string;
  gstAmount: string; tdsAmount: string; settledOn: string; reference: string; commissionFor: string; periodLabel: string; remarks: string;
};
const s = (n: number | null | undefined) => (n == null || n === 0 ? "" : String(n));
const n = (v: string): number => Number(v.trim() || 0);

function start(c: CommissionRow | undefined, policy: PolicyChoice | undefined, kind: Kind): Form {
  if (c) {
    return {
      kind: c.kind, status: c.status, party: c.party ?? "", basePremium: s(c.basePremium), rate: s(c.rate),
      amount: c.amount === amountFrom(c.basePremium, c.rate) ? "" : String(c.amount),
      dueOn: c.dueOn ?? "", receivedAmount: c.receivedAmount == null ? "" : String(c.receivedAmount), gstAmount: s(c.gstAmount), tdsAmount: s(c.tdsAmount),
      settledOn: c.settledOn ?? "", reference: c.reference ?? "", commissionFor: c.commissionFor ?? "", periodLabel: c.periodLabel ?? "", remarks: c.remarks ?? "",
    };
  }
  return {
    kind, status: "pending", party: partyOf(kind, policy), basePremium: s(policy?.netPremium), rate: "", amount: "", dueOn: "", receivedAmount: "",
    gstAmount: "", tdsAmount: "", settledOn: "", reference: "", commissionFor: "", periodLabel: "", remarks: "",
  };
}
const partyOf = (kind: Kind, p: PolicyChoice | undefined | null) => (kind === "payin" ? p?.insurer : p?.associate) ?? "";

export function CommissionDialog({ commission, policy, kind = "payin", label = "Add commission", variant = "primary", size }: {
  commission?: CommissionRow;
  /** Opened from a policy: the commission is on it. */
  policy?: PolicyChoice;
  kind?: Kind;
  label?: string;
  variant?: "primary" | "secondary";
  size?: "sm" | "md";
}) {
  const router = useRouter();
  const toast = useToast();
  const names = useId();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState(() => start(commission, policy, kind));
  const [picked, setPicked] = useState<PolicyChoice | null>(policy ?? null);
  const [associates, setAssociates] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof Form) => (v: string) => setF((x) => ({ ...x, [k]: v }));

  const onOpenChange = (next: boolean) => {
    if (next) {
      setF(start(commission, policy, kind));
      setPicked(policy ?? null);
      setError(null);
      send<{ associates: string[] }>(`${API}/options`, "GET").then((j) => setAssociates(j.associates)).catch(() => { /* only a typing aid */ });
    }
    setOpen(next);
  };

  // The other type is paid by, or to, someone else; a settled one is no longer settled that way.
  const setKind = (v: string) => setF((x) => {
    const next = v as Kind, was = partyOf(x.kind, picked);
    return {
      ...x, kind: next, status: isSettled(x.status) ? (next === "payin" ? "received" : "paid") : x.status,
      party: !x.party || x.party === was || x.party === commission?.insurer ? partyOf(next, picked) || (next === "payin" ? commission?.insurer ?? "" : "") : x.party,
    };
  });
  const pick = (p: PolicyChoice) => {
    setPicked(p);
    setF((x) => ({ ...x, party: partyOf(x.kind, p), basePremium: s(p.netPremium) }));
  };

  const auto = amountFrom(n(f.basePremium) || 0, n(f.rate) || 0);
  const settled = isSettled(f.status);
  const done = f.kind === "payin" ? "received" : "paid";
  const shownPolicy: PickedPolicy | null = picked
    ?? (commission ? { id: commission.policyId, policyNumber: commission.policyNumber, holder: commission.holder, insurer: commission.insurer } : null);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const body: CommissionInput = {
      ...(picked && (!commission || picked.id !== commission.policyId) ? { policyId: picked.id } : {}),
      kind: f.kind, status: f.status, party: f.party, basePremium: n(f.basePremium), rate: n(f.rate), amount: f.amount.trim() ? n(f.amount) : null,
      dueOn: f.dueOn || null, gstAmount: n(f.gstAmount), tdsAmount: n(f.tdsAmount),
      ...(settled ? { receivedAmount: f.receivedAmount.trim() ? n(f.receivedAmount) : null, settledOn: f.settledOn || null } : {}),
      reference: f.reference, commissionFor: f.commissionFor || null, periodLabel: f.periodLabel, remarks: f.remarks,
    };
    if (!commission && !body.policyId) { setError("Choose the policy."); return; }
    const parsed = CommissionBody.safeParse(body);
    if (!parsed.success) { setError(parsed.error.issues.map((i) => (i.code === "invalid_type" ? "Enter numbers only in the amounts." : i.message))[0]); return; }
    setSaving(true);
    setError(null);
    try {
      await send(commission ? `${API}/${commission.id}` : API, commission ? "PATCH" : "POST", body);
      toast.success(commission ? "Commission saved." : "Commission added.");
      setOpen(false);
      router.refresh();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setSaving(false);
    }
  };

  const money = (k: "basePremium" | "rate" | "amount" | "receivedAmount" | "gstAmount" | "tdsAmount", text: string, placeholder?: string) => (
    <Field label={text}>
      {(id) => <input id={id} inputMode="decimal" className="input-base tabular-nums" placeholder={placeholder} value={f[k]} onChange={(e) => set(k)(e.target.value)} />}
    </Field>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        {commission
          ? <button type="button" className="btn-icon" aria-label="Edit commission" title="Edit"><Pencil className="size-4" /></button>
          : <Button variant={variant} size={size} icon={<Plus className="size-4" aria-hidden />}>{label}</Button>}
      </DialogTrigger>
      <DialogContent className="max-w-2xl">
        <DialogHeader><DialogTitle>{commission ? "Edit commission" : "Add commission"}</DialogTitle></DialogHeader>
        <form onSubmit={save} noValidate className="mt-4 space-y-3">
          <Field label="Policy" required>
            {(id) => <PolicyPicker key={String(open)} id={id} picked={shownPolicy} onPick={pick} locked={!!policy} />}
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Type">
              {(id) => <Select id={id} value={f.kind} onChange={setKind} options={KINDS.map((k) => ({ value: k, label: KIND_LONG[k] }))} />}
            </Field>
            <Field label={PARTY_LABEL[f.kind]}>
              {(id) => <input id={id} className="input-base" list={f.kind === "payout" ? names : undefined} value={f.party} onChange={(e) => set("party")(e.target.value)} />}
            </Field>
            {money("basePremium", "Premium ₹ (net)")}
            {money("rate", "Rate %")}
            {money("amount", "Amount ₹", String(auto))}
            <Field label="Due by">
              {(id) => <DateField id={id} value={f.dueOn} onChange={(e) => set("dueOn")(e.target.value)} />}
            </Field>
            {money("gstAmount", "GST ₹")}
            {money("tdsAmount", "TDS ₹")}
            <Field label="Status">
              {(id) => <Select id={id} value={f.status} onChange={set("status")} options={statusesFor(f.kind).map((v) => ({ value: v, label: STATUS_LABEL[v] }))} />}
            </Field>
            <Field label="Commission for">
              {(id) => <Select id={id} value={f.commissionFor} onChange={set("commissionFor")} options={[{ value: "", label: "Not set" }, ...Object.entries(FOR_LABEL).map(([value, label]) => ({ value, label }))]} />}
            </Field>
            {settled && money("receivedAmount", `Amount ${done} ₹`, String(f.amount.trim() ? n(f.amount) || 0 : auto))}
            {settled && (
              <Field label={`${STATUS_LABEL[f.status]} on`}>
                {(id) => <DateField id={id} value={f.settledOn} onChange={(e) => set("settledOn")(e.target.value)} placeholder="Today" />}
              </Field>
            )}
            <Field label="Reference (UTR / cheque / statement)">
              {(id) => <input id={id} className="input-base" maxLength={120} value={f.reference} onChange={(e) => set("reference")(e.target.value)} />}
            </Field>
            <Field label="Period">
              {(id) => <input id={id} className="input-base" maxLength={60} value={f.periodLabel} onChange={(e) => set("periodLabel")(e.target.value)} />}
            </Field>
          </div>
          <Field label="Remarks">
            {(id) => <textarea id={id} rows={2} className="input-base" maxLength={2000} value={f.remarks} onChange={(e) => set("remarks")(e.target.value)} />}
          </Field>
          <datalist id={names}>{associates.map((a) => <option key={a} value={a} />)}</datalist>
          {picked?.notWithUs && <p className="text-sm text-warning-foreground">This policy is marked as not placed with us.</p>}
          {picked?.premiumAssumed && !commission && <p className="text-xs text-muted-foreground">No net premium is on this policy, so {rupees(picked.netPremium)} is its full premium. Check it.</p>}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button variant="primary" type="submit" loading={saving}>{commission ? "Save" : "Add commission"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
