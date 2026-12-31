"use client";

/** The one dialog behind every step between the approved quote and the policy: which questions it asks depends on the step. */

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { DateField } from "@/components/ui/DateField";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { Field } from "@/components/ui/Field";
import { FileDrop } from "@/components/ui/FileDrop";
import { SelectField } from "@/components/ui/SelectField";
import { formatMoneyFull } from "@/lib/format";
import { cameBack, MEDICAL_STATUS, PAY_MODES, REJECT_REASONS, UW_STATUS } from "@/lib/insurance/issuance/core";
import type { IssuanceView } from "@/lib/insurance/issuance/service";
import { VERIFY_CHECKS } from "@/lib/opportunities/insurance-journey-data";

export type Values = Record<string, string | boolean | string[]>;
type Option = readonly [string, string];
type Ask = {
  k: string; label: string; type: "text" | "note" | "day" | "money" | "whole" | "pick" | "tick" | "ticks" | "files";
  req?: boolean; options?: readonly Option[]; hint?: string; show?: (v: Values) => boolean; many?: boolean;
};
export type StepKind = "requested" | "proposal" | "changes" | "check" | "client_change" | "link" | "extra_link" | "paid" | "extra_paid" | "medical" | "underwriting" | "answered" | "refunded" | "another_insurer" | "policy" | "reject";
type Def = { title: string; text?: string; save: string; asks: Ask[]; start: Values; send: (v: Values) => Record<string, unknown> };

const FREQUENCY: Option[] = [["annual", "Yearly"], ["semi_annual", "Half-yearly"], ["quarterly", "Quarterly"], ["monthly", "Monthly"], ["single", "One time"]];
const s = (v: Values[string] | undefined) => (typeof v === "string" ? v.trim() : "");
const money = (v: Values[string] | undefined) => { const n = Number(s(v).replace(/[^0-9.]/g, "")); return s(v) && Number.isFinite(n) ? n : null; };
const yearOn = (d: string) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCFullYear(x.getUTCFullYear() + 1); x.setUTCDate(x.getUTCDate() - 1); return x.toISOString().slice(0, 10); };
const mailAsk = (view: IssuanceView, label = "Email the client"): Ask[] => (view.client.email ? [{ k: "mail", label: `${label} (${view.client.email})`, type: "tick" }] : []);
const insurerAsk: Ask = { k: "to", label: "Insurer's email", type: "text", hint: "Leave it blank if you have told them another way." };
const paying: Ask[] = [
  { k: "amount", label: "Amount (₹)", type: "money", req: true }, { k: "on", label: "Paid on", type: "day", req: true }, { k: "mode", label: "Paid by", type: "pick", options: PAY_MODES, req: true },
  { k: "ref", label: "Reference no.", type: "text" }, { k: "files", label: "Payment proof", type: "files", many: true },
];

