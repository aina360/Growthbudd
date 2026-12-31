"use client";

/**
 * "Quotation to policy" on an insurance opportunity (flag "insuranceIssuance",
 * lib/insurance/issuance): the quotation's version, the client's form, and the
 * steps with the insurer until the policy is with the client.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronDown, Copy, FileText, MoreHorizontal } from "lucide-react";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { confirmDialog } from "@/components/ui/ConfirmProvider";
import { notify } from "@/components/ui/Toast";
import { formatDate, formatMoneyFull } from "@/lib/format";
import { cameBack, isPaid, PARTY, PAY_MODES, proposalSettled, type Facts } from "@/lib/insurance/issuance/core";
import type { IssuanceView } from "@/lib/insurance/issuance/service";
import { cn } from "@/lib/utils";
import { ClientFormPart } from "./ClientFormPart";
import { StepDialog, type StepKind } from "./StepDialog";

export type Send = (on: "step" | "form" | "quotation", body: Record<string, unknown>, opts?: { files?: File[]; done?: string }) => Promise<{ url?: string } | null>;
type Todo = { label: string; kind?: StepKind; at?: number; body?: Record<string, unknown>; ask?: string; done?: string };

export async function copyLink(url: string, what: string): Promise<void> {
  try { await navigator.clipboard.writeText(url); notify.success(`${what} copied`); } catch { window.open(url, "_blank", "noopener"); }
}

/** What can be done now: the first is the next step, the rest are behind the menu. */
export function todosOf(view: IssuanceView): Todo[] {
  const p = view.process, n = view.next, done = (k: string) => view.steps.find((x) => x.key === k)?.state === "done", f: Facts = { open: view.open, proposalDone: done("proposal"), paidDone: done("payment"), policyDone: done("policy"), sentDone: false };
  const settled = proposalSettled(p, f), paid = isPaid(p, f), hasProposal = p.proposals.length > 0, declined = p.uw.status === "rejected", out: Todo[] = [];
  const refunds: Todo[] = p.refunds.flatMap((r, at) => (r.on ? [] : [{ label: `Refund from ${r.insurer}`, kind: "refunded" as const, at }]));
  if (!view.open) return refunds;
  if (p.policy) return [...(p.policy.mailedAt ? [] : [{ label: "Email the policy", body: { do: "policy_sent", mail: true }, ask: `Email the policy to ${view.client.email ?? "the client"}?`, done: "Policy sent" }]), ...(p.policy.mailedAt ? [] : [{ label: "Given to the client another way", body: { do: "policy_sent", mail: false } }]), ...refunds].filter((t) => t.label !== "Email the policy" || view.client.email);
  if (!n.step) return refunds;
  if (declined) {
    if (view.others.length) out.push({ label: "Pick another insurer", kind: "another_insurer" });
    return [...out, ...refunds, { label: "Declined by mistake", body: { do: "undo_decline" }, ask: `Is it still with ${p.insurer}?` }];
  }
  if (p.uw.status === "postponed") return [{ label: "Submitted again", body: { do: "resubmit" }, ...(cameBack(p) ? { ask: "The premium came back, so the client pays it again. Submitted again?" } : {}) }, { label: "Insurer's answer", kind: "underwriting" }, ...refunds];
  if (!settled) {
    const checking = p.check && !p.check.answeredAt && p.check.v === p.proposals.at(-1)?.v, asked = n.on === "insurer";
    if (n.step === "request") out.push({ label: "Send the request", kind: "requested" });
    if (hasProposal && !asked) {
      if (checking) out.push({ label: "Client confirmed", body: { do: "check_answer", ok: true } }, { label: "Client wants a correction", kind: "client_change" });
      if (p.check?.ok === false) out.push({ label: "Ask for the correction", kind: "changes" });
      out.push({ label: checking ? "Send to the client again" : "Send to the client to check", kind: "check" }, { label: "Proposal is final", body: { do: "final" }, ask: "Is the proposal correct in every detail?" });
      if (p.check?.ok !== false) out.push({ label: "Ask for a correction", kind: "changes" });
    }
    out.push({ label: hasProposal ? "Upload the new proposal" : "Upload the proposal", kind: "proposal" });
    if (n.step !== "request") out.push({ label: "Send the request again", kind: "requested" });
    if (!hasProposal) out.push({ label: "No proposal needed", body: { do: "no_proposal" }, ask: "Go straight to the payment?" });
    return [...out, ...refunds];
  }
  if (!paid) {
    out.push(...(p.link ? [{ label: "Payment done", kind: "paid" as const }, { label: "Change the payment link", kind: "link" as const }] : [{ label: "Payment link", kind: "link" as const }, { label: "Payment done", kind: "paid" as const }]));
    out.push(p.noProposal ? { label: "A proposal is needed", body: { do: "need_proposal" } } : { label: "Upload a new proposal", kind: "proposal" });
    return [...out, ...refunds];
  }
  const policy: Todo = { label: "Policy received", kind: "policy" }, answer: Todo = { label: "Insurer's answer", kind: "underwriting" }, medical: Todo = { label: p.medical.need ? "Medical check" : "Medical needed", kind: "medical" };
  if (p.uw.status === "query") out.push({ label: "Query answered", kind: "answered" });
  else if (p.uw.status === "conditions" && !p.uw.agreedAt) out.push({ label: "Client accepted", body: { do: "agreed" }, ask: "Has the client accepted the insurer's terms?" });
  else if (p.uw.status === "conditions" && p.uw.extra && !p.uw.extraPaid) out.push(...(p.uw.extraLink ? [{ label: "Extra premium paid", kind: "extra_paid" as const }, { label: "Change the extra premium link", kind: "extra_link" as const }] : [{ label: "Extra premium link", kind: "extra_link" as const }, { label: "Extra premium paid", kind: "extra_paid" as const }]));
  else if (n.step === "medical") out.push(medical);
  else if (n.step === "underwriting") out.push(answer);
  for (const t of [policy, answer, medical]) if (!out.some((x) => x.kind === t.kind)) out.push(t);
  return [...out, ...refunds];
}

