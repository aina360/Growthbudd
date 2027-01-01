"use client";

/** The claim's own details for its kind: the hospital stay, the survey, the injured employee… */

import { useState } from "react";
import { MessageCircle, Pencil } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { buttonClass } from "@/components/ui/button-class";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { promptDialog } from "@/components/ui/ConfirmProvider";
import { DateField } from "@/components/ui/DateField";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { Field } from "@/components/ui/Field";
import { SelectField } from "@/components/ui/SelectField";
import { formatDate, formatMoneyFull } from "@/lib/format";
import { ADMISSION_TIME, CLAIM_FORMS, type ClaimForm, estimate, fieldsOf } from "@/lib/insurance/claim-process/fields";
import type { ExtraField } from "@/lib/insurance/extra-fields";
import { type CardProps, whatsappLink } from "./shared";

const ASK = (client: string) => `Dear ${client},\nPlease send us these details for the claim:\n1. Patient's name\n2. Hospital name, address and phone\n3. Date and time of admission\n4. Reason for admission\n5. Doctor's name\n6. Expected date of discharge`;
const shown = (f: ExtraField, v: unknown) => (f.type === "date" ? formatDate(String(v)) : f.label.includes("₹") ? formatMoneyFull(Number(v)) : String(v));

/** Every quarter of an hour, and the time on record when it falls between two. */
const TIMES = Array.from({ length: 96 }, (_, i) => `${String(Math.floor(i / 4)).padStart(2, "0")}:${String((i % 4) * 15).padStart(2, "0")}`);
const timesWith = (t: string) => (!t || TIMES.includes(t) ? TIMES : [...TIMES, t].sort());

/** A select's choices, with the value on record when it is not one of them. */
const choicesOf = (f: ExtraField, v: string): [string, string][] => { const all = f.options ?? []; return !v || all.some(([k]) => k === v) ? all : [...all, [v, v]]; };
const OWN = "__own";

export function ClaimDetails({ view, act }: CardProps) {
  const [editing, setEditing] = useState(false);
  const { claim, form } = view, d = claim.details, sum = estimate(form, d), health = form === "health";
  const lines = [
    ...(health && claim.admissionDate ? [{ label: "Admitted", value: `${formatDate(claim.admissionDate)}${d[ADMISSION_TIME] ? `, ${d[ADMISSION_TIME]}` : ""}` }] : []),
    ...fieldsOf(form).filter((f) => d[f.key] != null && d[f.key] !== "").map((f) => ({ label: f.label.replace(" (₹)", ""), value: shown(f, d[f.key]) })),
    ...(sum ? [{ label: "Works out to", value: `${formatMoneyFull(sum.amount)} (${sum.basis})` }] : []),
  ];
  // Until the hospital is known, the client is the one to ask.
  const ask = health && !d.hospitalName ? whatsappLink(claim.phone, ASK(claim.client)) : null;
  if (!lines.length && !view.canWrite) return null;
  return (
    <Card>
      <CardHeader title={health ? "Admission details" : `${CLAIM_FORMS[form]} details`} action={view.canWrite ? <>
        {ask && <a href={ask} target="_blank" rel="noreferrer" className={buttonClass("secondary", "sm")}><MessageCircle className="size-3.5" aria-hidden />Ask on WhatsApp</a>}
        <Button size="sm" variant="ghost" icon={<Pencil className="size-3.5" />} onClick={() => setEditing(true)}>Edit</Button>
      </> : undefined} />
      {lines.length > 0 && (
        <CardBody>
          <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
            {lines.map((l) => <div key={l.label} className="min-w-0"><dt className="text-xs text-muted-foreground">{l.label}</dt><dd className="whitespace-pre-line break-words font-medium">{l.value}</dd></div>)}
          </dl>
        </CardBody>
      )}
      {editing && <EditDialog view={view} act={act} onClose={() => setEditing(false)} />}
    </Card>
  );
}

function EditDialog({ view, act, onClose }: Pick<CardProps, "view" | "act"> & { onClose: () => void }) {
  const was = view.claim.details;
  const [form, setForm] = useState<ClaimForm>(view.form), [v, setV] = useState<Record<string, string>>({}), [admitted, setAdmitted] = useState(view.claim.admissionDate ?? ""), [saving, setSaving] = useState(false);
  const value = (k: string) => v[k] ?? (was[k] == null ? "" : String(was[k])), set = (k: string, x: string) => setV((now) => ({ ...now, [k]: x }));
  async function pick(f: ExtraField, x: string) {
    if (x !== OWN) return set(f.key, x);
    const own = await promptDialog({ title: f.label, label: "Name", confirmLabel: "Add", maxLength: 80 });
    if (own?.trim()) set(f.key, own.trim());
  }
  async function save() {
    // Only what was changed goes, so two people editing do not undo each other.
    const shownKeys = new Set([...fieldsOf(form).map((f) => f.key), ADMISSION_TIME]);
    const fields: Record<string, string> = Object.fromEntries(Object.entries(v).filter(([k]) => shownKeys.has(k)));
    if (form !== view.form) fields.claimForm = form;
    setSaving(true);
    const ok = await act({ do: "details", fields, ...(form === "health" && admitted !== (view.claim.admissionDate ?? "") ? { admissionDate: admitted || null } : {}) }, "Saved");
    setSaving(false);
    if (ok) onClose();
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-3xl">
        <DialogHeader><DialogTitle>Claim details</DialogTitle></DialogHeader>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <Field label="Kind of claim">{(id, h) => <SelectField id={id} aria-describedby={h} className="w-full" value={form} onChange={(e) => setForm(e.target.value as ClaimForm)}>{Object.entries(CLAIM_FORMS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</SelectField>}</Field>
          {form === "health" && (
            <div className="grid grid-cols-2 gap-3">
              <Field label="Admitted on">{(id, h) => <DateField id={id} aria-describedby={h} value={admitted} onChange={(e) => setAdmitted(e.target.value)} />}</Field>
              <Field label="At">{(id, h) => <SelectField id={id} aria-describedby={h} className="w-full" value={value(ADMISSION_TIME)} onChange={(e) => set(ADMISSION_TIME, e.target.value)}><option value="">Not known</option>{timesWith(value(ADMISSION_TIME)).map((t) => <option key={t} value={t}>{t}</option>)}</SelectField>}</Field>
            </div>
          )}
          {fieldsOf(form).map((f) => (
            <Field key={f.key} label={f.label} className={f.wide ? "sm:col-span-2" : undefined}>
              {(id, h) => f.type === "select" && f.options
                ? <SelectField id={id} aria-describedby={h} className="w-full" value={value(f.key)} onChange={(e) => void pick(f, e.target.value)}><option value="">Choose</option>{choicesOf(f, value(f.key)).map(([k, l]) => <option key={k} value={k}>{l}</option>)}{f.own && <option value={OWN}>Add your own</option>}</SelectField>
                : f.type === "date" ? <DateField id={id} aria-describedby={h} value={value(f.key).slice(0, 10)} onChange={(e) => set(f.key, e.target.value)} />
                : <input id={id} aria-describedby={h} className="input-base" inputMode={f.type === "number" ? "decimal" : undefined} value={value(f.key)} onChange={(e) => set(f.key, e.target.value)} />}
            </Field>
          ))}
        </div>
        <DialogFooter><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={saving} onClick={save}>Save</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
