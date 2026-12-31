"use client";

/**
 * How far a hospital claim has come (flag "insuranceClaimProcess",
 * lib/insurance/claim-process): its route, the steps, whose turn it is and by
 * when, the insurer's queries, the papers in the file and the bill sheet. Every
 * claim gets the details card for its kind.
 */

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, CircleDashed, Clock, Mail, Plus, Undo2, X } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { confirmDialog, promptDialog } from "@/components/ui/ConfirmProvider";
import { DateTimeField } from "@/components/ui/DateTimeField";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { Field } from "@/components/ui/Field";
import { SelectField } from "@/components/ui/SelectField";
import { notify } from "@/components/ui/Toast";
import { formatMoneyFull } from "@/lib/format";
import {
  CLOCK_LABEL, dmy, dueTone, gap, isClosed, type MailKind, PAPERS, type Query, type Route, ROUTE_HINT, ROUTE_LABEL, ROUTES, SENT_VIA, type StepDef, STEPS,
} from "@/lib/insurance/claim-process/core";
import { ClaimBills } from "./ClaimBills";
import { ClaimDetails } from "./ClaimDetails";
import { ClaimMailDialog } from "./ClaimMailDialog";
import { type Act, amountOf, type CardProps, toField, type View } from "./shared";

export function ClaimProcess({ claimId, initial }: { claimId: string; initial: View }) {
  const router = useRouter();
  const url = `/api/insurance-claims/${claimId}/process`;
  const [view, setView] = useState(initial);
  const [busy, setBusy] = useState("");
  const [mail, setMail] = useState<{ kind: MailKind; queryId?: string } | null>(null);
  useEffect(() => setView(initial), [initial]);
  // The time left is read against the clock on the wall, so it moves while the page is open.
  const [, tick] = useState(0);
  const reload = useCallback(async () => {
    const r = await fetch(url).catch(() => null);
    if (r?.ok) setView(await r.json());
    tick((n) => n + 1);
  }, [url]);
  useEffect(() => { const t = setInterval(() => { if (!document.hidden) void reload(); }, 120_000); return () => clearInterval(t); }, [reload]);

  const act: Act = async (body, done) => {
    setBusy(`${body.do}:${body.key ?? body.id ?? body.route ?? ""}`);
    try {
      const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { notify.error(j.error ?? "Could not save"); return false; }
      setView(j);
      if (done) notify.success(done);
      router.refresh();
      return true;
    } catch {
      notify.error("Could not reach the server");
      return false;
    } finally {
      setBusy("");
    }
  };

  const props: CardProps = { claimId, view, act, busy };
  return (
    <div className="space-y-6">
      {view.health && (view.route ? <Steps {...props} route={view.route} mail={(kind) => setMail({ kind })} /> : <ChooseRoute {...props} />)}
      {view.route && <Queries {...props} mail={(queryId) => setMail({ kind: "query", queryId })} />}
      <ClaimDetails {...props} />
      {view.route && <Papers {...props} route={view.route} />}
      {view.route && view.route !== "cashless" && <ClaimBills {...props} route={view.route} />}
      {view.process.log.length > 0 && <Log view={view} />}
      {mail && <ClaimMailDialog claimId={claimId} {...mail} onClose={() => setMail(null)} onSent={(v) => { setView(v); router.refresh(); }} onTold={(id) => void act({ do: "query_told", id })} />}
    </div>
  );
}

// ── Route and steps ─────────────────────────────────────────────────────────

function ChooseRoute({ view, act, busy }: CardProps) {
  return (
    <Card>
      <CardHeader title="Claim route" />
      <CardBody>
        <div className="grid gap-3 sm:grid-cols-3">
          {ROUTES.map((r) => (
            <button key={r} type="button" disabled={!view.canWrite || !!busy} onClick={() => act({ do: "route", route: r })}
              className="rounded-lg border border-border p-3 text-left transition-colors hover:border-primary/40 hover:bg-secondary/40 disabled:cursor-not-allowed disabled:opacity-60">
              <span className="block text-sm font-semibold">{ROUTE_LABEL[r]}</span>
              <span className="mt-0.5 block text-xs text-muted-foreground">{ROUTE_HINT[r]}</span>
            </button>
          ))}
        </div>
      </CardBody>
    </Card>
  );
}

