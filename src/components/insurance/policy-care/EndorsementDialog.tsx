"use client";

/** Add or edit one endorsement. Saved as issued, it changes the policy, once. */
import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { Pencil, Plus } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { DateField } from "@/components/ui/DateField";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/Dialog";
import { Field } from "@/components/ui/Field";
import { FileDrop } from "@/components/ui/FileDrop";
import { Select } from "@/components/ui/Select";
import { useToast } from "@/components/ui/Toast";
import {
  effectOf, ENDORSEMENT_KINDS, ENDORSEMENT_STATUS_LABEL, ENDORSEMENT_STATUSES, EndorsementBody, mergeEndorsement, NEW_VALUE_LABEL, POLICY_FILE_ACCEPT,
  type EndorsementInput, type EndorsementStatus, type EndorsementValues,
} from "@/lib/insurance/policy-care/core";
import { messageOf, send } from "../commission/api";

export type EndorsementRow = EndorsementValues & { id: string; applied: boolean };
type Form = { kind: string; other: string; status: EndorsementStatus; endorsementNo: string; endorsementOn: string; newValue: string; premiumEffect: string; remarks: string };
const known = (kind: string) => (ENDORSEMENT_KINDS as readonly string[]).includes(kind);

const start = (e: EndorsementRow | undefined): Form => ({
  kind: !e ? "" : known(e.kind) ? e.kind : "Other", other: e && !known(e.kind) ? e.kind : "", status: e?.status ?? "requested",
  endorsementNo: e?.endorsementNo ?? "", endorsementOn: e?.endorsementOn ?? "", newValue: e?.newValue ?? "",
  premiumEffect: e?.premiumEffect == null ? "" : String(e.premiumEffect), remarks: e?.remarks ?? "",
});

export function EndorsementDialog({ policyId, endorsement: e }: { policyId: string; endorsement?: EndorsementRow }) {
  const router = useRouter();
  const toast = useToast();
  const hint = useId();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState(() => start(e));
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof Form>(k: K) => (v: Form[K]) => setF((x) => ({ ...x, [k]: v }));

  const kind = f.kind === "Other" && f.other.trim() ? f.other.trim() : f.kind;
  const effect = kind ? effectOf(kind) : null;
  // What saving as issued will do to the policy, said before it is done.
  const warns = f.status === "issued" && !e?.applied && effect
    ? effect === "cancel" ? "Saving this will cancel the policy." : "Saving this will write the new value on the policy." : null;

  const save = async (ev: React.FormEvent) => {
    ev.preventDefault();
    const premium = f.premiumEffect.trim();
    const body: EndorsementInput = {
      kind, status: f.status, endorsementNo: f.endorsementNo || null, endorsementOn: f.endorsementOn || null,
      newValue: (effect && effect !== "cancel" ? f.newValue : "") || null, premiumEffect: premium ? Number(premium) : null, remarks: f.remarks || null,
    };
    const parsed = EndorsementBody.safeParse(body);
    if (!parsed.success) { setError(parsed.error.issues[0].message); return; }
    const merged = mergeEndorsement(parsed.data, e ?? null);
    if ("error" in merged) { setError(merged.error); return; }
    setSaving(true);
    setError(null);
    try {
      const saved = await send<{ id: string }>(`/api/insurance/${policyId}/endorsements${e ? `/${e.id}` : ""}`, e ? "PATCH" : "POST", body);
      if (file) {
        const form = new FormData();
        form.set("file", file);
        form.set("kind", "endorsement");
        form.set("endorsementId", saved.id);
        // The endorsement is saved by now: saving again must not add a second one.
        await send(`/api/insurance/${policyId}/files`, "POST", form).catch((x) => toast.error(`The endorsement is saved, but its file is not: ${messageOf(x)}`));
      }
      toast.success(e ? "Endorsement saved." : "Endorsement added.");
      setOpen(false);
      router.refresh();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (next) { setF(start(e)); setFile(null); setError(null); } setOpen(next); }}>
      <DialogTrigger asChild>
        {e ? <button type="button" className="btn-icon" aria-label="Edit endorsement" title="Edit"><Pencil className="size-4" /></button>
          : <Button size="sm" icon={<Plus className="size-4" aria-hidden />}>Add endorsement</Button>}
      </DialogTrigger>
      <DialogContent className="max-w-xl">
        <DialogHeader><DialogTitle>{e ? "Edit endorsement" : "Add endorsement"}</DialogTitle></DialogHeader>
        <form onSubmit={save} noValidate className="mt-4 space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="What changes" required>
              {(id) => <Select id={id} value={f.kind} onChange={set("kind")} disabled={e?.applied} options={[{ value: "", label: "Choose…" }, ...ENDORSEMENT_KINDS.map((k) => ({ value: k, label: k }))]} />}
            </Field>
            <Field label="Status">
              {(id) => <Select id={id} value={f.status} onChange={(v) => set("status")(v as EndorsementStatus)} disabled={e?.applied} options={ENDORSEMENT_STATUSES.map((v) => ({ value: v, label: ENDORSEMENT_STATUS_LABEL[v] }))} />}
            </Field>
            {f.kind === "Other" && (
              <Field label="Name it">
                {(id) => <input id={id} className="input-base" maxLength={80} value={f.other} disabled={e?.applied} onChange={(x) => set("other")(x.target.value)} />}
              </Field>
            )}
            {effect && effect !== "cancel" && (
              <Field label={NEW_VALUE_LABEL[effect]} required={f.status === "issued"}>
                {(id) => <input id={id} className="input-base" maxLength={200} inputMode={effect === "sum" ? "decimal" : undefined} value={f.newValue} disabled={e?.applied} onChange={(x) => set("newValue")(x.target.value)} />}
              </Field>
            )}
            <Field label="Endorsement no.">
              {(id) => <input id={id} className="input-base" maxLength={60} value={f.endorsementNo} onChange={(x) => set("endorsementNo")(x.target.value)} />}
            </Field>
            <Field label="Date">
              {(id) => <DateField id={id} value={f.endorsementOn} onChange={(x) => set("endorsementOn")(x.target.value)} />}
            </Field>
            <Field label="Premium change ₹ (minus for a refund)">
              {(id) => <input id={id} className="input-base tabular-nums" inputMode="text" value={f.premiumEffect} onChange={(x) => set("premiumEffect")(x.target.value)} />}
            </Field>
          </div>
          <Field label="Remarks">
            {(id) => <textarea id={id} rows={2} className="input-base" maxLength={500} value={f.remarks} onChange={(x) => set("remarks")(x.target.value)} />}
          </Field>
          <FileDrop className="rounded-lg border border-dashed border-border p-3">
            <label className="flex cursor-pointer items-center justify-between gap-2 text-sm">
              <span className="min-w-0 truncate">{file?.name ?? "Endorsement copy"}</span>
              <span className="shrink-0 text-xs font-medium text-primary">{file ? "Replace" : "Add"}</span>
              <input type="file" accept={POLICY_FILE_ACCEPT} className="sr-only" onChange={(x) => setFile(x.target.files?.[0] ?? null)} />
            </label>
          </FileDrop>
          {warns && <p id={hint} className="text-sm text-warning-foreground">{warns}</p>}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button variant="primary" type="submit" loading={saving} aria-describedby={warns ? hint : undefined}>{e ? "Save" : "Add endorsement"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
