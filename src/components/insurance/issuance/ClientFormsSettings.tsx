"use client";

/** The Client forms page: how forms and requests go out, and the questions of each form. Only the owner changes them. */

import { useState } from "react";
import { Eye, Pencil, Plus, Trash2 } from "lucide-react";
import { PolicyForm } from "@/components/public/PolicyForm";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { confirmDialog } from "@/components/ui/ConfirmProvider";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { Field } from "@/components/ui/Field";
import { SelectField } from "@/components/ui/SelectField";
import { notify } from "@/components/ui/Toast";
import { changesIn, cleanChange, effectiveForm, EXTRA_TYPES, type FormChange, type FormChanges, FORM_KEYS, FORMS, LOCKED } from "@/lib/insurance/issuance/forms";
import type { IssuanceSettings } from "@/lib/insurance/issuance/service";

const TYPE: Record<(typeof EXTRA_TYPES)[number], string> = { text: "Short answer", textarea: "Long answer", number: "Number", date: "Date", yesno: "Yes or No", select: "Pick from a list", file: "File" };
type Extra = NonNullable<FormChange["extra"]>[number];

async function save(body: unknown): Promise<IssuanceSettings | null> {
  try {
    const res = await fetch("/api/insurance-issuance/settings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), j = await res.json().catch(() => ({}));
    if (res.ok) { notify.success("Saved"); return j.settings; }
    notify.error(j.error ?? "Could not save");
  } catch {
    notify.error("Could not reach the server");
  }
  return null;
}

export function ClientFormsSettings({ start, isOwner, tenantId }: { start: IssuanceSettings; isOwner: boolean; tenantId: string }) {
  const [now, setNow] = useState(start), [editing, setEditing] = useState(""), [seeing, setSeeing] = useState<{ key: string; changes: FormChanges } | null>(null);
  const groups = [...new Set(FORM_KEYS.map((k) => FORMS[k].group))];
  return (
    <>
      <Sending now={now} isOwner={isOwner} onSaved={setNow} />
      <Card>
        <CardHeader title="Forms" />
        <CardBody className="space-y-5">
          {groups.map((g) => (
            <section key={g}>
              <h3 className="mb-1 text-sm font-semibold">{g}</h3>
              <ul className="divide-y divide-border/60">
                {FORM_KEYS.filter((k) => FORMS[k].group === g).map((k) => {
                  const n = changesIn(now.forms[k]), questions = effectiveForm(k, now.forms).sections.reduce((t, s) => t + s.fields.length, 0);
                  return (
                    <li key={k} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
                      <span className="min-w-0 flex-1 font-medium">{FORMS[k].label}</span>
                      {n > 0 && <Badge tone="info" raw>{`${n} change${n === 1 ? "" : "s"}`}</Badge>}
                      <span className="text-xs tabular-nums text-muted-foreground">{questions} questions</span>
                      <span className="flex">
                        <Button size="sm" variant="ghost" aria-label={`Preview ${FORMS[k].label}`} icon={<Eye className="size-3.5" />} onClick={() => setSeeing({ key: k, changes: now.forms })} />
                        {isOwner && <Button size="sm" variant="ghost" aria-label={`Edit ${FORMS[k].label}`} icon={<Pencil className="size-3.5" />} onClick={() => setEditing(k)} />}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </CardBody>
      </Card>
      {editing && <Editor k={editing} change={now.forms[editing] ?? {}} onClose={() => setEditing("")} onSaved={(s) => { setNow(s); setEditing(""); }} onPreview={(c) => setSeeing({ key: editing, changes: { ...now.forms, [editing]: c } })} />}
      {seeing && <Preview k={seeing.key} changes={seeing.changes} tenantId={tenantId} onClose={() => setSeeing(null)} />}
    </>
  );
}

function Sending({ now, isOwner, onSaved }: { now: IssuanceSettings; isOwner: boolean; onSaved: (s: IssuanceSettings) => void }) {
  const [form, setForm] = useState(!!now.autoFormSince), [remind, setRemind] = useState(!!now.autoRemindSince), [insurer, setInsurer] = useState(!!now.autoInsurerSince), [days, setDays] = useState(String(now.linkDays)), [busy, setBusy] = useState(false);
  const n = Number(days), bad = !(n >= 3 && n <= 90);
  async function put() {
    setBusy(true);
    const s = await save({ autoForm: form, autoRemind: remind, autoInsurer: insurer, linkDays: n });
    setBusy(false);
    if (s) onSaved(s);
  }
  return (
    <Card>
      <CardHeader title="Sending" action={isOwner ? <Button size="sm" variant="primary" loading={busy} disabled={bad} onClick={put}>Save</Button> : undefined} />
      <CardBody className="space-y-3 text-sm">
        <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5" disabled={!isOwner} checked={form} onChange={(e) => setForm(e.target.checked)} />Email the form to the client as soon as they approve a quote</label>
        <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5" disabled={!isOwner} checked={remind} onChange={(e) => setRemind(e.target.checked)} />Remind the client once by email when the form is not filled in 3 days</label>
        <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5" disabled={!isOwner} checked={insurer} onChange={(e) => setInsurer(e.target.checked)} />Email the request to the insurer as soon as the client fills the form</label>
        <Field label="A client's link works for (days)" error={bad ? "3 to 90 days" : undefined} className="max-w-60">
          {(id, d, invalid) => <input id={id} aria-describedby={d} aria-invalid={invalid} className="input-base" inputMode="numeric" disabled={!isOwner} value={days} onChange={(e) => setDays(e.target.value.replace(/[^0-9]/g, "").slice(0, 2))} />}
        </Field>
      </CardBody>
    </Card>
  );
}

function Preview({ k, changes, tenantId, onClose }: { k: string; changes: FormChanges; tenantId: string; onClose: () => void }) {
  const f = effectiveForm(k, changes);
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader><DialogTitle>Preview</DialogTitle></DialogHeader>
        <div className="bg-secondary p-3">
          <PolicyForm preview token="preview" form={{ state: "open", firm: "us", tenantId, label: f.label, blurb: f.blurb, minutes: f.minutes, needs: f.needs, sections: f.sections, client: "Client's name", insurer: "Insurer", plan: null, policy: f.label, values: {}, onFile: [], expiresOn: "" }} />
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Editor({ k, change, onClose, onSaved, onPreview }: { k: string; change: FormChange; onClose: () => void; onSaved: (s: IssuanceSettings) => void; onPreview: (c: FormChange) => void }) {
  const base = FORMS[k], [c, setC] = useState<FormChange>(change), [busy, setBusy] = useState(false);
  const hidden = new Set(c.hidden ?? []), dirty = JSON.stringify(c) !== JSON.stringify(change);
  const flip = (key: string, on: boolean) => setC({ ...c, hidden: on ? [...hidden].filter((x) => x !== key) : [...hidden, key] });
  const setExtra = (key: string, patch: Partial<Extra["field"]> | null) =>
    setC({ ...c, extra: (c.extra ?? []).flatMap((e) => (e.field.k !== key ? [e] : patch ? [{ ...e, field: { ...e.field, ...patch } }] : [])) });
  const add = (section: number) => setC({ ...c, extra: [...(c.extra ?? []), { section, field: { k: `x_${Math.random().toString(36).slice(2, 10).padEnd(8, "0")}`, label: "", type: "text" } }] });
  const missing = (c.extra ?? []).some((e) => !e.field.label.trim() || (e.field.type === "select" && (e.field.options ?? []).filter((o) => o.trim()).length < 2));

  async function put(body: FormChange) {
    setBusy(true);
    const s = await save({ form: { key: k, change: body } });
    setBusy(false);
    if (s) onSaved(s);
  }
  async function close() {
    if (!dirty || (await confirmDialog({ title: "Close without saving?", message: "Your changes to this form will be lost.", confirmLabel: "Close" }))) onClose();
  }
  async function reset() {
    if (await confirmDialog({ title: "Start over?", message: "The form goes back to how it was at first.", tone: "danger", confirmLabel: "Start over" })) await put({});
  }
  return (
    <Dialog open onOpenChange={(o) => { if (!o) void close(); }}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader><DialogTitle>{base.label}</DialogTitle></DialogHeader>
        <div className="space-y-5">
          {base.sections.map((s, i) => (
            <fieldset key={i}>
              <legend className="text-sm font-semibold">{s.title}</legend>
              <ul className="mt-1 divide-y divide-border/60">
                {s.fields.map((x) => {
                  const locked = LOCKED.has(x.k), shown = !hidden.has(x.k), req = c.required?.[x.k] ?? !!x.req, name = c.labels?.[x.k] ?? x.label;
                  return (
                    <li key={x.k} className="flex flex-wrap items-center gap-x-4 gap-y-1.5 py-2 text-sm">
                      <input aria-label={`Question: ${x.label}`} className="input-base min-w-0 flex-1 basis-60" disabled={locked || !shown} value={name} onChange={(e) => setC({ ...c, labels: { ...c.labels, [x.k]: e.target.value } })} />
                      <label className="flex items-center gap-1.5"><input type="checkbox" disabled={locked} checked={shown} onChange={(e) => flip(x.k, e.target.checked)} />Ask</label>
                      <label className="flex items-center gap-1.5"><input type="checkbox" disabled={locked || !shown} checked={shown && req} onChange={(e) => setC({ ...c, required: { ...c.required, [x.k]: e.target.checked } })} />Required</label>
                    </li>
                  );
                })}
                {(c.extra ?? []).filter((e) => e.section === i).map(({ field: x }) => (
                  <li key={x.k} className="space-y-1.5 py-2 text-sm">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                      <input aria-label="New question" placeholder="Question" autoFocus={!x.label} className="input-base min-w-0 flex-1 basis-60" value={x.label} onChange={(e) => setExtra(x.k, { label: e.target.value })} />
                      <SelectField aria-label="Kind of answer" className="w-40" value={x.type} onChange={(e) => setExtra(x.k, { type: e.target.value as Extra["field"]["type"] })}>{EXTRA_TYPES.map((t) => <option key={t} value={t}>{TYPE[t]}</option>)}</SelectField>
                      <label className="flex items-center gap-1.5"><input type="checkbox" checked={!!x.req} onChange={(e) => setExtra(x.k, { req: e.target.checked })} />Required</label>
                      <Button size="sm" variant="ghost" aria-label="Remove this question" icon={<Trash2 className="size-3.5" />} onClick={() => setExtra(x.k, null)} />
                    </div>
                    {x.type === "select" && <textarea aria-label="Choices, one on each line" placeholder="Choices, one on each line" rows={3} className="input-base w-full" value={(x.options ?? []).join("\n")} onChange={(e) => setExtra(x.k, { options: e.target.value.split("\n") })} />}
                  </li>
                ))}
              </ul>
              <Button size="sm" variant="ghost" icon={<Plus className="size-3.5" />} onClick={() => add(i)}>Add a question</Button>
            </fieldset>
          ))}
        </div>
        <DialogFooter>
          {changesIn(change) > 0 && <Button variant="ghost" className="mr-auto" disabled={busy} onClick={reset}>Start over</Button>}
          <Button onClick={() => onPreview(cleanChange(k, c))}>Preview</Button>
          <Button variant="primary" loading={busy} disabled={!dirty || missing} onClick={() => put(c)}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