const QUOTE: Record<NonNullable<IssuanceView["quotation"]>["status"], [string, BadgeTone]> = {
  draft: ["Not sent", "neutral"], client: ["With client", "info"], expired: ["Expired", "danger"], rejected: ["Client said no", "danger"], approved: ["Client approved", "success"],
};

export function IssuancePanel({ opportunityId, stage, canWork }: { opportunityId: string; /** Read again when the journey moves. */ stage: string; canWork: boolean }) {
  const router = useRouter(), url = `/api/opportunities/${opportunityId}/issuance`;
  const [view, setView] = useState<IssuanceView | null>(null);
  const [busy, setBusy] = useState("");
  const [doing, setDoing] = useState<{ kind: StepKind; at?: number } | null>(null);
  const load = useCallback(async () => {
    const r = await fetch(url).catch(() => null);
    if (r?.ok) setView((await r.json()).view);
  }, [url]);
  useEffect(() => { void load(); }, [load, stage]);

  const send: Send = async (on, body, { files = [], done } = {}) => {
    setBusy(`${on}:${body.do}`);
    try {
      const payload = JSON.stringify({ on, ...body });
      let init: RequestInit = { method: "POST", headers: { "content-type": "application/json" }, body: payload };
      if (files.length) {
        const form = new FormData();
        form.set("data", payload);
        for (const f of files) form.append("files", f);
        init = { method: "POST", body: form };
      }
      const res = await fetch(url, init), j = await res.json().catch(() => ({}));
      if (!res.ok) { notify.error(j.error ?? "Could not save"); return null; }
      setView(j.view);
      const warnings = (j.warnings ?? []) as string[];
      if (warnings.length) notify.error(`Saved. ${warnings.join(" ")}`);
      else notify.success(done ?? "Saved");
      router.refresh();
      return j;
    } catch {
      notify.error("Could not reach the server");
      return null;
    } finally {
      setBusy("");
    }
  };

  if (!view || (!view.quotation && !view.approved)) return null;
  const { next } = view, todos = canWork && view.approved ? todosOf(view) : [];
  const run = async (t: Todo) => {
    if (t.kind) return setDoing({ kind: t.kind, at: t.at });
    if (t.ask && !(await confirmDialog({ title: t.label, message: t.ask, confirmLabel: "Yes" }))) return;
    await send("step", t.body!, { done: t.done });
  };
  const [main, ...more] = todos;
  return (
    <Card>
      <CardHeader title="Quotation to policy" action={next.on ? <Badge tone={next.on === "us" ? "warning" : "info"} raw>{PARTY[next.on]}</Badge> : undefined} />
      <CardBody>
        <div className="divide-y divide-border/60">
          {view.quotation && <Quotation view={view} q={view.quotation} canWork={canWork} busy={busy} send={send} reject={() => setDoing({ kind: "reject" })} />}
          {view.approved && <ClientFormPart view={view} canWork={canWork && view.open} busy={busy} send={send} fileUrl={(d) => `${url}/files/${d}`} />}
          {view.approved && (
            <section className="py-4 last:pb-0" aria-label="Steps">
              <ol className="flex flex-wrap gap-x-1.5 gap-y-2">
                {view.steps.map((x) => (
                  <li key={x.key} aria-current={x.state === "now" ? "step" : undefined} className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium", x.state === "now" ? "bg-primary text-primary-foreground" : x.state === "done" ? "bg-success/10 text-success" : "bg-secondary text-muted-foreground")}>
                    {x.state === "done" && <Check className="size-3" aria-hidden />}{x.label}
                  </li>
                ))}
              </ol>
              {(next.text || main) && (
                <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg bg-secondary/60 px-3 py-2.5">
                  <div className="min-w-0 flex-1 basis-52 text-sm">
                    <span className="font-medium">{next.text || "Refund still due"}</span>
                    {next.since && <span className="block text-xs text-muted-foreground">Since {formatDate(next.since)}</span>}
                  </div>
                  {main && <Button size="sm" variant="primary" loading={!!main.body && busy === `step:${main.body.do}`} disabled={!!busy} onClick={() => void run(main)}>{main.label}</Button>}
                  {more.length > 0 && <More items={more} run={(t) => void run(t)} disabled={!!busy} />}
                </div>
              )}
              <OnRecord view={view} />
              {view.files.length > 0 && (
                <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-sm">
                  {view.files.map((x) => <li key={x.id}><a href={`${url}/files/${x.id}`} className="inline-flex items-center gap-1.5 py-0.5 text-primary hover:underline" download><FileText className="size-3.5" aria-hidden />{x.what}</a></li>)}
                </ul>
              )}
            </section>
          )}
          {view.process.log.length > 0 && (
            <details className="group py-3 last:pb-0">
              <summary className="flex cursor-pointer list-none items-center gap-1.5 text-sm font-medium"><ChevronDown className="size-4 transition-transform group-open:rotate-180" aria-hidden /> Activity</summary>
              <ol className="mt-2 space-y-1.5 text-sm">
                {[...view.process.log].reverse().map((l, i) => <li key={`${l.at}-${i}`}><span className="break-words">{l.text}</span><span className="block text-xs text-muted-foreground">{formatDate(l.at, "dateTime")}{l.by && ` · ${l.by}`}</span></li>)}
              </ol>
            </details>
          )}
        </div>
      </CardBody>
      {doing && (
        <StepDialog kind={doing.kind} at={doing.at} view={view} busy={!!busy} onClose={() => setDoing(null)} onSend={async (body, files) => {
          const r = await send(doing.kind === "reject" ? "quotation" : "step", body, { files });
          if (!r) return;
          setDoing(null);
          if (r.url && body.mail !== true) await copyLink(r.url, "Link for the client");
        }} />
      )}
    </Card>
  );
}

