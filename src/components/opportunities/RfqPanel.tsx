"use client";

/**
 * "Insurer quotes" on an insurance opportunity (flag "insuranceRfq",
 * lib/insurance/rfq): ask several insurers, record each reply, mark our
 * suggestion, send the client the comparison and carry the quotes into the
 * Quotation step.
 */

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FileText, MessageCircle, Pencil, Plus, Send, Star } from "lucide-react";
import { OpenDocButton } from "@/components/common/SecureLinkButtons";
import { Chips } from "@/components/insurance/rfq/Chips";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { buttonClass } from "@/components/ui/button-class";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { FileDrop } from "@/components/ui/FileDrop";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { Field } from "@/components/ui/Field";
import { DateField } from "@/components/ui/DateField";
import { SelectField } from "@/components/ui/SelectField";
import { notify } from "@/components/ui/Toast";
import { formatDate, formatMoneyFull } from "@/lib/format";
import {
  comparison, coversFor, DECLINE_REASONS, premiumOf, received, rfqStage, STAGE_LABEL, typeLabel,
  type QuoteView, type RfqFile, type RfqStage, type RfqView,
} from "@/lib/insurance/rfq/core";
import { QUOTATIONS_HREF } from "@/lib/nav/short-menu";
import { missingToSend, whatsappMessages, type Chosen } from "@/lib/insurance/rfq/client-core";
import { VALID_DAYS } from "@/lib/insurance/rfq/direct-core";
import { addDays, istToday } from "@/lib/insurance/rfq/renewal-core";
import { rateBase, workedFrom } from "@/lib/insurance/rfq/documents-core";
import { FILE_ACCEPT, NOT_SENT_BY_ITSELF, papersFor, quoteTermsFor } from "@/lib/insurance/rfq/form";

type Doc = { id: string; name: string };
type Loaded = { rfq: RfqView | null; documents: Doc[]; client: string; whatsapp: string | null; chosen: Chosen };
type Act = (body: Record<string, unknown>, done?: string) => Promise<Record<string, any> | null>;

const TONE: Record<RfqStage, BadgeTone> = { draft: "neutral", sent: "info", replies: "warning", shared: "success" };
const num = (v: string) => { const n = Number(v.replace(/[^0-9.]/g, "")); return v.trim() && Number.isFinite(n) ? n : null; };
const str = (n: number | null) => (n == null ? "" : String(n));