const WAITING = { us: "To do by us", insurer: "Waiting on the insurer", client: "Waiting on the client", "": "" } as const;

function Turn({ view }: { view: View }) {
  const { clock } = view;
  if (!clock.waiting) return null;
  const tone = clock.due ? dueTone(clock.due, clock.kind) : "ok";
  const box = tone === "late" ? "border-destructive/30 bg-destructive/5" : tone === "soon" ? "border-warning/50 bg-warning/5" : "border-transparent bg-secondary/60";
  const label = clock.kind === "query" ? "The insurer's query is open" : clock.kind === "payment" ? "Approved, payment to come" : CLOCK_LABEL[clock.kind] ?? "";
  return (
    <div className={`mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border px-3 py-2.5 text-sm ${box}`} role="status">
      <Clock className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <span className="font-medium">{WAITING[clock.waiting]}</span>
      {label && <span className="text-muted-foreground">{label}</span>}
      {clock.due && <span className={`ml-auto tabular-nums ${tone === "late" ? "font-semibold text-destructive" : tone === "soon" ? "font-semibold" : "text-muted-foreground"}`} suppressHydrationWarning>Due {dmy(clock.due)} ({gap(clock.due)})</span>}
    </div>
  );
}

function Steps({ view, act, busy, route, mail }: CardProps & { route: Route; mail: (k: MailKind) => void }) {
  const [doing, setDoing] = useState<StepDef | null>(null);
  const { process: p } = view, defs = STEPS[route].filter((s) => !s.check || view.needCheck || p.steps[s.key]);
  const closed = isClosed(view.claim.status), next = closed ? null : defs.find((s) => !p.steps[s.key]);

  async function changeRoute(to: Route) {
    if (to !== route && await confirmDialog({ title: `Change the route to ${ROUTE_LABEL[to]}?`, message: "Steps both routes have stay ticked.", confirmLabel: "Change" })) await act({ do: "route", route: to }, "Route changed");
  }
  async function reject() {
    const note = await promptDialog({ title: "Rejected by the insurer", label: "Reason", multiline: true, confirmLabel: "Mark rejected", maxLength: 1000 });
    if (note) await act({ do: "reject", note }, "Marked rejected");
  }

  return (
    <Card>
      <CardHeader title="Claim process" action={
        <SelectField size="sm" aria-label="Claim route" disabled={!view.canWrite || !!busy} value={route} onChange={(e) => void changeRoute(e.target.value as Route)}>
          {ROUTES.map((r) => <option key={r} value={r}>{ROUTE_LABEL[r]}</option>)}
        </SelectField>
      } />
      <CardBody>
        <Turn view={view} />
        {p.rejected && view.claim.status === "rejected" && <p className="mb-4 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-sm">Rejected {dmy(p.rejected.at)}: {p.rejected.note}</p>}
        <ol className="divide-y divide-border/60">
          {defs.map((s) => {
            const done = p.steps[s.key], isNext = next?.key === s.key;
            return (
              <li key={s.key} className="flex flex-wrap items-start gap-x-3 gap-y-2 py-2.5 text-sm">
                <span className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-full ${done ? "bg-success/10 text-success" : isNext ? "bg-primary/10 text-primary" : "text-muted-foreground/50"}`}>
                  {done ? <Check className="size-3.5" aria-label="Done" /> : <CircleDashed className="size-3.5" aria-hidden />}
                </span>
                <div className="min-w-0 flex-1 basis-56">
                  <div className={done || isNext ? "font-medium text-foreground" : "text-muted-foreground"}>{s.label}</div>
                  {done ? (
                    <div className="text-xs text-muted-foreground">
                      {[done.at.endsWith(" 00:00") && done.fromClaim ? dmy(done.at.slice(0, 10)) : dmy(done.at), done.fromClaim ? "from the claim's dates" : done.by, done.via, done.ref, done.amount ? formatMoneyFull(done.amount) : "", done.note].filter(Boolean).join(" · ")}
                    </div>
                  ) : isNext && s.hint ? <div className="text-xs text-muted-foreground">{s.hint}</div> : null}
                </div>
                {view.canWrite && (
                  <div className="ml-auto flex items-center gap-1.5">
                    {!done && !closed && s.key === "intimated" && <Button size="sm" variant={isNext ? "secondary" : "ghost"} icon={<Mail className="size-3.5" />} onClick={() => mail("intimation")}>Mail insurer</Button>}
                    {!done && !closed && s.key === "form_sent" && <Button size="sm" variant={isNext ? "secondary" : "ghost"} icon={<Mail className="size-3.5" />} onClick={() => mail("form")}>Mail client</Button>}
                    {!done && !closed && (!s.check || view.canCheck) && <Button size="sm" variant={isNext ? "primary" : "ghost"} onClick={() => setDoing(s)}>Mark done</Button>}
                    {!done && !closed && s.check && !view.canCheck && <span className="text-xs text-muted-foreground">Waiting for a checker</span>}
                    {done && (!s.check || view.canCheck) && <Button size="sm" variant="ghost" loading={busy === `unstep:${s.key}`} icon={<Undo2 className="size-3.5" />} aria-label={`Undo: ${s.label}`} onClick={() => act({ do: "unstep", key: s.key })} />}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
        {view.canWrite && !closed && <div className="mt-3 border-t border-border/60 pt-3"><Button size="sm" variant="ghost" onClick={reject}>Rejected by the insurer</Button></div>}
      </CardBody>
      {doing && <StepDialog step={doing} view={view} act={act} onClose={() => setDoing(null)} />}
    </Card>
  );
}

function StepDialog({ step, view, act, onClose }: { step: StepDef; view: View; act: Act; onClose: () => void }) {
  const [at, setAt] = useState(toField(view.now)), [note, setNote] = useState(""), [ref, setRef] = useState(""), [via, setVia] = useState("");
  const [amount, setAmount] = useState(step.amount === "settled" && view.claim.settledAmount ? String(view.claim.settledAmount) : "");
  const [saving, setSaving] = useState(false);
  const missing = step.check && view.route ? missingPapers(view, view.route) : [];
  async function save() {
    setSaving(true);
    const ok = await act({ do: "step", key: step.key, at, note, ref, ...(step.via ? { via } : {}), ...(step.amount ? { amount: amountOf(amount) } : {}) }, "Saved");
    setSaving(false);
    if (ok) onClose();
  }
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>{step.label}</DialogTitle></DialogHeader>
        <div className="mt-4 space-y-4">
          {missing.length > 0 && <p className="rounded-lg border border-warning/50 bg-warning/5 px-3 py-2.5 text-sm">Not ticked in the file: {missing.join(", ")}</p>}
          <Field label="When">{(id) => <DateTimeField id={id} value={at} onChange={(e) => setAt(e.target.value)} />}</Field>
          {step.via && <Field label="Sent by" required>{(id, d) => <SelectField id={id} aria-describedby={d} className="w-full" value={via} onChange={(e) => setVia(e.target.value)}><option value="">Choose</option>{SENT_VIA.map((v) => <option key={v} value={v}>{v}</option>)}</SelectField>}</Field>}
          {step.ref && <Field label={step.ref}>{(id, d) => <input id={id} aria-describedby={d} className="input-base" value={ref} onChange={(e) => setRef(e.target.value)} />}</Field>}
          {step.amount && <Field label={step.amount === "settled" ? "Settled amount (₹)" : "Approved amount (₹)"} required={step.amount === "settled"}>{(id, d) => <input id={id} aria-describedby={d} inputMode="decimal" className="input-base" value={amount} onChange={(e) => setAmount(e.target.value)} />}</Field>}
          <Field label="Note">{(id, d) => <textarea id={id} aria-describedby={d} rows={2} className="input-base" value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
        </div>
        <DialogFooter><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={saving} onClick={save}>Mark done</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Queries ─────────────────────────────────────────────────────────────────

function Queries({ view, act, busy, mail }: CardProps & { mail: (id: string) => void }) {
  const [adding, setAdding] = useState(false), [answering, setAnswering] = useState<Query | null>(null);
  const list = [...view.process.queries].sort((a, b) => (a.at < b.at ? 1 : -1)), closed = isClosed(view.claim.status);
  if (!list.length && (closed || !view.canWrite)) return null;
  async function remove(q: Query) {
    if (await confirmDialog({ title: "Remove this query?", message: q.details || q.documents, tone: "danger", confirmLabel: "Remove" })) await act({ do: "query_delete", id: q.id });
  }
  return (
    <Card>
      <CardHeader title="Insurer queries" action={view.canWrite && !closed ? <Button size="sm" icon={<Plus className="size-3.5" />} onClick={() => setAdding(true)}>Add query</Button> : undefined} />
      {list.length > 0 && (
        <CardBody>
          <ul className="divide-y divide-border/60">
            {list.map((q) => (
              <li key={q.id} className="flex flex-wrap items-start gap-x-3 gap-y-2 py-2.5 text-sm">
                <div className="min-w-0 flex-1 basis-56">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={q.repliedAt ? "success" : "warning"} raw>{q.repliedAt ? "Answered" : "Open"}</Badge>
                    <span className="text-xs text-muted-foreground">{[dmy(q.at), q.by, q.toldAt ? `client told ${dmy(q.toldAt)}` : "", q.repliedAt ? `answered ${dmy(q.repliedAt)}` : ""].filter(Boolean).join(" · ")}</span>
                  </div>
                  {q.details && <p className="mt-1 whitespace-pre-line">{q.details}</p>}
                  {q.documents && <p className="mt-1 whitespace-pre-line text-muted-foreground">{q.documents}</p>}
                  {q.reply && <p className="mt-1 whitespace-pre-line">Reply: {q.reply}</p>}
                </div>
                {view.canWrite && (
                  <div className="flex items-center gap-1.5">
                    {!q.repliedAt && <Button size="sm" icon={<Mail className="size-3.5" />} onClick={() => mail(q.id)}>Tell client</Button>}
                    {!q.repliedAt && <Button size="sm" variant="primary" onClick={() => setAnswering(q)}>Answered</Button>}
                    <Button size="sm" variant="ghost" aria-label="Remove query" loading={busy === `query_delete:${q.id}`} icon={<X className="size-3.5" />} onClick={() => remove(q)} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        </CardBody>
      )}
      {adding && <QueryDialog title="Query from the insurer" now={view.now} withDocuments onClose={() => setAdding(false)} onSave={(at, details, documents) => act({ do: "query_add", at, details, documents }, "Query added")} />}
      {answering && <QueryDialog title="Query answered" now={view.now} onClose={() => setAnswering(null)} onSave={(at, note) => act({ do: "query_reply", id: answering.id, at, note }, "Saved")} />}
    </Card>
  );
}

function QueryDialog({ title, now, withDocuments, onSave, onClose }: { title: string; now: string; withDocuments?: boolean; onSave: (at: string, details: string, documents: string) => Promise<boolean>; onClose: () => void }) {
  const [at, setAt] = useState(toField(now)), [details, setDetails] = useState(""), [documents, setDocuments] = useState(""), [saving, setSaving] = useState(false);
  async function save() {
    setSaving(true);
    const ok = await onSave(at, details, documents);
    setSaving(false);
    if (ok) onClose();
  }
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
        <div className="mt-4 space-y-4">
          <Field label="When">{(id) => <DateTimeField id={id} value={at} onChange={(e) => setAt(e.target.value)} />}</Field>
          <Field label={withDocuments ? "What they asked" : "What was sent"}>{(id, d) => <textarea id={id} aria-describedby={d} rows={3} className="input-base" value={details} onChange={(e) => setDetails(e.target.value)} />}</Field>
          {withDocuments && <Field label="Documents needed" hint="One on each line.">{(id, d) => <textarea id={id} aria-describedby={d} rows={3} className="input-base" value={documents} onChange={(e) => setDocuments(e.target.value)} />}</Field>}
        </div>
        <DialogFooter><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={saving} onClick={save}>Save</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Papers ──────────────────────────────────────────────────────────────────

const papersOf = (view: View, route: Route) => [...PAPERS[route], ...view.process.extraPapers.map((x) => ({ ...x, group: "Added", extra: true }))];
const missingPapers = (view: View, route: Route) => papersOf(view, route).filter((x) => !view.process.papers[x.key]?.state).map((x) => x.label);

function Papers({ view, act, busy, route }: CardProps & { route: Route }) {
  const { papers } = view.process, all = papersOf(view, route);
  const groups = [...new Set(all.map((x) => x.group))], needed = all.filter((x) => papers[x.key]?.state !== "na"), got = needed.filter((x) => papers[x.key]?.state === "got");
  async function add() {
    const label = await promptDialog({ title: "Add a document", label: "Name", confirmLabel: "Add", maxLength: 120 });
    if (label) await act({ do: "paper_add", label });
  }
  return (
    <Card>
      <CardHeader title="Papers in the file" action={<>
        <Badge tone={got.length === needed.length ? "success" : "neutral"} raw>{`${got.length} of ${needed.length}`}</Badge>
        {view.canWrite && <Button size="sm" variant="ghost" icon={<Plus className="size-3.5" />} onClick={add}>Add</Button>}
      </>} />
      <CardBody>
        <div className="grid gap-x-8 gap-y-4 md:grid-cols-2">
          {groups.map((g) => (
            <fieldset key={g} className="min-w-0">
              <legend className="mb-1 text-xs font-medium text-muted-foreground">{g}</legend>
              <ul>
                {all.filter((x) => x.group === g).map((x) => {
                  const state = papers[x.key]?.state ?? "", off = !view.canWrite || busy.startsWith("paper");
                  return (
                    <li key={x.key} className="flex items-center gap-2 py-1 text-sm">
                      <label className={`flex min-w-0 flex-1 items-start gap-2 ${state === "na" ? "text-muted-foreground line-through" : ""}`}>
                        <input type="checkbox" className="mt-0.5" checked={state === "got"} disabled={off || state === "na"} onChange={(e) => void act({ do: "paper", key: x.key, state: e.target.checked ? "got" : "" })} />
                        <span className="min-w-0 break-words">{x.label}</span>
                      </label>
                      {view.canWrite && state !== "got" && <Button size="sm" variant="ghost" disabled={off} onClick={() => act({ do: "paper", key: x.key, state: state === "na" ? "" : "na" })}>{state === "na" ? "Needed" : "Not needed"}</Button>}
                      {view.canWrite && "extra" in x && x.extra && <Button size="sm" variant="ghost" disabled={off} aria-label={`Remove ${x.label}`} icon={<X className="size-3.5" />} onClick={() => act({ do: "paper_remove", key: x.key })} />}
                    </li>
                  );
                })}
              </ul>
            </fieldset>
          ))}
        </div>
      </CardBody>
    </Card>
  );
}

function Log({ view }: { view: View }) {
  const [all, setAll] = useState(false), rows = all ? view.process.log : view.process.log.slice(0, 5);
  return (
    <Card>
      <CardHeader title="Process history" action={view.process.log.length > 5 ? <Button size="sm" variant="ghost" onClick={() => setAll(!all)}>{all ? "Show less" : `Show all ${view.process.log.length}`}</Button> : undefined} />
      <CardBody>
        <ul className="space-y-2 text-sm">
          {rows.map((l, i) => <li key={i} className="flex flex-wrap gap-x-3"><span className="w-36 shrink-0 tabular-nums text-muted-foreground">{dmy(l.at)}</span><span className="min-w-0 flex-1 basis-48 break-words">{l.text}{l.by ? <span className="text-muted-foreground"> · {l.by}</span> : null}</span></li>)}
        </ul>
      </CardBody>
    </Card>
  );
}