function Quotation({ view, q, canWork, busy, send, reject }: { view: IssuanceView; q: NonNullable<IssuanceView["quotation"]>; canWork: boolean; busy: string; send: Send; reject: () => void }) {
  const [label, tone] = QUOTE[q.status], open = canWork && view.open;
  const facts = [view.chosen && view.approved ? [view.chosen.insurer, view.chosen.plan, view.chosen.premium && formatMoneyFull(view.chosen.premium)].filter(Boolean).join(", ") : "", q.reason, q.sharedOn && `Sent ${formatDate(q.sharedOn)}`, !view.approved && q.validTill && `Valid until ${formatDate(q.validTill)}`].filter(Boolean);
  return (
    <section className="flex flex-wrap items-center gap-2 pb-4" aria-label="Quotation">
      <div className="min-w-0 flex-1 basis-52 text-sm">
        <span className="font-medium">Quotation v{q.version}</span> <Badge tone={tone} raw>{label}</Badge>
        {facts.length > 0 && <span className="mt-0.5 block text-xs text-muted-foreground">{facts.join(" · ")}</span>}
      </div>
      {open && (q.status === "rejected" || q.status === "expired") && <Button size="sm" loading={busy === "quotation:reopen"} disabled={!!busy} onClick={() => void send("quotation", { do: "reopen" }, { done: "Open for 7 more days" })}>Open again</Button>}
      {open && q.status === "client" && q.validTill && <Button size="sm" variant="ghost" loading={busy === "quotation:extend"} disabled={!!busy} onClick={() => void send("quotation", { do: "extend" }, { done: "Extended by 7 days" })}>Extend</Button>}
      {open && (q.status === "client" || q.status === "expired") && <Button size="sm" variant="ghost" disabled={!!busy} onClick={reject}>Client said no</Button>}
      {open && q.canRevise && q.status !== "draft" && (
        <Button size="sm" variant="ghost" loading={busy === "quotation:revise"} disabled={!!busy} onClick={async () => {
          if (await confirmDialog({ title: `Start version ${q.version + 1}?`, message: view.approved ? "The client's choice is cleared and the opportunity goes back to the Quotation step. This version is kept." : "This version is kept. The new one is sent to the client again.", confirmLabel: "Revise" })) await send("quotation", { do: "revise" }, { done: "Change the quotes and send them again" });
        }}>Revise</Button>
      )}
      {q.earlier.length > 0 && (
        <details className="group w-full text-sm">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 text-xs font-medium text-muted-foreground"><ChevronDown className="size-3.5 transition-transform group-open:rotate-180" aria-hidden /> Earlier versions ({q.earlier.length})</summary>
          <ul className="mt-2 space-y-2">
            {q.earlier.map((v) => (
              <li key={v.version} className="rounded-lg bg-secondary/60 px-3 py-2">
                <span className="font-medium">v{v.version}</span> <span className="text-xs text-muted-foreground">{[v.reason && `Client said no: ${v.reason}`, `replaced ${formatDate(v.at)}`].filter(Boolean).join(" · ")}</span>
                {v.quotes.map((x) => <span key={x.insurer} className="flex justify-between gap-3 text-xs"><span className="min-w-0 truncate">{[x.insurer, x.plan].filter(Boolean).join(", ")}</span><span className="tabular-nums">{x.premium ? formatMoneyFull(x.premium) : ""}</span></span>)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

/** What is on record and matters for the next step. */
function OnRecord({ view }: { view: IssuanceView }) {
  const p = view.process, rows: Array<[string, React.ReactNode]> = [];
  if (p.check?.ok === false && p.check.note) rows.push(["Client asked to correct", p.check.note]);
  if (p.link?.url && !p.paid) rows.push(["Payment link", <button key="l" type="button" className="inline-flex items-center gap-1.5 text-primary hover:underline" onClick={() => void copyLink(p.link!.url, "Payment link")}><Copy className="size-3.5" aria-hidden /> Copy</button>]);
  if (p.link?.dueOn && !p.paid) rows.push(["Pay by", formatDate(p.link.dueOn)]);
  if (p.paid) rows.push(["Paid", [formatMoneyFull(p.paid.amount), formatDate(p.paid.on), PAY_MODES.find(([k]) => k === p.paid!.mode)?.[1], p.paid.ref].filter(Boolean).join(", ")]);
  if (p.uw.note && ["query", "conditions", "rejected", "postponed"].includes(p.uw.status)) rows.push([p.uw.status === "rejected" ? `${p.insurer} declined` : p.uw.status === "query" ? "Insurer asked" : p.uw.status === "conditions" ? "Insurer's terms" : "Postponed", p.uw.note]);
  if (p.uw.extra) rows.push(["Extra premium", `${formatMoneyFull(p.uw.extra)}${p.uw.extraPaid ? `, paid ${formatDate(p.uw.extraPaid.on)}` : ""}`]);
  if (p.uw.extraLink?.url && !p.uw.extraPaid) rows.push(["Extra premium link", <button key="x" type="button" className="inline-flex items-center gap-1.5 text-primary hover:underline" onClick={() => void copyLink(p.uw.extraLink!.url, "Extra premium link")}><Copy className="size-3.5" aria-hidden /> Copy</button>]);
  for (const r of p.rejections.filter((x) => x.insurer !== p.insurer)) rows.push([`${r.insurer} declined`, r.reason]);
  for (const r of p.refunds) rows.push([`Refund from ${r.insurer}`, r.on ? `${formatMoneyFull(r.amount)}, received ${formatDate(r.on)}` : `${formatMoneyFull(r.amount)} due`]);
  if (view.trip && !p.policy) rows.push(["Travel", [view.trip.where, view.trip.from && formatDate(view.trip.from), view.trip.to && `to ${formatDate(view.trip.to)}`].filter(Boolean).join(", ")]);
  if (p.policy) rows.push(["Policy", <a key="p" href={`/dashboard/insurance/${p.policy.id}`} className="text-primary hover:underline">{p.policy.no}</a>]);
  if (!rows.length) return null;
  return (
    <dl className="mt-3 grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
      {rows.map(([k, x], i) => <div key={`${k}${i}`} className="flex min-w-0 gap-2"><dt className="shrink-0 text-muted-foreground">{k}</dt><dd className="min-w-0 break-words">{x}</dd></div>)}
    </dl>
  );
}

function More({ items, run, disabled }: { items: Todo[]; run: (t: Todo) => void; disabled: boolean }) {
  const [open, setOpen] = useState(false), box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const out = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); }, esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", out); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", out); document.removeEventListener("keydown", esc); };
  }, [open]);
  return (
    <div className="relative" ref={box}>
      <button type="button" className="btn-icon" aria-haspopup="menu" aria-expanded={open} aria-label="More steps" disabled={disabled} onClick={() => setOpen(!open)}><MoreHorizontal className="size-4" /></button>
      {open && (
        <div role="menu" className="absolute right-0 z-30 mt-1 w-60 rounded-lg border bg-popover p-1 shadow-lg">
          {items.map((t) => <button key={t.label} type="button" role="menuitem" className="block w-full rounded-md px-2.5 py-2 text-left text-sm hover:bg-secondary" onClick={() => { setOpen(false); run(t); }}>{t.label}</button>)}
        </div>
      )}
    </div>
  );
}
