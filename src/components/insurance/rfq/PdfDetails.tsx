"use client";

/** What the RFQ and quotation PDFs print about the firm: name, address, contacts, logo and the team. Owner only. */

import { useState } from "react";
import { FileCog, ImagePlus, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { Field } from "@/components/ui/Field";
import { notify } from "@/components/ui/Toast";
import { LOGO_MAX_BYTES, type PdfProfile } from "@/lib/insurance/rfq/pdf/profile-core";

type Loaded = { profile: PdfProfile; own: { name: string; address: string; phone: string; email: string; logoUrl: string | null } };
const URL = "/api/insurance/rfq/settings";
const PERSON = [["name", "Name"], ["role", "Role"], ["phone", "Mobile"], ["email", "Email"]] as const;

export function PdfDetails() {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loading, setLoading] = useState(false);

  async function open() {
    setLoading(true);
    const res = await fetch(`${URL}?pdf=1`, { cache: "no-store" }).catch(() => null);
    setLoading(false);
    if (res?.ok) setLoaded(await res.json()); else notify.error("Could not load the details");
  }
  return (<>
    <Button icon={<FileCog className="size-4" />} loading={loading} onClick={open}>PDF details</Button>
    {loaded && <Editor loaded={loaded} onClose={() => setLoaded(null)} />}
  </>);
}

function Editor({ loaded: { profile, own }, onClose }: { loaded: Loaded; onClose: () => void }) {
  const [p, setP] = useState(profile);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<PdfProfile>) => setP((v) => ({ ...v, ...patch }));
  const person = (i: number, patch: Partial<PdfProfile["team"][number]>) => set({ team: p.team.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  const logo = p.logo ?? own.logoUrl;

  function pickLogo(file: File | undefined) {
    if (!file) return;
    if (!["image/png", "image/jpeg"].includes(file.type) || file.size > LOGO_MAX_BYTES) return notify.error("The logo must be a PNG or JPG under 400 KB");
    const reader = new FileReader();
    reader.onload = () => set({ logo: String(reader.result) });
    reader.onerror = () => notify.error("Could not read the picture");
    reader.readAsDataURL(file);
  }
  async function save() {
    setBusy(true);
    const team = p.team.filter((x) => Object.values(x).some((v) => v.trim()));
    const res = await fetch(URL, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...p, team }) }).catch(() => null);
    const j = await res?.json().catch(() => ({}));
    setBusy(false);
    if (!res?.ok) return notify.error(j?.error ?? "Could not reach the server");
    notify.success("Saved");
    onClose();
  }

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader><DialogTitle>PDF details</DialogTitle></DialogHeader>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Field label="Name">{(id, d) => <input id={id} aria-describedby={d} className="input-base" maxLength={120} placeholder={own.name} value={p.name} onChange={(e) => set({ name: e.target.value })} />}</Field>
          <Field label="Logo">{(id) => (
            <div className="flex min-h-9 items-center gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {logo && <img src={logo} alt="Logo on the PDFs" className="h-9 max-w-32 object-contain" />}
              <label htmlFor={id} className="flex cursor-pointer items-center gap-1.5 text-sm font-medium text-primary hover:underline"><ImagePlus className="size-4" aria-hidden /> {logo ? "Change" : "Upload"}</label>
              <input id={id} type="file" accept="image/png,image/jpeg" className="sr-only" onChange={(e) => { pickLogo(e.target.files?.[0]); e.target.value = ""; }} />
              {p.logo && <Button variant="ghost" size="sm" onClick={() => set({ logo: null })}>Remove</Button>}
            </div>
          )}</Field>
          <Field label="Phone">{(id, d) => <input id={id} aria-describedby={d} className="input-base" maxLength={60} placeholder={own.phone} value={p.phone} onChange={(e) => set({ phone: e.target.value })} />}</Field>
          <Field label="Email">{(id, d) => <input id={id} aria-describedby={d} type="email" className="input-base" placeholder={own.email} value={p.email} onChange={(e) => set({ email: e.target.value })} />}</Field>
          <Field label="Address" className="sm:col-span-2">{(id, d) => <textarea id={id} aria-describedby={d} rows={2} className="input-base" maxLength={300} placeholder={own.address} value={p.address} onChange={(e) => set({ address: e.target.value })} />}</Field>
        </div>
        <section className="mt-5 space-y-2" aria-label="Our team on the motor quotation">
          <h3 className="text-sm font-semibold">Our team (motor quotation)</h3>
          {p.team.map((x, i) => (
            <div key={i} className="grid grid-cols-2 items-center gap-2 rounded-lg border p-2 sm:grid-cols-4">
              {PERSON.map(([k, label]) => (
                <div key={k} className={k === "email" ? "flex items-center gap-1" : undefined}>
                  <input className="input-base" aria-label={`${label}, person ${i + 1}`} placeholder={label} value={x[k]} onChange={(e) => person(i, { [k]: e.target.value })} />
                  {k === "email" && <button type="button" className="btn-icon shrink-0" aria-label={`Remove ${x.name || `person ${i + 1}`}`} onClick={() => set({ team: p.team.filter((_, j) => j !== i) })}><Trash2 className="size-4" /></button>}
                </div>
              ))}
            </div>
          ))}
          {p.team.length < 12 && <Button variant="ghost" size="sm" icon={<Plus className="size-4" />} onClick={() => set({ team: [...p.team, { name: "", role: "", phone: "", email: "" }] })}>Add person</Button>}
        </section>
        <DialogFooter>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} onClick={save}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
