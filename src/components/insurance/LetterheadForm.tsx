"use client";

/** What stands on the insurance PDFs: name, address, logo, the team and the motor quotation's notes. */

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { buttonClass } from "@/components/ui/button-class";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { Field } from "@/components/ui/Field";
import { FormActions } from "@/components/ui/FormActions";
import { notify } from "@/components/ui/Toast";
import { type Letterhead, LOGO_MAX_BYTES, type TeamContact } from "@/lib/insurance/pdf/letterhead";

const EMPTY: TeamContact = { name: "", role: "", phone: "", email: "" };
const COLUMNS = [["name", "Name"], ["role", "Role"], ["phone", "Phone"], ["email", "Email"]] as const;

export function LetterheadForm({ start }: { start: Letterhead }) {
  const router = useRouter();
  const [v, setV] = useState({ name: start.name, address: start.address, phone: start.phone, email: start.email });
  const [logo, setLogo] = useState(start.logo ?? ""), [team, setTeam] = useState(start.team), [points, setPoints] = useState(start.points.join("\n")), [busy, setBusy] = useState(false);
  const shown = logo || start.firmLogoUrl;

  async function pick(f: File | undefined) {
    if (!f) return;
    if (!/^image\/(png|jpeg)$/.test(f.type)) return notify.error("The logo must be a PNG or JPG image.");
    if (f.size > LOGO_MAX_BYTES) return notify.error("The logo must be under 300 KB.");
    const r = new FileReader();
    r.onload = () => setLogo(String(r.result));
    r.readAsDataURL(f);
  }
  async function save() {
    setBusy(true);
    try {
      const body = { ...v, logo, team: team.filter((t) => t.name.trim()), points: points.split("\n").map((x) => x.trim()).filter(Boolean) };
      const res = await fetch("/api/insurance-issuance/letterhead", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), j = await res.json().catch(() => ({}));
      if (!res.ok) return notify.error(j.error ?? "Could not save");
      notify.success("Saved");
      router.refresh();
    } catch {
      notify.error("Could not reach the server");
    } finally {
      setBusy(false);
    }
  }
  const text = (k: keyof typeof v, label: string, max: number) => (
    <Field label={label}>{(id, d) => <input id={id} aria-describedby={d} className="input-base" maxLength={max} value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} />}</Field>
  );

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader title="Firm" />
        <CardBody className="space-y-4">
          <div className="flex flex-wrap items-center gap-4">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {shown ? <img src={shown} alt="Logo on the PDFs" className="h-16 max-w-48 object-contain" /> : null}
            <label className={buttonClass("secondary", "sm", "cursor-pointer")}>
              <Upload className="size-3.5" aria-hidden /> {shown ? "Change logo" : "Add logo"}
              <input type="file" accept="image/png,image/jpeg" className="sr-only" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
            </label>
            {logo && <Button size="sm" variant="ghost" onClick={() => setLogo("")}>Remove</Button>}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">{text("name", "Name", 120)}{text("phone", "Phone", 60)}{text("email", "Email", 120)}</div>
          {text("address", "Address", 300)}
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Our team" action={team.length < 9 ? <Button size="sm" icon={<Plus className="size-3.5" />} onClick={() => setTeam([...team, EMPTY])}>Add person</Button> : undefined} />
        {team.length > 0 && (
          <CardBody>
            <ul className="space-y-3">
              {team.map((t, i) => (
                <li key={i} className="grid gap-2 sm:grid-cols-[repeat(4,minmax(0,1fr))_auto]">
                  {COLUMNS.map(([k, label]) => <input key={k} className="input-base" aria-label={`${label}, person ${i + 1}`} placeholder={label} value={t[k]} onChange={(e) => setTeam(team.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)))} />)}
                  <button type="button" className="btn-icon hover:text-destructive" aria-label={`Remove ${t.name || `person ${i + 1}`}`} onClick={() => setTeam(team.filter((_, j) => j !== i))}><Trash2 className="size-4" /></button>
                </li>
              ))}
            </ul>
          </CardBody>
        )}
      </Card>
      <Card>
        <CardHeader title="Motor quotation" />
        <CardBody>
          <Field label="Important points" hint="One on each line.">{(id, d) => <textarea id={id} aria-describedby={d} rows={8} className="input-base" value={points} onChange={(e) => setPoints(e.target.value)} />}</Field>
        </CardBody>
        <FormActions><Button variant="primary" loading={busy} onClick={save}>Save</Button></FormActions>
      </Card>
    </div>
  );
}
