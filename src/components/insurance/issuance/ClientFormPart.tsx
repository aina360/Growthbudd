"use client";

/** The client's own form, inside "Quotation to policy": send it, read it, and settle what differs from the client's record. */

import { useState } from "react";
import { FileText, Link2, Send as SendIcon } from "lucide-react";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { confirmDialog } from "@/components/ui/ConfirmProvider";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { Field } from "@/components/ui/Field";
import { SelectField } from "@/components/ui/SelectField";
import { formatDate } from "@/lib/format";
import { FORMS } from "@/lib/insurance/issuance/forms";
import type { FormView, IssuanceView } from "@/lib/insurance/issuance/service";
import { copyLink, type Send } from "./IssuancePanel";

const STATUS: Record<FormView["status"], [string, BadgeTone]> = { ready: ["Not sent", "neutral"], sent: ["Sent", "info"], opened: ["Opened", "info"], submitted: ["Filled", "warning"], reviewed: ["Checked", "success"] };
const isDay = (s: string) => /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(s);
const read = (s: string) => (isDay(s) ? formatDate(s) : s);

export function ClientFormPart({ view, canWork, busy, send, fileUrl }: { view: IssuanceView; canWork: boolean; busy: string; send: Send; fileUrl: (id: string) => string }) {
  const [making, setMaking] = useState(false), [reading, setReading] = useState(false);
  const f = view.form, filled = f?.status === "submitted" || f?.status === "reviewed", issued = !!view.process.policy;
  if (!f && (!canWork || issued)) return null;
  const at = f && (filled ? f.submittedAt : f.status === "opened" ? f.openedAt : f.sentAt), [label, tone] = f ? STATUS[f.status] : ["", "neutral" as const];
  return (
    <section className="flex flex-wrap items-center gap-2 py-4" aria-label="Client form">
      <div className="min-w-0 flex-1 basis-52 text-sm">
        <span className="font-medium">Client form</span>{f && <> <Badge tone={f.expired && !filled ? "danger" : tone} raw>{f.expired && !filled ? "Link expired" : label}</Badge></>}
        <span className="mt-0.5 block text-xs text-muted-foreground">
          {f ? [f.label, at && formatDate(at, "dateTime"), f.conflicts.length ? `${f.conflicts.length} to check with the client's record` : ""].filter(Boolean).join(" · ") : FORMS[view.formKey]?.label}
        </span>
      </div>
      {!f && <Button size="sm" variant={view.next.step === "request" ? "primary" : "secondary"} icon={<SendIcon className="size-3.5" />} onClick={() => setMaking(true)}>Send the form</Button>}
      {f && !filled && canWork && (
        <>
          <Button size="sm" icon={<Link2 className="size-3.5" />} loading={busy === "form:link"} disabled={!!busy} onClick={async () => { const r = await send("form", { do: "link" }, { done: "Link ready" }); if (r?.url) await copyLink(r.url, "Form link"); }}>Copy link</Button>
          {view.client.email && <Button size="sm" variant="ghost" loading={busy === "form:send"} disabled={!!busy} onClick={() => void send("form", { do: "send" }, { done: `Sent to ${view.client.email}` })}>{f.sentAt ? "Send again" : "Email it"}</Button>}
          <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => setMaking(true)}>Change</Button>
        </>
      )}
      {filled && <Button size="sm" variant={f!.status === "submitted" ? "primary" : "secondary"} onClick={() => setReading(true)}>View answers</Button>}
      {making && <MakeDialog view={view} busy={!!busy} onClose={() => setMaking(false)} send={send} />}
      {reading && f && <AnswersDialog f={f} canWork={canWork} busy={busy} send={send} fileUrl={fileUrl} onClose={() => setReading(false)} />}
    </section>
  );
}

