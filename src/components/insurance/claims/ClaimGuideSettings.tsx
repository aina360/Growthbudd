"use client";

/** The Claim guide's settings: reply times and who checks a file (the owner), and each insurer's claims email, times and blank form. */

import { useEffect, useRef, useState } from "react";
import { FileText, Pencil, Plus, Trash2, Upload } from "lucide-react";
import { InlineEmpty } from "@/components/common/EmptyState";
import { OpenDocButton } from "@/components/common/SecureLinkButtons";
import { InsurerField } from "@/components/product-companies/InsurerField";
import { Button } from "@/components/ui/Button";
import { buttonClass } from "@/components/ui/button-class";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { confirmDialog } from "@/components/ui/ConfirmProvider";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { Field } from "@/components/ui/Field";
import { FileDrop } from "@/components/ui/FileDrop";
import { MultiSelectField } from "@/components/ui/MultiSelectField";
import { notify } from "@/components/ui/Toast";
import { DEFAULT_TIMES, TIME_FIELDS, type TimeKey, type Times } from "@/lib/insurance/claim-process/core";
import type { ClaimSettings, InsurerRow } from "@/lib/insurance/claim-process/service";

const URL = "/api/insurance-claims/process-settings";
type Data = ClaimSettings & { people: Array<{ id: string; name: string }>; canWrite: boolean; isOwner: boolean };
type Typed = Partial<Record<TimeKey, string>>;
const typed = (t: Partial<Times>): Typed => Object.fromEntries(Object.entries(t).map(([k, v]) => [k, String(v)]));

async function call(method: string, body?: unknown, url = URL): Promise<any | null> {
  try {
    const res = await fetch(url, { method, ...(body instanceof FormData ? { body } : body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) });
    const j = await res.json().catch(() => ({}));
    if (res.ok) return j;
    notify.error(j.error ?? "Could not save");
  } catch {
    notify.error("Could not reach the server");
  }
  return null;
}

function TimeFields({ value, blank, disabled, onChange }: { value: Typed; blank: Times; disabled?: boolean; onChange: (v: Typed) => void }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {TIME_FIELDS.map((f) => (
        <Field key={f.key} label={`${f.label} (${f.unit})`}>
          {(id, d) => <input id={id} aria-describedby={d} className="input-base" inputMode="numeric" disabled={disabled} placeholder={String(blank[f.key])} value={value[f.key] ?? ""} onChange={(e) => onChange({ ...value, [f.key]: e.target.value.replace(/[^0-9]/g, "") })} />}
        </Field>
      ))}
    </div>
  );
}

