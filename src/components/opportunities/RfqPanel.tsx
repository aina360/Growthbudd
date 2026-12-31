"use client";

/**
 * "Insurer quotes" on an insurance opportunity (flag "insuranceRfq",
 * lib/insurance/rfq): ask several insurers, record each reply, mark our
 * suggestion, send the client the comparison and carry the quotes into the
 * Quotation step.
 */

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { FileText, Pencil, Plus, Send, Star, Trash2 } from "lucide-react";
import { InsurerField } from "@/components/product-companies/InsurerField";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { buttonClass } from "@/components/ui/button-class";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { useConfirm } from "@/components/ui/ConfirmProvider";
import { DateField } from "@/components/ui/DateField";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { Field } from "@/components/ui/Field";
import { SelectField } from "@/components/ui/SelectField";
import { notify } from "@/components/ui/Toast";
import { formatDate, formatMoneyFull } from "@/lib/format";
import {
  coversFor, DECLINE_REASONS, fieldsFor, NATURES, premiumOf, received, rfqStage, STAGE_LABEL, startingType, typeLabel, typesFor,
  type QuoteView, type RfqNature, type RfqStage, type RfqView,
} from "@/lib/insurance/rfq/core";

type Doc = { id: string; name: string };
type Loaded = { rfq: RfqView | null; emails: Record<string, string>; documents: Doc[] };
type Act = (body: Record<string, unknown>, done?: string) => Promise<Record<string, any> | null>;

const TONE: Record<RfqStage, BadgeTone> = { draft: "neutral", sent: "info", replies: "warning", shared: "success" };
const num = (v: string) => { const n = Number(v.replace(/[^0-9.]/g, "")); return v.trim() && Number.isFinite(n) ? n : null; };
const str = (n: number | null) => (n == null ? "" : String(n));