export function RfqPanel({ opportunityId, stage, canWork, sendNow }: {
  opportunityId: string; stage: string; canWork: boolean;
  /** Came from "Email insurers" on the RFQ page. */
  sendNow?: boolean;
}) {
  const router = useRouter();
  const url = `/api/opportunities/${opportunityId}/rfq`, form = `/dashboard/insurance/rfq/${opportunityId}`;
  const [data, setData] = useState<Loaded | null>(null);
  const [sending, setSending] = useState(!!sendNow);
  const [replyTo, setReplyTo] = useState<QuoteView | null>(null);
  const [open, setOpen] = useState<"share" | "compare" | "whatsapp" | null>(null);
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
  useEffect(() => { if (sendNow) window.history.replaceState(null, "", window.location.pathname); }, [sendNow]);

  if (!data) return null;
  const { rfq } = data;
  // Typed in as a quotation: no insurer is asked, and its own form edits it until the client has it.
  const direct = !!rfq?.direct;
  if (!rfq && !canWork) return null;
  const quotes = received(rfq?.quotes ?? []), best = quotes[0]?.id;
  const atQuotation = stage === "gi_quotation" || stage === "li_quotation";
  const asking = rfq?.quotes.filter((q) => q.status === "awaited") ?? [];
  const missing = rfq && !direct ? missingToSend(rfq) : null, messages = rfq && canWork && data.whatsapp ? whatsappMessages(rfq, data.client, data.chosen) : [];
  const editHref = !direct ? form : rfq?.sharedAt || stage === "gi_review" ? null : `${QUOTATIONS_HREF}/${opportunityId}`;

  return (
    <Card>
      <CardHeader
        title={direct ? "Quotation" : "Insurer quotes"}
        subtitle={rfq ? `${rfq.rfqNo} · ${typeLabel(rfq.policyType)}${rfq.plan ? `, ${rfq.plan}` : ""}${rfq.renews ? ` · renewal of ${rfq.renews.policyNumber ?? rfq.renews.insurer}, due ${formatDate(rfq.renews.dueOn)}` : ""}${rfq.replyBy ? ` · reply by ${formatDate(rfq.replyBy)}` : ""}${rfq.quoteDueOn && !rfq.sharedAt ? ` · due to client ${formatDate(rfq.quoteDueOn)}` : ""}${rfq.validTill ? ` · valid until ${formatDate(rfq.validTill)}` : ""}` : undefined}
        action={rfq ? (<>
          <Badge tone={TONE[rfqStage(rfq)]} raw>{direct && !rfq.sharedAt ? "Not sent" : STAGE_LABEL[rfqStage(rfq)]}</Badge>
          {canWork && editHref && <Link href={editHref} className={buttonClass("ghost", "sm")}><Pencil className="size-3.5" aria-hidden /> Edit</Link>}
        </>) : (
          <Link href={form} className={buttonClass("primary", "sm")}><Plus className="size-3.5" aria-hidden /> Ask insurers</Link>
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
                    {q.offered === false && q.status === "quoted" && <span className="ml-2 text-xs font-normal text-muted-foreground">Not offered</span>}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {q.status === "quoted" ? [q.plan, !direct && q.repliedAt && `replied ${formatDate(q.repliedAt)}`].filter(Boolean).join(" · ")
                      : q.status === "declined" ? `Declined: ${q.declineReason}`
                      : q.askedAt ? `Asked ${formatDate(q.askedAt)}${q.askedByMail ? " by email" : ""}` : q.email ?? "No email"}
                  </div>
                </div>
                {q.document && <OpenDocButton url={`${url}/files?documentId=${q.document.id}`} className={buttonClass("ghost", "sm")}><FileText className="size-3.5" /> Their PDF</OpenDocButton>}
                {q.status === "quoted" && <div className="font-semibold tabular-nums">{formatMoneyFull(q.premium)}</div>}
                {canWork && (
                  <div className="flex items-center gap-1.5">
                    {q.status === "awaited" && !q.askedAt && (
                      <Button size="sm" variant="ghost" loading={busy === `asked${q.id}`} onClick={() => act({ do: "asked", quoteId: q.id })}>Mark asked</Button>
                    )}
                    {q.status === "quoted" && !q.recommended && (
                      <Button size="sm" variant="ghost" icon={<Star className="size-3.5" />} loading={busy === `suggest${q.id}`} onClick={() => act({ do: "suggest", quoteId: q.id })}>Suggest</Button>
                    )}
                    {!direct && <Button size="sm" onClick={() => setReplyTo(q)}>{q.status === "awaited" ? "Enter reply" : "Edit"}</Button>}
                  </div>
                )}
              </li>
            ))}
          </ul>
          {rfq.clientNote && <p className="whitespace-pre-line border-t border-border/60 pt-3 text-sm text-muted-foreground">{rfq.clientNote}</p>}
          {(rfq.internalNotes || rfq.paymentLink || !!rfq.files?.length) && (
            <div className="space-y-2 border-t border-border/60 pt-3 text-sm">
              {rfq.internalNotes && <p className="whitespace-pre-line text-muted-foreground">{rfq.internalNotes}</p>}
              {rfq.paymentLink && <a href={rfq.paymentLink} target="_blank" rel="noreferrer noopener" className="text-primary hover:underline">Payment link</a>}
              {!!rfq.files?.length && (
                <div className="flex flex-wrap gap-1.5">
                  {rfq.files.map((x) => <OpenDocButton key={x.documentId} url={`${url}/files?documentId=${x.documentId}`} title={x.name} className={buttonClass("ghost", "sm")}><FileText className="size-3.5" /> {papersFor(rfq.policyType).find((p) => p.slot === x.slot)?.label ?? x.name}</OpenDocButton>)}
                </div>
              )}
            </div>
          )}
          <div className="mt-3 flex flex-wrap gap-2 border-t border-border/60 pt-3">
            {!direct && <OpenDocButton url={`${url}/pdf?kind=request`} className={buttonClass("ghost", "sm")}><FileText className="size-3.5" /> RFQ PDF</OpenDocButton>}
            {canWork && asking.length > 0 && (
              <Button size="sm" variant={quotes.length ? "secondary" : "primary"} icon={<Send className="size-3.5" />} disabled={!!missing} onClick={() => setSending(true)}>Email insurers</Button>
            )}
            {quotes.length > 0 && (<>
              <Button size="sm" onClick={() => setOpen("compare")}>Compare</Button>
              <OpenDocButton url={`${url}/pdf`} className={buttonClass("ghost", "sm")}><FileText className="size-3.5" /> {direct || rfq.policyType === "motor" ? "Quotation PDF" : "Comparison PDF"}</OpenDocButton>
              {!direct && rfq.policyType !== "motor" && <OpenDocButton url={`${url}/pdf?kind=quotation`} className={buttonClass("ghost", "sm")}><FileText className="size-3.5" /> Quotation PDF</OpenDocButton>}
              {canWork && (
                <Button size="sm" onClick={() => setOpen("share")}>
                  {rfq.sharedAt ? "Email client again" : "Email client"}
                </Button>
              )}
              {canWork && !rfq.sharedAt && (
                <Button size="sm" variant="ghost" loading={busy === "shared"} onClick={async () => { if (await act({ do: "shared" }, "Marked as sent to the client") && direct) router.refresh(); }}>Mark sent</Button>
              )}
              {canWork && atQuotation && !(direct && stage === "gi_quotation") && (
                <Button size="sm" variant="primary" loading={busy === "carry"} onClick={async () => { if (await act({ do: "carry" }, "Quotation step done")) router.refresh(); }}>Use these quotes</Button>
              )}
            </>)}
            {messages.length > 0 && <Button size="sm" variant="ghost" icon={<MessageCircle className="size-3.5" />} onClick={() => setOpen("whatsapp")}>WhatsApp client</Button>}
          </div>
          {canWork && missing && asking.length > 0 && <p className="mt-2 text-sm text-warning-foreground">{missing} {editHref && <Link href={editHref} className="text-primary hover:underline">Open the RFQ</Link>}</p>}
        </CardBody>
      )}
      {sending && canWork && rfq && !missing && <SendDialog quotes={asking} files={rfq.files ?? []} documents={data.documents} act={act} onClose={() => setSending(false)} />}
      {open === "compare" && rfq && <CompareDialog rfq={rfq} onClose={() => setOpen(null)} />}
      {open === "whatsapp" && data.whatsapp && <WhatsAppDialog to={data.whatsapp} messages={messages} onClose={() => setOpen(null)} />}
      {open === "share" && rfq && <ShareDialog rfq={rfq} act={act} onClose={() => setOpen(null)} onSent={() => { if (direct) router.refresh(); }} />}
      {replyTo && rfq && <ReplyDialog url={url} rfq={rfq} quote={replyTo} act={act} onFile={(r) => setData((d) => (d ? { ...d, rfq: r } : d))} onClose={() => setReplyTo(null)} />}
    </Card>
  );
}

