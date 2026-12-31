"use client";

/** Agreed rates: what a policy's payin and payout are made from when it is issued or renewed. */
import { useState } from "react";
import { Pencil, Percent, Trash2 } from "lucide-react";
import { InlineEmpty } from "@/components/common/EmptyState";
import { useCanDelete } from "@/components/common/CanDelete";
import { InsurerField } from "@/components/product-companies/InsurerField";
import { Button } from "@/components/ui/Button";
import { confirmDialog } from "@/components/ui/ConfirmProvider";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/Dialog";
import { Field } from "@/components/ui/Field";
import { Select } from "@/components/ui/Select";
import { KIND_LABEL, KIND_LONG, KINDS, NATURE_LABEL, percent, RateBody, type Kind, type Rate } from "@/lib/insurance/commission/core";
import { API, messageOf, send } from "./api";

type RateRow = Rate & { id: string };
type Form = { id: string | null; kind: Kind; insurer: string; product: string; party: string; nature: string; rate: string; onOd: boolean; dueDays: string };
const BLANK: Form = { id: null, kind: "payin", insurer: "", product: "", party: "", nature: "", rate: "", onOd: false, dueDays: "30" };

export function RatesDialog() {
  const canDelete = useCanDelete();
  const [open, setOpen] = useState(false);
  const [rates, setRates] = useState<RateRow[] | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [names, setNames] = useState<{ associates: string[]; products: string[] }>({ associates: [], products: [] });
  const [f, setF] = useState<Form>(BLANK);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof Form>(k: K) => (v: Form[K]) => setF((x) => ({ ...x, [k]: v }));

  const load = async () => {
    try {
      const j = await send<{ rates: RateRow[]; canEdit: boolean }>(`${API}/rates`, "GET");
      setRates(j.rates);
      setCanEdit(j.canEdit);
    } catch (e) {
      setError(messageOf(e));
    }
  };
  const onOpenChange = (next: boolean) => {
    if (next) {
      setF(BLANK);
      setError(null);
      void load();
      send<typeof names>(`${API}/options`, "GET").then(setNames).catch(() => { /* only a typing aid */ });
    }
    setOpen(next);
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const body = {
      kind: f.kind, insurer: f.insurer || null, product: f.product || null, party: f.kind === "payout" ? f.party : null, nature: f.nature || null,
      rate: f.rate.trim() ? Number(f.rate) : NaN, onOd: f.onOd, dueDays: f.dueDays.trim() ? Number(f.dueDays) : NaN,
    };
    const parsed = RateBody.safeParse(body);
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? "Check the rate."); return; }
    setSaving(true);
    setError(null);
    try {
      await send(f.id ? `${API}/rates/${f.id}` : `${API}/rates`, f.id ? "PATCH" : "POST", parsed.data);
      setF(BLANK);
      await load();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setSaving(false);
    }
  };
  const remove = async (r: RateRow) => {
    if (!(await confirmDialog({ title: "Remove this rate?", message: "Commissions already made from it stay as they are.", confirmLabel: "Remove", tone: "danger" }))) return;
    try {
      await send(`${API}/rates/${r.id}`, "DELETE");
      if (f.id === r.id) setF(BLANK);
      await load();
    } catch (err) {
      setError(messageOf(err));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild><Button icon={<Percent className="size-4" aria-hidden />}>Agreed rates</Button></DialogTrigger>
      <DialogContent className="max-w-4xl">
        <DialogHeader>
          <DialogTitle>Agreed commission rates</DialogTitle>
          <DialogDescription>When a policy is issued or renewed, its commission is made from the closest rate here.</DialogDescription>
        </DialogHeader>
        <div className="mt-4 overflow-x-auto rounded-lg border">
          {!rates ? <InlineEmpty message={error ?? "Loading…"} /> : rates.length === 0 ? <InlineEmpty message="No rates yet, so commission is added by hand." /> : (
            <table className="w-full text-sm">
              <thead><tr>
                <th className="px-3 py-2 text-left">Type</th><th className="px-3 py-2 text-left">Insurer</th><th className="px-3 py-2 text-left">Product</th>
                <th className="px-3 py-2 text-left">Paid to</th><th className="px-3 py-2 text-left">For</th><th className="px-3 py-2 text-right">Rate</th>
                <th className="px-3 py-2 text-left">On</th><th className="px-3 py-2 text-right">Due in</th>{canEdit && <th className="relative px-3 py-2"><span className="sr-only">Actions</span></th>}
              </tr></thead>
              <tbody>
                {rates.map((r) => (
                  <tr key={r.id} className={f.id === r.id ? "bg-accent" : undefined}>
                    <td className="px-3 py-2">{KIND_LABEL[r.kind]}</td>
                    <td className="px-3 py-2">{r.insurer ?? "Any"}</td>
                    <td className="px-3 py-2">{r.product ?? "Any"}</td>
                    <td className="px-3 py-2">{r.party ?? "—"}</td>
                    <td className="whitespace-nowrap px-3 py-2">{r.nature ? NATURE_LABEL[r.nature] : "New & renewals"}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{percent(r.rate)}</td>
                    <td className="whitespace-nowrap px-3 py-2">{r.onOd ? "OD premium" : "Net premium"}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{r.dueDays} days</td>
                    {canEdit && (
                      <td className="px-3 py-1"><div className="flex justify-end gap-1">
                        <button type="button" className="btn-icon" aria-label="Edit rate" title="Edit" onClick={() => {
                          setError(null);
                          setF({ id: r.id, kind: r.kind, insurer: r.insurer ?? "", product: r.product ?? "", party: r.party ?? "", nature: r.nature ?? "", rate: String(r.rate), onOd: r.onOd, dueDays: String(r.dueDays) });
                        }}><Pencil className="size-4" /></button>
                        {canDelete && <button type="button" className="btn-icon hover:text-destructive" aria-label="Remove rate" title="Remove" onClick={() => remove(r)}><Trash2 className="size-4" /></button>}
                      </div></td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        {canEdit && (
          <form onSubmit={save} noValidate className="mt-5 space-y-3">
            <h3 className="section-title">{f.id ? "Edit rate" : "Add a rate"}</h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="Type">
                {(id) => <Select id={id} value={f.kind} onChange={(v) => set("kind")(v as Kind)} options={KINDS.map((k) => ({ value: k, label: KIND_LONG[k] }))} />}
              </Field>
              <Field label={<>Insurer{f.insurer && <button type="button" className="ml-2 text-xs font-normal text-primary hover:underline" onClick={() => set("insurer")("")}>Any insurer</button>}</>}>
                {(id) => <InsurerField id={id} value={f.insurer} onChange={set("insurer")} sections={["life", "general"]} placeholder="Any insurer" />}
              </Field>
              <Field label="Product">
                {(id) => <Select id={id} value={f.product} onChange={set("product")} options={[
                  { value: "", label: "Any product" },
                  ...[...new Set([...(f.product ? [f.product] : []), ...names.products])].map((v) => ({ value: v, label: v })),
                ]} />}
              </Field>
              {f.kind === "payout" && (
                <Field label="Paid to (associate / agency)" required>
                  {(id) => <input id={id} className="input-base" list="commission-rate-associates" value={f.party} onChange={(e) => set("party")(e.target.value)} />}
                </Field>
              )}
              <Field label="For">
                {(id) => <Select id={id} value={f.nature} onChange={set("nature")} options={[{ value: "", label: "New & renewals" }, ...Object.entries(NATURE_LABEL).map(([value, label]) => ({ value, label }))]} />}
              </Field>
              <Field label="Rate %" required>
                {(id) => <input id={id} inputMode="decimal" className="input-base tabular-nums" value={f.rate} onChange={(e) => set("rate")(e.target.value)} />}
              </Field>
              <Field label="Worked on">
                {(id) => <Select id={id} value={f.onOd ? "od" : "net"} onChange={(v) => set("onOd")(v === "od")} options={[{ value: "net", label: "Net premium" }, { value: "od", label: "Own-damage premium (motor)" }]} />}
              </Field>
              <Field label="Due in (days)">
                {(id) => <input id={id} inputMode="numeric" className="input-base tabular-nums" value={f.dueDays} onChange={(e) => set("dueDays")(e.target.value)} />}
              </Field>
            </div>
            <datalist id="commission-rate-associates">{names.associates.map((a) => <option key={a} value={a} />)}</datalist>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <div className="flex justify-end gap-2">
              {f.id && <Button variant="ghost" onClick={() => { setF(BLANK); setError(null); }}>Cancel</Button>}
              <Button variant="primary" type="submit" loading={saving}>{f.id ? "Save rate" : "Add rate"}</Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
