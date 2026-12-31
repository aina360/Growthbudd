"use client";

/** "New quotation": type one in, or make it from an RFQ the insurers have answered. */

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronRight, FilePlus2, Plus, Star } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { DateField } from "@/components/ui/DateField";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { Field } from "@/components/ui/Field";
import { notify } from "@/components/ui/Toast";
import { formatMoneyFull } from "@/lib/format";
import { typeLabel } from "@/lib/insurance/rfq/core";
import type { OfferableRfq } from "@/lib/insurance/rfq/direct";
import { VALID_DAYS } from "@/lib/insurance/rfq/direct-core";
import { addDays, istToday } from "@/lib/insurance/rfq/renewal-core";
import { QUOTATIONS_HREF } from "@/lib/nav/short-menu";
import { cn } from "@/lib/utils";

export function NewQuotation() {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<OfferableRfq[] | null>(null);
  const [rfq, setRfq] = useState<OfferableRfq | null>(null);
  const [q, setQ] = useState("");

  async function start() {
    setOpen(true); setRfq(null); setQ(""); setList(null);
    const res = await fetch("/api/insurance/quotations", { cache: "no-store" }).catch(() => null);
    if (res?.ok) setList((await res.json()).rfqs); else { setList([]); notify.error("Could not load the RFQs"); }
  }

  const find = q.trim().toLowerCase();
  const shown = (list ?? []).filter((r) => !find || `${r.client} ${r.rfqNo} ${typeLabel(r.policyType)}`.toLowerCase().includes(find)).slice(0, 50);

  return (<>
    <Button variant="primary" icon={<Plus className="size-4" />} onClick={start}>New quotation</Button>
    {open && (
      <Dialog open onOpenChange={(v) => !v && setOpen(false)}>
        <DialogContent className="max-w-lg">
          {rfq ? <Offer key={rfq.opportunityId} rfq={rfq} onBack={() => setRfq(null)} /> : (<>
            <DialogHeader><DialogTitle>New quotation</DialogTitle></DialogHeader>
            <Link href={`${QUOTATIONS_HREF}/new`} className="mt-4 flex items-center gap-3 rounded-lg border border-primary/40 bg-primary/5 p-4 transition-colors hover:bg-primary/10">
              <FilePlus2 className="size-5 shrink-0 text-primary" aria-hidden />
              <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-foreground">Direct quotation</span><span className="block text-xs text-muted-foreground">Enter each insurer&apos;s premium yourself, no RFQ needed</span></span>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            </Link>
            <div className="mt-5 space-y-2">
              <Field label="From an RFQ with quotes">{(id, d) => <input id={id} aria-describedby={d} type="search" className="input-base" placeholder="Client or RFQ no." value={q} onChange={(e) => setQ(e.target.value)} />}</Field>
              {!list ? <p className="dash-empty text-sm">Loading…</p> : shown.length === 0 ? <p className="dash-empty text-sm">{list.length ? "No RFQ matches." : "No open RFQ has a quote yet."}</p> : (
                <ul className="max-h-72 divide-y divide-border/60 overflow-y-auto rounded-lg border border-border">
                  {shown.map((r) => (
                    <li key={r.opportunityId}>
                      <button type="button" className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-secondary" onClick={() => setRfq(r)}>
                        <span className="min-w-0"><span className="block truncate font-medium">{r.client}</span><span className="block text-xs text-muted-foreground">{r.rfqNo} · {typeLabel(r.policyType)}</span></span>
                        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{r.quotes.length} quote{r.quotes.length === 1 ? "" : "s"}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>)}
        </DialogContent>
      </Dialog>
    )}
  </>);
}

function Offer({ rfq, onBack }: { rfq: OfferableRfq; onBack: () => void }) {
  const router = useRouter();
  const [ticked, setTicked] = useState(rfq.quotes.filter((q) => q.offered).map((q) => q.id));
  const [star, setStar] = useState(rfq.quotes.find((q) => q.recommended)?.id ?? "");
  const [validTill, setValidTill] = useState(rfq.validTill && rfq.validTill >= istToday() ? rfq.validTill : addDays(istToday(), VALID_DAYS));
  const [note, setNote] = useState(rfq.clientNote ?? "");
  const [busy, setBusy] = useState(false);
  // Cheapest first, so with nothing suggested it is the first one ticked.
  const chosen = rfq.quotes.filter((q) => ticked.includes(q.id)), lead = chosen.find((q) => q.id === star)?.id ?? chosen[0]?.id;

  async function save() {
    setBusy(true);
    try {
      const res = await fetch("/api/insurance/quotations", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ from: "rfq", opportunityId: rfq.opportunityId, quoteIds: ticked, recommendedId: lead, validTill: validTill || null, clientNote: note.trim() || null }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) return notify.error(j.error ?? "Could not save");
      notify.success("Quotation created");
      router.push(`/dashboard/opportunities/${j.opportunityId}`);
      router.refresh();
    } catch {
      notify.error("Could not reach the server");
    } finally {
      setBusy(false);
    }
  }

  return (<>
    <DialogHeader><DialogTitle>{rfq.client}</DialogTitle></DialogHeader>
    <p className="mt-1 text-xs text-muted-foreground">{rfq.rfqNo} · {typeLabel(rfq.policyType)}</p>
    <div className="mt-4 space-y-4">
      <fieldset>
        <legend className="mb-1.5 text-sm font-medium">Give the client</legend>
        <ul className="divide-y divide-border/60 rounded-lg border border-border">
          {rfq.quotes.map((q, i) => (
            <li key={q.id} className="flex items-center gap-3 px-3 py-2 text-sm">
              <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
                <input type="checkbox" checked={ticked.includes(q.id)} onChange={() => setTicked((l) => (l.includes(q.id) ? l.filter((x) => x !== q.id) : [...l, q.id]))} />
                <span className="min-w-0"><span className="block truncate font-medium">{q.insurer}{i === 0 && rfq.quotes.length > 1 && <span className="ml-2 text-xs font-normal text-success">Lowest</span>}</span>{q.plan && <span className="block truncate text-xs text-muted-foreground">{q.plan}</span>}</span>
              </label>
              <span className="shrink-0 font-semibold tabular-nums">{formatMoneyFull(q.premium)}</span>
              <button type="button" className="btn-icon" disabled={!ticked.includes(q.id)} aria-pressed={q.id === lead} aria-label={`Suggest ${q.insurer}`} title="Our suggestion" onClick={() => setStar(q.id)}><Star className={cn("size-4", q.id === lead && "fill-current text-primary")} /></button>
            </li>
          ))}
        </ul>
      </fieldset>
      <Field label="Valid until">{(id, d) => <DateField id={id} aria-describedby={d} value={validTill} onChange={(e) => setValidTill(e.target.value)} />}</Field>
      <Field label="Note for the client" hint="Shown with the comparison.">{(id, d) => <textarea id={id} aria-describedby={d} className="input-base" rows={2} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
    </div>
    <DialogFooter>
      <Button onClick={onBack} disabled={busy}>Back</Button>
      <Button variant="primary" loading={busy} disabled={!ticked.length} onClick={save}>Create quotation</Button>
    </DialogFooter>
  </>);
}
