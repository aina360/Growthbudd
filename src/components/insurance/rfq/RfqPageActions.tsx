"use client";

/** The RFQ page's buttons: what is due, a new request, and the owner's renewal setting. */

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CalendarClock, Plus, Timer } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { buttonClass } from "@/components/ui/button-class";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { Field } from "@/components/ui/Field";
import { SelectField } from "@/components/ui/SelectField";
import { notify } from "@/components/ui/Toast";
import { PdfDetails } from "./PdfDetails";

type Setting = { days: number; choices: Array<{ days: number; count: number }> };

export function RfqPageActions({ canWork, isOwner, due }: { canWork: boolean; isOwner: boolean; due?: { count: number; href: string } }) {
  const router = useRouter();
  const [setting, setSetting] = useState<Setting | null>(null);
  const [loading, setLoading] = useState(false);

  async function openSetting() {
    setLoading(true);
    const res = await fetch("/api/insurance/rfq/settings", { cache: "no-store" }).catch(() => null);
    setLoading(false);
    if (res?.ok) setSetting(await res.json()); else notify.error("Could not load the setting");
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {!!due?.count && <Link href={due.href} className={buttonClass("secondary")}><Timer className="size-4" aria-hidden /> {due.count} quote{due.count === 1 ? "" : "s"} due</Link>}
      {isOwner && <PdfDetails />}
      {isOwner && <Button icon={<CalendarClock className="size-4" />} loading={loading} onClick={openSetting}>Renewal RFQs</Button>}
      {canWork && <Link href="/dashboard/insurance/rfq/new" className={buttonClass("primary")}><Plus className="size-4" aria-hidden /> New RFQ</Link>}
      {setting && <RenewalDialog setting={setting} onClose={() => setSetting(null)} onSaved={() => { setSetting(null); router.refresh(); }} />}
    </div>
  );
}

function RenewalDialog({ setting, onClose, onSaved }: { setting: Setting; onClose: () => void; onSaved: () => void }) {
  const [days, setDays] = useState(setting.days);
  const [busy, setBusy] = useState(false);
  const count = setting.choices.find((c) => c.days === days)?.count;

  async function save() {
    setBusy(true);
    try {
      const res = await fetch("/api/insurance/rfq/settings", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ days }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) return notify.error(j.error ?? "Could not save");
      notify.success(days ? `Renewal RFQs will be raised ${days} days before expiry` : "Switched off");
      onSaved();
    } catch {
      notify.error("Could not reach the server");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Renewal RFQs</DialogTitle>
          <DialogDescription>Raised for health and general policies. Insurers are asked only when someone presses Email insurers.</DialogDescription>
        </DialogHeader>
        <div className="mt-4">
          <Field label="Raise by itself" hint={count == null ? undefined : `${count} polic${count === 1 ? "y is" : "ies are"} due in that time and will be raised today, 100 at a time.`}>
            {(id, d) => (
              <SelectField id={id} aria-describedby={d} value={String(days)} onChange={(e) => setDays(Number(e.target.value))} className="w-full">
                <option value="0">Off</option>
                {setting.choices.map((c) => <option key={c.days} value={c.days}>{c.days} days before expiry</option>)}
              </SelectField>
            )}
          </Field>
        </div>
        <DialogFooter>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} disabled={days === setting.days} onClick={save}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