export function ClaimGuideSettings() {
  const [data, setData] = useState<Data | null>(null);
  const [times, setTimes] = useState<Typed>({}), [needCheck, setNeedCheck] = useState(true), [checkers, setCheckers] = useState<string[]>([]);
  const [saving, setSaving] = useState(false), [editing, setEditing] = useState<InsurerRow | "new" | null>(null);
  const load = async () => {
    const j = await fetch(URL).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (!j) return;
    setData(j); setTimes(typed(j.times)); setNeedCheck(j.needCheck); setCheckers(j.checkers);
  };
  useEffect(() => { void load(); }, []);
  if (!data) return null;
  const firm: Times = { ...DEFAULT_TIMES, ...data.times };

  async function save() {
    setSaving(true);
    const j = await call("PUT", { times, needCheck, checkers });
    setSaving(false);
    if (j) { setData({ ...data!, ...j }); setTimes(typed(j.times)); notify.success("Saved"); }
  }
  async function remove(r: InsurerRow) {
    if (!(await confirmDialog({ title: `Remove ${r.insurer}?`, message: "Its claims email, times and form are removed. Claims are not affected.", tone: "danger", confirmLabel: "Remove" }))) return;
    const j = await call("DELETE", undefined, `${URL}?id=${r.id}`);
    if (j) setData({ ...data!, ...j });
  }

  return (
    <>
      <Card>
        <CardHeader title="Reply times" action={data.isOwner ? <Button size="sm" variant="primary" loading={saving} onClick={save}>Save</Button> : undefined} />
        <CardBody className="space-y-4">
          <TimeFields value={times} blank={DEFAULT_TIMES} disabled={!data.isOwner} onChange={setTimes} />
          <div className="grid items-end gap-3 border-t border-border/60 pt-4 sm:grid-cols-2">
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={!data.isOwner} checked={needCheck} onChange={(e) => setNeedCheck(e.target.checked)} />A file is checked before it goes to the insurer</label>
            {needCheck && (
              <Field label="Who may check, besides the owner">
                {(id) => (data.isOwner
                  ? <MultiSelectField id={id} placeholder="Only the owner" values={checkers} onChange={setCheckers} options={data.people.map((p) => ({ value: p.id, label: p.name }))} />
                  : <input id={id} className="input-base" disabled value={data.people.filter((p) => checkers.includes(p.id)).map((p) => p.name).join(", ") || "Only the owner"} />)}
              </Field>
            )}
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Insurers" action={data.canWrite ? <Button size="sm" icon={<Plus className="size-3.5" />} onClick={() => setEditing("new")}>Add insurer</Button> : undefined} />
        <CardBody>
          {data.insurers.length === 0 ? <InlineEmpty message="No insurer has been added." /> : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr><th className="py-2 text-left">Insurer</th><th className="text-left">Claims email</th><th className="text-left">Phone</th><th className="text-left">Own reply times</th><th className="text-left">Claim form</th><th className="relative"><span className="sr-only">Actions</span></th></tr></thead>
                <tbody>
                  {data.insurers.map((r) => (
                    <tr key={r.id}>
                      <td className="py-2 pr-3 font-medium">{r.insurer}</td>
                      <td className="break-all pr-3">{r.claimEmail || "—"}</td>
                      <td className="pr-3">{r.phone || "—"}</td>
                      <td className="pr-3 text-xs text-muted-foreground">{TIME_FIELDS.filter((f) => r.times[f.key]).map((f) => `${f.label}: ${r.times[f.key]} ${f.unit}`).join(", ") || "—"}</td>
                      <td className="pr-3"><FormCell row={r} canWrite={data.canWrite} onChanged={load} /></td>
                      <td className="whitespace-nowrap text-right">{data.canWrite && <>
                        <Button size="sm" variant="ghost" aria-label={`Edit ${r.insurer}`} icon={<Pencil className="size-3.5" />} onClick={() => setEditing(r)} />
                        <Button size="sm" variant="ghost" aria-label={`Remove ${r.insurer}`} icon={<Trash2 className="size-3.5" />} onClick={() => remove(r)} />
                      </>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardBody>
      </Card>
      {editing && <InsurerDialog row={editing === "new" ? null : editing} firm={firm} onClose={() => setEditing(null)} onSaved={(j) => setData({ ...data, ...j })} />}
    </>
  );
}

function FormCell({ row, canWrite, onChanged }: { row: InsurerRow; canWrite: boolean; onChanged: () => Promise<void> }) {
  const input = useRef<HTMLInputElement>(null), [busy, setBusy] = useState(false), url = `${URL}/${row.id}/form`;
  async function upload(file: File | undefined) {
    if (!file) return;
    const body = new FormData();
    body.set("file", file);
    setBusy(true);
    const j = await call("POST", body, url);
    if (j) { await onChanged(); notify.success("Form saved"); }
    setBusy(false);
    if (input.current) input.current.value = "";
  }
  return (
    <FileDrop className="flex flex-wrap items-center gap-1.5">
      {row.formName ? <OpenDocButton url={url} className={buttonClass("ghost", "sm")}><FileText className="size-3.5" aria-hidden />{row.formName}</OpenDocButton> : !canWrite ? "—" : null}
      {canWrite && <>
        <input ref={input} type="file" className="sr-only" tabIndex={-1} aria-hidden accept=".pdf,.doc,.docx,.png,.jpg,.jpeg" onChange={(e) => void upload(e.target.files?.[0])} />
        <Button size="sm" variant={row.formName ? "ghost" : "secondary"} loading={busy} icon={<Upload className="size-3.5" />} onClick={() => input.current?.click()}>{row.formName ? "Replace" : "Add form"}</Button>
      </>}
    </FileDrop>
  );
}

function InsurerDialog({ row, firm, onSaved, onClose }: { row: InsurerRow | null; firm: Times; onSaved: (j: ClaimSettings) => void; onClose: () => void }) {
  const [insurer, setInsurer] = useState(row?.insurer ?? ""), [claimEmail, setEmail] = useState(row?.claimEmail ?? ""), [phone, setPhone] = useState(row?.phone ?? "");
  const [times, setTimes] = useState<Typed>(typed(row?.times ?? {})), [saving, setSaving] = useState(false);
  async function save() {
    setSaving(true);
    const j = await call("POST", { ...(row ? { id: row.id } : {}), insurer, claimEmail, phone, times });
    setSaving(false);
    if (j) { onSaved(j); notify.success("Saved"); onClose(); }
  }
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader><DialogTitle>{row ? row.insurer : "Add insurer"}</DialogTitle></DialogHeader>
        <div className="mt-4 space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Insurer" required>{(id) => <InsurerField id={id} value={insurer} sections={["general"]} onChange={setInsurer} />}</Field>
            <Field label="Phone">{(id, d) => <input id={id} aria-describedby={d} type="tel" className="input-base" value={phone} onChange={(e) => setPhone(e.target.value)} />}</Field>
            <Field label="Claims email" hint="Separate two with a comma." className="sm:col-span-2">{(id, d) => <input id={id} aria-describedby={d} className="input-base" value={claimEmail} onChange={(e) => setEmail(e.target.value)} />}</Field>
          </div>
          <fieldset><legend className="mb-2 text-sm font-medium">Its own reply times</legend><TimeFields value={times} blank={firm} onChange={setTimes} /></fieldset>
        </div>
        <DialogFooter><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={saving} disabled={!insurer.trim()} onClick={save}>Save</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