/** Every quote side by side, as the client's PDF prints it. */
function CompareDialog({ rfq, onClose }: { rfq: RfqView; onClose: () => void }) {
  const t = comparison(rfq);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-4xl">
        <DialogHeader><DialogTitle>Compare quotes</DialogTitle></DialogHeader>
        <div className="mt-4 max-h-[65vh] overflow-auto">
          <table className="w-full text-sm [&_td]:px-3 [&_td]:py-2 [&_th]:px-3 [&_th]:py-2 [&_tr]:border-b [&_tr]:border-border">
            <thead><tr>{t.columns.map((c, i) => <th key={i} className="text-left align-bottom">{i ? c : ""}</th>)}</tr></thead>
            <tbody>{t.rows.map((row) => <tr key={row[0]}>{row.map((v, i) => (i ? <td key={i} className={row[0] === "Total premium" ? "font-semibold tabular-nums" : "whitespace-pre-line"}>{v}</td> : <th key={i} scope="row" className="text-left font-medium text-muted-foreground">{v}</th>))}</tr>)}</tbody>
          </table>
        </div>
        <DialogFooter><Button onClick={onClose}>Close</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Opens the person's own WhatsApp with the message written. Nothing is sent from here. */
function WhatsAppDialog({ to, messages, onClose }: { to: string; messages: Array<{ label: string; text: string }>; onClose: () => void }) {
  const [at, setAt] = useState(0);
  const [text, setText] = useState(messages[0]?.text ?? "");
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>WhatsApp client</DialogTitle></DialogHeader>
        <div className="mt-4 space-y-3">
          {messages.length > 1 && (
            <Field label="Message">
              {(id, d) => (
                <SelectField id={id} aria-describedby={d} value={String(at)} onChange={(e) => { const i = Number(e.target.value); setAt(i); setText(messages[i].text); }} className="w-full">
                  {messages.map((m, i) => <option key={m.label} value={i}>{m.label}</option>)}
                </SelectField>
              )}
            </Field>
          )}
          <Field label="Text">{(id, d) => <textarea id={id} aria-describedby={d} className="input-base" rows={7} value={text} onChange={(e) => setText(e.target.value)} />}</Field>
        </div>
        <DialogFooter>
          <Button onClick={onClose}>Cancel</Button>
          <a href={`https://wa.me/${to}?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer noopener" className={buttonClass("primary")} onClick={onClose}>Open WhatsApp</a>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** What goes with the mail to the client: until when the quotes hold, and our note. */
function ShareDialog({ rfq, act, onClose, onSent }: { rfq: RfqView; act: Act; onClose: () => void; onSent: () => void }) {
  const today = istToday(), quotes = received(rfq.quotes), pick = quotes.find((q) => q.recommended), papers = quotes.filter((q) => q.document);
  const [validTill, setValidTill] = useState(rfq.validTill && rfq.validTill >= today ? rfq.validTill : addDays(today, VALID_DAYS));
  const [note, setNote] = useState(rfq.clientNote ?? "");
  const [busy, setBusy] = useState(false);

  async function send() {
    setBusy(true);
    const r = await act({ do: "share", validTill: validTill || null, clientNote: note.trim() || null });
    setBusy(false);
    if (!r) return;
    notify.success(`Sent to ${r.to}`);
    if (r.left?.length) notify.error(`Not attached: the quotation PDF of ${r.left.join(", ")}`);
    onSent();
    onClose();
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Email the quotes to the client</DialogTitle>
          <DialogDescription>{quotes.length} quote{quotes.length === 1 ? "" : "s"}{pick ? `, suggesting ${pick.insurer}` : ""}{papers.length ? `. With the PDF from ${papers.map((q) => q.insurer).join(", ")}` : ""}.</DialogDescription>
        </DialogHeader>
        <div className="mt-4 space-y-3">
          <Field label="Valid until">{(id, d) => <DateField id={id} aria-describedby={d} value={validTill} onChange={(e) => setValidTill(e.target.value)} />}</Field>
          <Field label="Note to the client">{(id, d) => <textarea id={id} aria-describedby={d} className="input-base" rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
        </div>
        <DialogFooter>
          <Button onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" loading={busy} onClick={send}>Send</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SendDialog({ quotes, files, documents, act, onClose }: { quotes: QuoteView[]; files: RfqFile[]; documents: Doc[]; act: Act; onClose: () => void }) {
  const withEmail = quotes.filter((q) => q.email);
  const [to, setTo] = useState<string[]>(withEmail.filter((q) => !q.askedAt).map((q) => q.id));
  const [docs, setDocs] = useState<string[]>(files.filter((f) => !NOT_SENT_BY_ITSELF.has(f.slot)).map((f) => f.documentId));
  // The request's own papers first, then anything else on the client.
  const all = [...files.map((f) => ({ id: f.documentId, name: f.name })), ...documents.filter((d) => !files.some((f) => f.documentId === d.id))];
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
          {all.length > 0 && (
            <fieldset className="space-y-1.5">
              <legend className="mb-1 text-sm font-medium">Attach with the RFQ PDF</legend>
              {all.map((d) => (
                <label key={d.id} className="flex items-start gap-2 text-sm">
                  <input type="checkbox" className="mt-0.5" checked={docs.includes(d.id)} disabled={!docs.includes(d.id) && docs.length >= 20} onChange={() => setDocs(flip(docs, d.id))} />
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

function ReplyDialog({ url, rfq, quote, act, onFile, onClose }: { url: string; rfq: RfqView; quote: QuoteView; act: Act; onFile: (r: RfqView) => void; onClose: () => void }) {
  const [status, setStatus] = useState<"quoted" | "declined" | "awaited">(quote.status === "declined" ? "declined" : "quoted");
  const [v, setV] = useState({ plan: quote.plan ?? "", sum: str(quote.sumInsured ?? rfq.sumInsured), net: str(quote.netPremium), gst: str(quote.gst), premium: str(quote.premium), notes: quote.notes ?? "" });
  // A first reply starts with the covers we asked for: untick what they left out.
  const [covers, setCovers] = useState<string[]>(quote.status === "quoted" ? quote.covers : rfq.covers);
  const [reason, setReason] = useState(quote.declineReason ?? "");
  const [terms, setTerms] = useState<Record<string, string>>(quote.terms ?? {});
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  const base = rateBase(rfq);
  /** A rate fills the basic premium, a price for each family the net; both can still be typed over. */
  const term = (key: string, value: string) => {
    const gives = workedFrom(rfq, key, value);
    setTerms({ ...terms, [key]: value, ...(gives?.basic ? { basic: gives.basic } : {}) });
    if (gives?.net) setV({ ...v, net: gives.net });
  };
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
      covers, terms, notes: v.notes || null, declineReason: reason || null,
    }, "Saved");
    if (r && file) {
      const form = new FormData();
      form.set("quoteId", quote.id);
      form.set("file", file);
      const up = await fetch(`${url}/files`, { method: "POST", body: form }).catch(() => null), j = await up?.json().catch(() => null);
      if (up?.ok) onFile(j.rfq); else notify.error(j?.error ?? "The reply is saved, but the PDF did not upload");
    }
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
              {quoteTermsFor(rfq.policyType).map((t) => (
                <Field key={t.key} label={t.label} hint={t.key === "rate" && base ? `On ${base.label} of ${formatMoneyFull(base.amount)}` : undefined}>
                  {(id, d) => <input id={id} aria-describedby={d} className="input-base" inputMode={t.kind ? "decimal" : undefined} value={terms[t.key] ?? ""} onChange={(e) => term(t.key, t.kind ? e.target.value.replace(/[^0-9.]/g, "") : e.target.value)} />}
                </Field>
              ))}
              {input("Net premium (₹)", "net", { numeric: true })}
              {input("GST (₹)", "gst", { numeric: true })}
              {input("Total premium (₹)", "premium", { numeric: true, hint: !v.premium && worked.premium ? `${formatMoneyFull(worked.premium)} from net and GST` : undefined })}
            </div>
            {[...new Set([...rfq.covers, ...coversFor(rfq.policyType, rfq.details.line)])].length > 0 && (
              <Chips legend="Covers included" options={[...new Set([...rfq.covers, ...coversFor(rfq.policyType, rfq.details.line)])]} value={covers} onChange={setCovers} />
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
        {status !== "awaited" && (
          <FileDrop className="mt-3 rounded-lg border border-dashed border-border p-3">
            <label className="flex cursor-pointer items-center justify-between gap-2 text-sm">
              <span className="min-w-0 truncate">{file?.name ?? quote.document?.name ?? "Insurer's quotation PDF"}</span>
              <span className="shrink-0 text-xs font-medium text-primary">{file || quote.document ? "Replace" : "Add"}</span>
              <input type="file" accept={FILE_ACCEPT} className="sr-only" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            </label>
          </FileDrop>
        )}
        <DialogFooter>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} onClick={save}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