export function RfqPanel({ opportunityId, product, journey, stage, canWork, askNow }: {
  opportunityId: string; product: string; journey: string | null; stage: string; canWork: boolean;
  /** Came from "New RFQ": open the request at once. */
  askNow?: boolean;
}) {
  const router = useRouter();
  const confirm = useConfirm();
  const url = `/api/opportunities/${opportunityId}/rfq`;
  const [data, setData] = useState<Loaded | null>(null);
  const [editing, setEditing] = useState(!!askNow);
  const [sending, setSending] = useState(false);
  const [replyTo, setReplyTo] = useState<QuoteView | null>(null);
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    const r = await fetch(url).catch(() => null);
    if (r?.ok) setData(await r.json());
  }, [url]);
  useEffect(() => { void load(); }, [load]);

  const act: Act = async (body, done) => {
    setBusy(`${body.do}${body.quoteId ?? ""}`);
    try {
      const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { notify.error(j.error ?? "Could not save"); return null; }
      setData((d) => (d ? { ...d, rfq: j.rfq } : d));
      if (done) notify.success(done);
      return j;
    } catch {
      notify.error("Could not reach the server");
      return null;
    } finally {
      setBusy("");
    }
  };

  // Asked once: a reload or Back does not open the form again.
  useEffect(() => { if (askNow) window.history.replaceState(null, "", window.location.pathname); }, [askNow]);

  if (!data) return null;
  const { rfq } = data;
  if (!rfq && !canWork) return null;
  const quotes = received(rfq?.quotes ?? []), best = quotes[0]?.id;
  const atQuotation = stage === "gi_quotation" || stage === "li_quotation";
  const asking = rfq?.quotes.filter((q) => q.status === "awaited") ?? [];

  return (
    <Card>
      <CardHeader
        title="Insurer quotes"
        subtitle={rfq ? `${rfq.rfqNo} · ${typeLabel(rfq.policyType)}${rfq.renews ? ` · renewal of ${rfq.renews.policyNumber ?? rfq.renews.insurer}, due ${formatDate(rfq.renews.dueOn)}` : ""}${rfq.replyBy ? ` · reply by ${formatDate(rfq.replyBy)}` : ""}${rfq.quoteDueOn && !rfq.sharedAt ? ` · due to client ${formatDate(rfq.quoteDueOn)}` : ""}${rfq.validTill ? ` · valid until ${formatDate(rfq.validTill)}` : ""}` : undefined}
        action={rfq ? (<>
          <Badge tone={TONE[rfqStage(rfq)]} raw>{STAGE_LABEL[rfqStage(rfq)]}</Badge>
          {canWork && <Button size="sm" variant="ghost" icon={<Pencil className="size-3.5" />} onClick={() => setEditing(true)}>Edit</Button>}
        </>) : (
          <Button size="sm" variant="primary" icon={<Plus className="size-3.5" />} onClick={() => setEditing(true)}>Ask insurers</Button>
        )}
      />
      {rfq && (
        <CardBody>
          <ul className="divide-y divide-border/60">
            {rfq.quotes.map((q) => (
              <li key={q.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5 text-sm">
                <div className="min-w-0 flex-1 basis-48">
                  <div className="font-medium text-foreground">
                    {q.insurer}
                    {q.id === best && quotes.length > 1 && <span className="ml-2 text-xs font-normal text-success">Lowest</span>}
                    {q.recommended && <span className="ml-2 text-xs font-normal text-primary">Our suggestion</span>}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {q.status === "quoted" ? [q.plan, `replied ${formatDate(q.repliedAt)}`].filter(Boolean).join(" · ")
                      : q.status === "declined" ? `Declined: ${q.declineReason}`
                      : q.askedAt ? `Asked ${formatDate(q.askedAt)}${q.askedByMail ? " by email" : ""}` : q.email ?? "No email"}
                  </div>
                </div>
                {q.status === "quoted" && <div className="font-semibold tabular-nums">{formatMoneyFull(q.premium)}</div>}
                {canWork && (
                  <div className="flex items-center gap-1.5">
                    {q.status === "awaited" && !q.askedAt && (
                      <Button size="sm" variant="ghost" loading={busy === `asked${q.id}`} onClick={() => act({ do: "asked", quoteId: q.id })}>Mark asked</Button>
                    )}
                    {q.status === "quoted" && !q.recommended && (
                      <Button size="sm" variant="ghost" icon={<Star className="size-3.5" />} loading={busy === `suggest${q.id}`} onClick={() => act({ do: "suggest", quoteId: q.id })}>Suggest</Button>
                    )}
                    <Button size="sm" onClick={() => setReplyTo(q)}>{q.status === "awaited" ? "Enter reply" : "Edit"}</Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap gap-2 border-t border-border/60 pt-3">
            {canWork && asking.length > 0 && (
              <Button size="sm" variant={quotes.length ? "secondary" : "primary"} icon={<Send className="size-3.5" />} onClick={() => setSending(true)}>Email insurers</Button>
            )}
            {quotes.length > 0 && (<>
              <a href={`${url}/pdf`} target="_blank" rel="noreferrer" className={buttonClass("secondary", "sm")}><FileText className="size-3.5" /> Comparison</a>
              {canWork && (
                <Button size="sm" loading={busy === "share"} onClick={async () => {
                  const pick = quotes.find((q) => q.recommended);
                  if (!(await confirm({ title: "Email the comparison to the client?", message: `${quotes.length} quote${quotes.length === 1 ? "" : "s"}${pick ? `, suggesting ${pick.insurer}` : ""}.`, confirmLabel: "Send" }))) return;
                  const r = await act({ do: "share" }); if (r) notify.success(`Sent to ${r.to}`);
                }}>
                  {rfq.sharedAt ? "Email client again" : "Email client"}
                </Button>
              )}
              {canWork && !rfq.sharedAt && (
                <Button size="sm" variant="ghost" loading={busy === "shared"} onClick={() => act({ do: "shared" }, "Marked as sent to the client")}>Mark sent</Button>
              )}
              {canWork && atQuotation && (
                <Button size="sm" variant="primary" loading={busy === "carry"} onClick={async () => { if (await act({ do: "carry" }, "Quotation step done")) router.refresh(); }}>Use these quotes</Button>
              )}
            </>)}
          </div>
        </CardBody>
      )}
      {editing && canWork && <RequestDialog url={url} rfq={rfq} emails={data.emails} types={typesFor(journey ?? (product === "life_insurance" ? "ins_life" : "ins_general"))} start={startingType(product)}
        onClose={() => setEditing(false)} onSaved={(r) => { setData({ ...data, rfq: r }); setEditing(false); }} />}
      {sending && rfq && <SendDialog quotes={asking} documents={data.documents} act={act} onClose={() => setSending(false)} />}
      {replyTo && rfq && <ReplyDialog rfq={rfq} quote={replyTo} act={act} onClose={() => setReplyTo(null)} />}
    </Card>
  );
}

function RequestDialog({ url, rfq, emails, types, start, onClose, onSaved }: {
  url: string; rfq: RfqView | null; emails: Record<string, string>; types: Array<[string, string]>; start: string; onClose: () => void; onSaved: (r: RfqView) => void;
}) {
  const [type, setType] = useState(rfq?.policyType ?? start);
  const [nature, setNature] = useState<RfqNature>(rfq?.nature ?? "new");
  const [sum, setSum] = useState(str(rfq?.sumInsured ?? null));
  const [replyBy, setReplyBy] = useState(rfq?.replyBy ?? "");
  const [quoteDueOn, setQuoteDueOn] = useState(rfq?.quoteDueOn ?? "");
  const [validTill, setValidTill] = useState(rfq?.validTill ?? "");
  const [details, setDetails] = useState<Record<string, string>>(rfq?.details ?? {});
  const [covers, setCovers] = useState<string[]>(rfq?.covers ?? []);
  const [notes, setNotes] = useState(rfq?.notes ?? "");
  const [rows, setRows] = useState<Array<{ insurer: string; email: string; fixed: boolean }>>(() =>
    rfq?.quotes.length ? rfq.quotes.map((q) => ({ insurer: q.insurer, email: q.email ?? "", fixed: q.status !== "awaited" || !!q.askedAt })) : [{ insurer: "", email: "", fixed: false }]);
  const [busy, setBusy] = useState(false);
  const life = types.some(([k]) => k === "term");
  const setRow = (i: number, v: Partial<(typeof rows)[number]>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...v } : r)));
  const offered = coversFor(type);

  async function save() {
    setBusy(true);
    try {
      const res = await fetch(url, {
        method: "PUT", headers: { "content-type": "application/json" },
        body: JSON.stringify({
          policyType: type, nature, sumInsured: num(sum), replyBy: replyBy || null, quoteDueOn: quoteDueOn || null, validTill: validTill || null, details, covers: covers.filter((c) => offered.includes(c)), notes: notes || null,
          insurers: rows.filter((r) => r.insurer.trim()).map(({ insurer, email }) => ({ insurer, email: email.trim() })),
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) return notify.error(j.error ?? "Could not save");
      notify.success("Saved");
      onSaved(j.rfq);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{rfq ? `Edit ${rfq.rfqNo}` : "Ask insurers for quotes"}</DialogTitle>
          <DialogDescription>Nothing is sent until you press Email insurers.</DialogDescription>
        </DialogHeader>
        <div className="mt-4 space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Policy type" required>
              {(id, d) => <SelectField id={id} aria-describedby={d} value={type} onChange={(e) => setType(e.target.value)} className="w-full">{types.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</SelectField>}
            </Field>
            <Field label="New or renewal" required>
              {(id, d) => <SelectField id={id} aria-describedby={d} value={nature} onChange={(e) => setNature(e.target.value as RfqNature)} className="w-full">{NATURES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</SelectField>}
            </Field>
            <Field label={life ? "Sum assured (₹)" : "Sum insured (₹)"}>
              {(id, d) => <input id={id} aria-describedby={d} className="input-base" inputMode="decimal" value={sum} onChange={(e) => setSum(e.target.value)} />}
            </Field>
            <Field label="Reply needed by">
              {(id, d) => <DateField id={id} aria-describedby={d} value={replyBy} onChange={(e) => setReplyBy(e.target.value)} />}
            </Field>
            <Field label="Comparison due to the client">
              {(id, d) => <DateField id={id} aria-describedby={d} value={quoteDueOn} onChange={(e) => setQuoteDueOn(e.target.value)} />}
            </Field>
            <Field label="Quotes valid until">
              {(id, d) => <DateField id={id} aria-describedby={d} value={validTill} onChange={(e) => setValidTill(e.target.value)} />}
            </Field>
            {[...fieldsFor(type)].sort((a, b) => Number(!!a.long) - Number(!!b.long)).map((x) => (
              <Field key={x.key} label={x.label} className={x.long ? "sm:col-span-2" : undefined}>
                {(id, d) => {
                  const value = details[x.key] ?? "", set = (v: string) => setDetails({ ...details, [x.key]: v });
                  if (x.options) return (
                    <SelectField id={id} aria-describedby={d} value={value} onChange={(e) => set(e.target.value)} className="w-full">
                      <option value="">Choose</option>
                      {x.options.map((o) => <option key={o} value={o}>{o}</option>)}
                    </SelectField>
                  );
                  return x.long
                    ? <textarea id={id} aria-describedby={d} className="input-base" rows={2} value={value} onChange={(e) => set(e.target.value)} />
                    : <input id={id} aria-describedby={d} className="input-base" value={value} onChange={(e) => set(e.target.value)} />;
                }}
              </Field>
            ))}
          </div>
          {offered.length > 0 && <Chips legend="Covers wanted" options={offered} value={covers} onChange={setCovers} />}
          <Field label="Notes for the insurer">
            {(id, d) => <textarea id={id} aria-describedby={d} className="input-base" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />}
          </Field>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Insurers</legend>
            {rows.map((r, i) => (
              <div key={i} className="grid items-end gap-2 sm:grid-cols-[1fr_1fr_auto]">
                <Field label={`Insurer ${i + 1}`}>
                  {(id) => (r.fixed ? <input id={id} className="input-base" value={r.insurer} disabled />
                    : <InsurerField id={id} value={r.insurer} sections={life ? ["life"] : ["general"]}
                        onChange={(v) => setRow(i, { insurer: v, email: r.email || emails[v.trim().toLowerCase()] || "" })} />)}
                </Field>
                <Field label="Email">
                  {(id, d) => <input id={id} aria-describedby={d} type="email" className="input-base" value={r.email} onChange={(e) => setRow(i, { email: e.target.value })} />}
                </Field>
                {!r.fixed && rows.length > 1
                  ? <Button size="sm" variant="ghost" aria-label={`Remove insurer ${i + 1}`} icon={<Trash2 className="size-3.5" />} onClick={() => setRows(rows.filter((_, j) => j !== i))} />
                  : <span className="hidden sm:block sm:w-9" />}
              </div>
            ))}
            {rows.length < 20 && <Button size="sm" variant="ghost" icon={<Plus className="size-3.5" />} onClick={() => setRows([...rows, { insurer: "", email: "", fixed: false }])}>Add insurer</Button>}
          </fieldset>
        </div>
        <DialogFooter>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} onClick={save}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Chips({ legend, options, value, onChange }: { legend: string; options: string[]; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-medium">{legend}</legend>
      <div className="flex flex-wrap gap-1.5">
        {options.map((c) => {
          const on = value.includes(c);
          return <Button key={c} size="sm" variant={on ? "primary" : "secondary"} aria-pressed={on} onClick={() => onChange(on ? value.filter((x) => x !== c) : [...value, c])}>{c}</Button>;
        })}
      </div>
    </fieldset>
  );
}

function SendDialog({ quotes, documents, act, onClose }: { quotes: QuoteView[]; documents: Doc[]; act: Act; onClose: () => void }) {
  const withEmail = quotes.filter((q) => q.email);
  const [to, setTo] = useState<string[]>(withEmail.filter((q) => !q.askedAt).map((q) => q.id));
  const [docs, setDocs] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const flip = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

  async function send() {
    setBusy(true);
    const r = await act({ do: "send", quoteIds: to, documentIds: docs });
    setBusy(false);
    if (!r) return;
    if (r.sent.length) notify.success(`Sent to ${r.sent.join(", ")}`);
    for (const f of r.failed) notify.error(`${f.insurer}: ${f.why}`);
    if (!r.failed.length) onClose();
  }

  return (
    <Dialog open onOpenChange={(v) => !v && !busy && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Email insurers</DialogTitle>
          <DialogDescription>Each insurer gets a separate mail.</DialogDescription>
        </DialogHeader>
        <div className="mt-4 space-y-4">
          <fieldset className="space-y-1.5">
            <legend className="mb-1 text-sm font-medium">Send to</legend>
            {quotes.map((q) => (
              <label key={q.id} className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-0.5" disabled={!q.email} checked={to.includes(q.id)} onChange={() => setTo(flip(to, q.id))} />
                <span>{q.insurer}<span className="block text-xs text-muted-foreground">{q.email ?? "No email. Add it with Edit."}{q.askedAt ? ` · asked ${formatDate(q.askedAt)}` : ""}</span></span>
              </label>
            ))}
          </fieldset>
          {documents.length > 0 && (
            <fieldset className="space-y-1.5">
              <legend className="mb-1 text-sm font-medium">Attach from the client&apos;s documents</legend>
              {documents.map((d) => (
                <label key={d.id} className="flex items-start gap-2 text-sm">
                  <input type="checkbox" className="mt-0.5" checked={docs.includes(d.id)} disabled={!docs.includes(d.id) && docs.length >= 10} onChange={() => setDocs(flip(docs, d.id))} />
                  <span className="min-w-0 break-words">{d.name}</span>
                </label>
              ))}
            </fieldset>
          )}
        </div>
        <DialogFooter>
          <Button onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" loading={busy} disabled={!to.length} onClick={send}>Send</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReplyDialog({ rfq, quote, act, onClose }: { rfq: RfqView; quote: QuoteView; act: Act; onClose: () => void }) {
  const [status, setStatus] = useState<"quoted" | "declined" | "awaited">(quote.status === "declined" ? "declined" : "quoted");
  const [v, setV] = useState({ plan: quote.plan ?? "", sum: str(quote.sumInsured ?? rfq.sumInsured), net: str(quote.netPremium), gst: str(quote.gst), premium: str(quote.premium), notes: quote.notes ?? "" });
  const [covers, setCovers] = useState<string[]>(quote.covers);
  const [reason, setReason] = useState(quote.declineReason ?? "");
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  const worked = premiumOf({ netPremium: num(v.net), gst: num(v.gst), premium: num(v.premium) });
  const input = (label: string, k: "plan" | "sum" | "net" | "gst" | "premium", o: { hint?: string; numeric?: boolean } = {}) => (
    <Field label={label} hint={o.hint}>
      {(id, d) => <input id={id} aria-describedby={d} className="input-base" inputMode={o.numeric ? "decimal" : undefined} value={v[k]} onChange={set(k)} />}
    </Field>
  );

  async function save() {
    setBusy(true);
    const r = await act({
      do: "reply", quoteId: quote.id, status, plan: v.plan || null, sumInsured: num(v.sum), netPremium: num(v.net), gst: num(v.gst), premium: num(v.premium),
      covers, notes: v.notes || null, declineReason: reason || null,
    }, "Saved");
    setBusy(false);
    if (r) onClose();
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>{quote.insurer}</DialogTitle></DialogHeader>
        <div className="mt-4 space-y-3">
          <Field label="Their reply">
            {(id, d) => (
              <SelectField id={id} aria-describedby={d} value={status} onChange={(e) => setStatus(e.target.value as typeof status)} className="w-full">
                <option value="quoted">Quoted</option>
                <option value="declined">Declined</option>
                {quote.status !== "awaited" && <option value="awaited">No reply yet</option>}
              </SelectField>
            )}
          </Field>
          {status === "quoted" && (<>
            <div className="grid gap-3 sm:grid-cols-2">
              {input("Plan", "plan")}
              {input("Sum insured (₹)", "sum", { numeric: true })}
              {input("Net premium (₹)", "net", { numeric: true })}
              {input("GST (₹)", "gst", { numeric: true })}
              {input("Total premium (₹)", "premium", { numeric: true, hint: !v.premium && worked.premium ? `${formatMoneyFull(worked.premium)} from net and GST` : undefined })}
            </div>
            {[...new Set([...rfq.covers, ...coversFor(rfq.policyType)])].length > 0 && (
              <Chips legend="Covers included" options={[...new Set([...rfq.covers, ...coversFor(rfq.policyType)])]} value={covers} onChange={setCovers} />
            )}
          </>)}
          {status === "declined" && (
            <Field label="Why" required>
              {(id, d) => (
                <SelectField id={id} aria-describedby={d} value={reason} onChange={(e) => setReason(e.target.value)} className="w-full">
                  <option value="">Choose</option>
                  {DECLINE_REASONS.map((x) => <option key={x} value={x}>{x}</option>)}
                </SelectField>
              )}
            </Field>
          )}
          {status !== "awaited" && (
            <Field label="Notes" hint={status === "quoted" ? "Printed on the client's comparison." : undefined}>
              {(id, d) => <textarea id={id} aria-describedby={d} className="input-base" rows={2} value={v.notes} onChange={set("notes")} />}
            </Field>
          )}
        </div>
        <DialogFooter>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} onClick={save}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