export function defOf(kind: StepKind, view: IssuanceView, at = 0): Def {
  const p = view.process, insurer = p.insurer || view.chosen?.insurer || "the insurer", life = view.journey === "ins_life", hasMail = !!view.client.email, trip = view.trip;
  switch (kind) {
    case "requested":
      return {
        title: `Send the request to ${insurer}`, save: "Send",
        text: view.form?.submittedAt ? "The client's answers and documents go with it." : "The client has not filled the form yet, so only the quote's details go with it.",
        asks: [insurerAsk, ...(view.documents.length ? [{ k: "documentIds", label: "Also attach", type: "ticks" as const, options: view.documents.map((d) => [d.id, d.name] as const) }] : []), { k: "note", label: "Message", type: "note" }],
        start: { to: view.insurerEmail, documentIds: [], note: "" }, send: (v) => ({ do: "requested", to: s(v.to), note: s(v.note), documentIds: v.documentIds }),
      };
    case "proposal":
      return { title: `Upload the proposal from ${insurer}`, save: "Upload", asks: [{ k: "files", label: "Proposal", type: "files", req: true }], start: {}, send: () => ({ do: "proposal" }) };
    case "changes":
      return {
        title: "Ask the insurer for a correction", save: "Save", asks: [{ k: "note", label: "What to correct", type: "note", req: true }, insurerAsk],
        start: { note: p.check?.ok === false ? p.check.note ?? "" : "", to: view.insurerEmail }, send: (v) => ({ do: "changes", note: s(v.note), to: s(v.to) }),
      };
    case "check":
      return {
        title: "Ask the client to check the proposal", text: hasMail ? "The proposal goes as an attachment, with a link to confirm it." : "This client has no email. Copy the link and share it another way.", save: hasMail ? "Send" : "Make the link",
        asks: mailAsk(view), start: { mail: hasMail }, send: (v) => ({ do: "check", mail: v.mail === true }),
      };
    case "client_change":
      return { title: "Client wants a correction", save: "Save", asks: [{ k: "note", label: "What to correct", type: "note", req: true }], start: { note: "" }, send: (v) => ({ do: "check_answer", ok: false, note: s(v.note) }) };
    case "link":
    case "extra_link": {
      const extra = kind === "extra_link", now = extra ? p.uw.extraLink : p.link;
      return {
        title: extra ? "Link for the extra premium" : "Payment link", save: "Save", asks: [{ k: "url", label: "Link from the insurer", type: "text", hint: `Leave it blank if ${insurer} sends it to the client.` }, { k: "dueOn", label: "Pay by", type: "day" }, ...mailAsk(view)],
        start: { url: now?.url || (extra ? "" : view.paymentLink), dueOn: now?.dueOn ?? "", mail: hasMail }, send: (v) => ({ do: "link", ...(extra ? { extra: true } : {}), url: s(v.url) || null, dueOn: s(v.dueOn) || null, mail: v.mail === true }),
      };
    }
    case "paid":
    case "extra_paid": {
      const extra = kind === "extra_paid", amount = extra ? p.uw.extra : view.chosen?.premium;
      return {
        title: extra ? "Extra premium paid" : "Payment done", save: "Save", asks: [...paying, { ...insurerAsk, label: `Tell ${insurer} (email)`, hint: "The proof goes with it. Leave it blank if they know." }, ...mailAsk(view, "Thank the client")],
        start: { amount: amount ? String(amount) : "", on: view.today, mode: "online", ref: "", to: view.insurerEmail, mail: false },
        send: (v) => ({ do: "paid", ...(extra ? { extra: true } : {}), amount: money(v.amount), on: s(v.on), mode: s(v.mode), ref: s(v.ref) || null, to: s(v.to), mail: v.mail === true }),
      };
    }
    case "medical":
      return {
        title: "Medical check", save: "Save",
        asks: [
          { k: "status", label: "Status", type: "pick", options: [...MEDICAL_STATUS, ["none", "Not needed"]], req: true }, { k: "on", label: "Date", type: "day", show: (v) => v.status === "scheduled" || v.status === "done" },
          { k: "note", label: "Place, tests or notes", type: "note", show: (v) => v.status !== "none" }, { k: "files", label: "Report", type: "files", many: true, show: (v) => v.status === "done" },
          ...mailAsk(view).map((x): Ask => ({ ...x, show: (v) => v.status === "scheduled" })),
        ],
        start: { status: p.medical.status, on: p.medical.on, note: p.medical.note, mail: false },
        send: (v) => (v.status === "none" ? { do: "medical", need: false, status: "pending" } : { do: "medical", need: true, status: v.status, on: s(v.on) || null, note: s(v.note), mail: v.mail === true && v.status === "scheduled" }),
      };
    case "underwriting": {
      const told = ["query", "conditions", "postponed"];
      return {
        title: `What did ${insurer} say?`, save: "Save",
        asks: [
          { k: "status", label: "Decision", type: "pick", options: [...UW_STATUS, ...(p.uw.status === "" || p.uw.status === "with" ? [["none", "No underwriting needed"] as const] : [])], req: true },
          { k: "note", label: "What they said", type: "note", show: (v) => v.status !== "none" && v.status !== "with" && v.status !== "accepted" },
          { k: "extra", label: "Extra premium (₹)", type: "money", show: (v) => v.status === "conditions" }, { k: "again", label: "Submit again on", type: "day", show: (v) => v.status === "postponed" },
          ...(p.paid && !cameBack(p) ? [
            { k: "refund", label: "Refund due (₹)", type: "money" as const, show: (v: Values) => v.status === "rejected" },
            { k: "sentBack", label: "Refund due (₹)", type: "money" as const, hint: "Leave it blank if the insurer keeps the premium.", show: (v: Values) => v.status === "postponed" },
          ] : []),
          ...mailAsk(view).map((x): Ask => ({ ...x, show: (v) => told.includes(s(v.status)) })),
        ],
        start: { status: p.uw.status && p.uw.status !== "rejected" ? p.uw.status : "with", note: p.uw.note, extra: p.uw.extra ? String(p.uw.extra) : "", again: p.uw.again, refund: p.paid ? String(p.paid.amount) : "", sentBack: String(p.refunds.find((r) => r.postponed && !r.on && r.insurer === p.insurer)?.amount ?? ""), mail: false },
        send: (v) => (v.status === "none" ? { do: "uw_off" } : {
          do: "underwriting", status: v.status, note: s(v.note), mail: v.mail === true && told.includes(s(v.status)),
          ...(v.status === "conditions" ? { extra: money(v.extra) } : {}), ...(v.status === "postponed" ? { again: s(v.again) || null, refund: money(v.sentBack) } : {}), ...(v.status === "rejected" ? { refund: money(v.refund) } : {}),
        }),
      };
    }
    case "answered":
      return { title: "Query answered", save: "Save", asks: [{ k: "note", label: "What was sent", type: "note" }], start: { note: "" }, send: (v) => ({ do: "answered", note: s(v.note) }) };
    case "refunded": {
      const r = p.refunds[at];
      return {
        title: `Refund from ${r?.insurer ?? insurer}`, save: "Save", asks: [{ k: "amount", label: "Amount (₹)", type: "money", req: true }, { k: "on", label: "Received on", type: "day", req: true }, { k: "ref", label: "Reference no.", type: "text" }, ...mailAsk(view)],
        start: { amount: r ? String(r.amount) : "", on: view.today, ref: "", mail: false }, send: (v) => ({ do: "refunded", index: at, amount: money(v.amount), on: s(v.on), ref: s(v.ref) || null, mail: v.mail === true }),
      };
    }
    case "another_insurer":
      return { title: "Which insurer now?", save: "Start again", asks: [{ k: "insurer", label: "Insurer", type: "pick", options: view.others.map((o) => [o, o] as const), req: true }], start: { insurer: view.others[0] ?? "" }, send: (v) => ({ do: "another_insurer", insurer: v.insurer }) };
    case "policy":
      return {
        title: "Policy received", save: "Save",
        asks: [
          { k: "files", label: "Policy copy", type: "files", req: true }, { k: "no", label: "Policy no.", type: "text", req: true }, { k: "startOn", label: "Starts on", type: "day", req: true }, { k: "renewalOn", label: life ? "Next premium on" : trip && !trip.renews ? "Cover ends on" : "Renewal on", type: "day" },
          { k: "premium", label: "Premium (₹)", type: "money", req: true }, { k: "sumAssured", label: "Sum insured (₹)", type: "money" },
          ...(life ? [{ k: "frequency", label: "Premium paid", type: "pick" as const, options: FREQUENCY }, { k: "termYears", label: "Policy term (years)", type: "whole" as const }, { k: "payTermYears", label: "Premium paid for (years)", type: "whole" as const }, { k: "maturityOn", label: "Matures on", type: "day" as const }]
            : [{ k: "checks", label: "Checked against the proposal", type: "ticks" as const, options: VERIFY_CHECKS, req: true }]),
          ...mailAsk(view, "Email it to the client"),
        ],
        start: { no: "", startOn: trip?.from || view.today, renewalOn: life ? "" : trip && !trip.renews ? trip.to : yearOn(trip?.from || view.today), premium: view.chosen?.premium ? String(view.chosen.premium) : "", sumAssured: view.chosen?.sumInsured ? String(view.chosen.sumInsured) : "", frequency: "annual", termYears: "", payTermYears: "", maturityOn: "", checks: [], mail: hasMail },
        send: (v) => ({
          do: "policy", no: s(v.no), startOn: s(v.startOn), renewalOn: s(v.renewalOn) || null, premium: money(v.premium), sumAssured: money(v.sumAssured), checks: v.checks ?? [], mail: v.mail === true,
          ...(life ? { frequency: s(v.frequency), termYears: money(v.termYears), payTermYears: money(v.payTermYears), maturityOn: s(v.maturityOn) || null } : {}),
        }),
      };
    case "reject":
      return { title: "Why did the client say no?", save: "Save", asks: [{ k: "reason", label: "Reason", type: "pick", options: REJECT_REASONS.map((r) => [r, r] as const), req: true }], start: { reason: "" }, send: (v) => ({ do: "reject", reason: s(v.reason) }) };
  }
}