function MakeDialog({ view, busy, onClose, send }: { view: IssuanceView; busy: boolean; onClose: () => void; send: Send }) {
  const [key, setKey] = useState(view.form?.formKey ?? view.formKey), [mail, setMail] = useState(!!view.client.email);
  const groups = [...new Set(Object.values(FORMS).map((x) => x.group))];
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{view.form ? "Change the client's form" : "Send the client a form"}</DialogTitle>
          <DialogDescription>{view.form ? "The link sent before stops working." : FORMS[key]?.blurb}</DialogDescription>
        </DialogHeader>
        <div className="mt-4 space-y-4">
          <Field label="Form">
            {(id, d) => <SelectField id={id} aria-describedby={d} className="w-full" value={key} onChange={(e) => setKey(e.target.value)}>{groups.map((g) => <optgroup key={g} label={g}>{Object.entries(FORMS).filter(([, x]) => x.group === g).map(([k, x]) => <option key={k} value={k}>{x.label}</option>)}</optgroup>)}</SelectField>}
          </Field>
          {view.client.email ? <label className="flex items-center gap-2.5 text-sm"><input type="checkbox" className="size-4" checked={mail} onChange={(e) => setMail(e.target.checked)} />Email it to {view.client.email}</label>
            : <p className="text-sm text-muted-foreground">This client has no email. The link is copied for you to share.</p>}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" loading={busy} onClick={async () => {
            const r = await send("form", { do: "create", formKey: key, mail }, { done: mail ? "Form sent" : "Form ready" });
            if (!r) return;
            onClose();
            if (r.url && !mail) await copyLink(r.url, "Form link");
          }}>{mail ? "Send" : "Make the link"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AnswersDialog({ f, canWork, busy, send, fileUrl, onClose }: { f: FormView; canWork: boolean; busy: string; send: Send; fileUrl: (id: string) => string; onClose: () => void }) {
  const can = f.conflicts.filter((c) => c.map !== "pan"), [pick, setPick] = useState<string[]>([]);
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{f.label}</DialogTitle>
          <DialogDescription>Filled {formatDate(f.submittedAt, "dateTime")}</DialogDescription>
        </DialogHeader>
        <div className="mt-4 space-y-5 text-sm">
          {f.conflicts.length > 0 && (
            <section className="rounded-lg border border-warning/50 bg-warning/5 p-3">
              <h3 className="font-medium">Different from the client&apos;s record</h3>
              <ul className="mt-2 space-y-2">
                {f.conflicts.map((c) => (
                  <li key={c.map}>
                    <label className="flex items-start gap-2.5">
                      {canWork && c.map !== "pan" && <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={pick.includes(c.map)} onChange={(e) => setPick(e.target.checked ? [...pick, c.map] : pick.filter((x) => x !== c.map))} />}
                      <span className="min-w-0 break-words"><span className="font-medium">{c.label}:</span> {read(c.answer)} <span className="text-muted-foreground">(record: {c.onFile ? read(c.onFile) : "blank"})</span></span>
                    </label>
                  </li>
                ))}
              </ul>
              {canWork && can.length > 0 && <Button size="sm" className="mt-3" disabled={!pick.length || !!busy} loading={busy === "form:apply"} onClick={async () => { if (await send("form", { do: "apply", maps: pick }, { done: "Client record updated" })) setPick([]); }}>Update the client&apos;s record</Button>}
            </section>
          )}
          {f.answers.map((b) => (
            <section key={b.title}>
              <h3 className="font-semibold">{b.title}</h3>
              <dl className="mt-1.5 divide-y divide-border/60">{b.lines.map(([k, v], i) => <div key={`${k}${i}`} className="grid gap-x-4 py-1.5 sm:grid-cols-[14rem,1fr]"><dt className="text-muted-foreground">{k}</dt><dd className="min-w-0 whitespace-pre-line break-words">{v}</dd></div>)}</dl>
            </section>
          ))}
          {f.files.length > 0 && (
            <section>
              <h3 className="font-semibold">Documents</h3>
              <ul className="mt-1.5 space-y-1">{f.files.map((x) => <li key={x.id}><a href={fileUrl(x.id)} download className="inline-flex items-center gap-1.5 py-0.5 text-primary hover:underline"><FileText className="size-3.5 shrink-0" aria-hidden />{x.label}</a></li>)}</ul>
            </section>
          )}
        </div>
        {canWork && (
          <DialogFooter>
            <Button variant="ghost" loading={busy === "form:reopen"} disabled={!!busy} onClick={async () => {
              if (!(await confirmDialog({ title: "Let the client change the form?", message: "The same link opens again with their answers.", confirmLabel: "Open again" }))) return;
              const r = await send("form", { do: "reopen" }, { done: "Open for the client" });
              if (r) { onClose(); if (r.url) await copyLink(r.url, "Form link"); }
            }}>Client must change it</Button>
            {f.status === "submitted" && <Button variant="primary" loading={busy === "form:review"} disabled={!!busy} onClick={async () => { if (await send("form", { do: "review" }, { done: "Checked" })) onClose(); }}>Checked</Button>}
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
