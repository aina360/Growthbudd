"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Bell, Mail } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader } from "@/components/ui/Card";
import { FormActions } from "@/components/ui/FormActions";
import { SelectField } from "@/components/ui/SelectField";
import { notify } from "@/components/ui/Toast";
import { useConfirm } from "@/components/ui/ConfirmProvider";
import { formatDate } from "@/lib/format";
import type { MailItem, MailSettings } from "@/lib/insurance/mails/core";
import type { MailPerson, MailState } from "@/lib/insurance/mails/service";

type Item = MailItem & MailState;

export function InsuranceMailsForm({ groups, people, settings, alsoBy }: {
  groups: Array<{ title: string; items: Item[] }>; people: MailPerson[]; settings: MailSettings;
  /** An automation that also mails clients before a premium is due. */
  alsoBy: string | null;
}) {
  const router = useRouter();
  const confirm = useConfirm();
  const [busy, setBusy] = useState<string | null>(null);
  const [form, setForm] = useState({ personalSender: settings.personalSender ?? "", commercialSender: settings.commercialSender ?? "", copyTo: settings.copyTo ?? "" });

  async function put(id: string, body: unknown, done?: string): Promise<{ templateId?: string | null } | null> {
    setBusy(id);
    try {
      const res = await fetch("/api/insurance/mails", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error ?? "Could not save");
      if (done) notify.success(done);
      return j;
    } catch (e) {
      notify.error(e instanceof Error ? e.message : "Could not save");
      return null;
    } finally {
      setBusy(null);
    }
  }

  async function toggle(m: Item) {
    if (!m.on && m.kind === "mail" && !(await confirm({ title: `Switch on "${m.label}"?`, message: `${m.to === "insurer" ? "Insurers" : "Clients"} get this mail from now on. Nothing is sent for older records.`, confirmLabel: "Switch on" }))) return;
    if (await put(m.key, { key: m.key, on: !m.on }, `${m.label} is ${m.on ? "off" : "on"}.`)) router.refresh();
  }
  async function wording(m: Item) {
    const id = m.templateId ?? (await put(`${m.key}:wording`, { key: m.key, wording: true }))?.templateId;
    if (id) router.push(`/dashboard/templates/${id}`);
  }
  async function save() {
    const v = { personalSender: form.personalSender || null, commercialSender: form.commercialSender || null, copyTo: form.copyTo };
    if (await put("settings", { settings: v }, "Saved.")) router.refresh();
  }

  const options = [{ value: "", label: "The person looking after the policy" }, ...people.map((p) => ({ value: p.id, label: p.mailbox ? `${p.name} (${p.email})` : `${p.name} (no mailbox connected)` }))];
  const dirty = form.personalSender !== (settings.personalSender ?? "") || form.commercialSender !== (settings.commercialSender ?? "") || form.copyTo.trim() !== (settings.copyTo ?? "");

  return (
    <>
      <Card>
        <CardHeader title="Sender" />
        <div className="grid gap-4 px-5 pb-5 sm:grid-cols-3">
          {(["personalSender", "commercialSender"] as const).map((k) => (
            <div key={k} className="space-y-1.5">
              <label htmlFor={k} className="text-sm font-medium">{k === "personalSender" ? "Personal Lines" : "Commercial Lines"}</label>
              <SelectField id={k} value={form[k]} options={options} searchable onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
            </div>
          ))}
          <div className="space-y-1.5">
            <label htmlFor="copyTo" className="text-sm font-medium">Office copy (CC)</label>
            <input id="copyTo" type="email" className="input-base w-full" value={form.copyTo} onChange={(e) => setForm({ ...form, copyTo: e.target.value })} />
          </div>
        </div>
        {dirty && <FormActions className="px-5 pb-5"><Button variant="primary" onClick={save} loading={busy === "settings"}>Save</Button></FormActions>}
      </Card>

      {groups.map((g) => (
        <Card key={g.title}>
          <CardHeader title={g.title} />
          <ul className="divide-y divide-border px-5 pb-2">
            {g.items.map((m) => (
              <li key={m.key} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-4">
                {m.kind === "mail" ? <Mail className="size-4 shrink-0 text-muted-foreground" aria-label={`Email to the ${m.to ?? "client"}`} /> : <Bell className="size-4 shrink-0 text-muted-foreground" aria-label="Alert to the team member" />}
                <div className="min-w-0 flex-1 text-sm">
                  <div className="font-medium">{m.label}</div>
                  <div className="text-muted-foreground">{m.when} · {m.kind === "mail" ? `to the ${m.to ?? "client"}` : "to the team member"}</div>
                  {m.on && m.since && <div className="text-xs text-muted-foreground">On since {formatDate(m.since)}{m.by ? `, ${m.by}` : ""}</div>}
                  {(m.sent > 0 || m.notSent > 0) && (
                    <div className="text-xs text-muted-foreground">
                      Last 30 days: {m.sent} sent{m.notSent > 0 && <span className="text-destructive">, {m.notSent} not sent{m.reason ? ` (${m.reason})` : ""}</span>}
                    </div>
                  )}
                  {m.key === "ins_renewal_due" && alsoBy && <div className="text-xs text-destructive">The automation &quot;{alsoBy}&quot; also writes to clients about renewals.</div>}
                </div>
                {m.kind === "mail" && <Button variant="ghost" size="sm" className="max-sm:order-last max-sm:w-full max-sm:justify-start max-sm:pl-8" onClick={() => wording(m)} loading={busy === `${m.key}:wording`}>Edit wording</Button>}
                <button
                  type="button" role="switch" aria-checked={m.on} aria-label={m.label} disabled={busy !== null} onClick={() => toggle(m)}
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${m.on ? "bg-primary" : "bg-secondary"}`}
                >
                  <span className={`inline-block size-5 rounded-full bg-white shadow transition-transform ${m.on ? "translate-x-5" : "translate-x-0.5"}`} />
                </button>
              </li>
            ))}
          </ul>
        </Card>
      ))}
    </>
  );
}