const empty = (a: Ask, v: Values, files: File[]) => (a.type === "files" ? !files.length : a.type === "ticks" ? (v[a.k] as string[] | undefined ?? []).length < (a.options?.length ?? 0) : !s(v[a.k]));

export function StepDialog({ kind, view, at, busy, onClose, onSend }: { kind: StepKind; view: IssuanceView; at?: number; busy: boolean; onClose: () => void; onSend: (body: Record<string, unknown>, files: File[]) => void }) {
  const [def] = useState(() => defOf(kind, view, at));
  const [v, setV] = useState<Values>(def.start);
  const [files, setFiles] = useState<File[]>([]);
  const [tried, setTried] = useState(false);
  const set = (k: string, x: Values[string]) => setV((now) => ({ ...now, [k]: x, ...(k === "startOn" && kind === "policy" && view.journey === "ins_general" && view.trip?.renews !== false && typeof x === "string" && x ? { renewalOn: yearOn(x) } : {}) }));
  const asks = def.asks.filter((a) => !a.show || a.show(v)), missing = asks.filter((a) => a.req && empty(a, v, files));
  const wide = (a: Ask) => a.type === "note" || a.type === "ticks" || a.type === "files" || a.type === "tick" || a.k === "to" || a.k === "url" || asks.length < 3;
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className={asks.length > 5 ? "max-w-2xl" : undefined}>
        <DialogHeader>
          <DialogTitle>{def.title}</DialogTitle>
          <DialogDescription className={def.text ? undefined : "sr-only"}>{def.text ?? def.title}</DialogDescription>
        </DialogHeader>
        <form noValidate onSubmit={(e) => { e.preventDefault(); if (missing.length) setTried(true); else onSend(def.send(v), files); }}>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            {asks.map((a) => {
              const error = tried && missing.includes(a) ? (a.type === "files" ? "Choose the file" : a.type === "pick" || a.type === "day" ? "Pick one" : a.type === "ticks" ? "Check each one" : "Required") : null, cls = wide(a) ? "sm:col-span-2" : undefined;
              if (a.type === "tick") return <label key={a.k} className="flex items-center gap-2.5 text-sm sm:col-span-2"><input type="checkbox" className="size-4" checked={v[a.k] === true} onChange={(e) => set(a.k, e.target.checked)} />{a.label}</label>;
              if (a.type === "ticks") {
                const on = (v[a.k] as string[]) ?? [];
                return (
                  <fieldset key={a.k} className="sm:col-span-2">
                    <legend className="text-sm font-medium">{a.label}{a.req && <span className="ml-0.5 text-destructive" aria-hidden>*</span>}</legend>
                    <div className="mt-1.5 max-h-44 space-y-1.5 overflow-y-auto">
                      {a.options!.map(([k, l]) => <label key={k} className="flex items-start gap-2.5 text-sm"><input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={on.includes(k)} onChange={(e) => set(a.k, e.target.checked ? [...on, k] : on.filter((x) => x !== k))} /><span className="min-w-0 break-words">{l}</span></label>)}
                    </div>
                    {error && <p role="alert" className="mt-1 text-xs text-destructive">{error}</p>}
                  </fieldset>
                );
              }
              return (
                <Field key={a.k} label={a.label} required={a.req} hint={a.hint} error={error} className={cls}>
                  {(id, d) => a.type === "files" ? (
                    <FileDrop><input id={id} aria-describedby={d} type="file" multiple={a.many} accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.xls,.xlsx" className="input-base w-full" onChange={(e) => setFiles(Array.from(e.target.files ?? []))} /></FileDrop>
                  ) : a.type === "note" ? <textarea id={id} aria-describedby={d} rows={3} className="input-base w-full" value={s(v[a.k]) ? String(v[a.k]) : String(v[a.k] ?? "")} onChange={(e) => set(a.k, e.target.value)} />
                    : a.type === "day" ? <DateField id={id} aria-describedby={d} value={String(v[a.k] ?? "")} onChange={(e) => set(a.k, e.target.value)} />
                    : a.type === "pick" ? <SelectField id={id} aria-describedby={d} className="w-full" value={String(v[a.k] ?? "")} onChange={(e) => set(a.k, e.target.value)}>{!s(v[a.k]) && <option value="">Pick one</option>}{a.options!.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</SelectField>
                    : <><input id={id} aria-describedby={d} className="input-base w-full" inputMode={a.type === "money" ? "decimal" : a.type === "whole" ? "numeric" : undefined} value={String(v[a.k] ?? "")} onChange={(e) => set(a.k, e.target.value)} />{a.type === "money" && money(v[a.k]) ? <span className="text-xs tabular-nums text-muted-foreground">{formatMoneyFull(money(v[a.k]))}</span> : null}</>}
                </Field>
              );
            })}
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
            <Button type="submit" variant="primary" loading={busy}>{def.save}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
