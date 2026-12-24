"use client";

/**
 * Part 4 of the client's NSE card (migration 0363):
 *   OrderProgress    what NSE reports after an order — SIP instalments,
 *                    units allotted, money paid out, step-up / top-up / pause
 *   SipChangeDialog  pause, resume, top up or change the amount of a running SIP
 *   FormsDialog      send a signed form to NSE (mandate scan, FATCA, account
 *                    opening form, cancelled cheque) and see what was sent
 */

import { FileDrop } from "@/components/ui/FileDrop";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Field } from "@/components/ui/Field";
import { DateField } from "@/components/ui/DateField";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { useToast } from "@/components/ui/Toast";
import { formatDate } from "@/lib/format";
import { addMonthsIso, instalmentDate, sipLooksBehind } from "@/lib/nse/payloads";
import { UPLOAD_RULES, uploadAccept } from "@/lib/nse/upload-rules";
import { copyText, post, rupees, todayIso } from "./nse-ui";
import { mandateLabel } from "./nse-types";

export type SipChangeMode = "pause" | "resume" | "topup" | "amount";

export type SipChanges = {
  stepUp?: { amount: number; frequency: "semi-annual" | "annual"; startDate: string; endDate: string | null };
  topUp?: { amount: number; startDate: string; endDate: string; status: "registered" | "failed" | "unknown"; remark: string | null; link: string | null };
  pause?: { from: string };
};

export type ProgressOrder = {
  id: string;
  kind: string;
  status: string;
  amount: string | null;
  frequency: string | null;
  startDate: string | null;
  installments: number | null;
  basketRef: string | null;
  pausedFrom: string | null;
  sipChanges: SipChanges | null;
  nextDueDate: string | null;
  instalmentsPaid: number | null;
  amountPaid: string | null;
  lastPaidDate: string | null;
  allottedUnits: string | null;
  allottedNav: string | null;
  allottedAmount: string | null;
  allottedOn: string | null;
  payoutAmount: string | null;
  payoutOn: string | null;
  payoutMode: string | null;
  trackedAt: string | null;
};

type DocRow = { id: string; kind: "mandate" | "fatca" | "aof" | "cheque"; reference: string | null; fileName: string; status: "uploaded" | "failed"; remark: string | null; createdAt: string };
type MandateOpt = { id: string; mandateId: string | null; mandateType: "X" | "E"; amount: string; bankName: string | null; accountMasked: string | null; status: string };
type Bank = { index: number; accountMasked: string; ifsc: string; bankName: string; isDefault: boolean };

const units = (v: string | null) => Number(v ?? 0).toLocaleString("en-IN", { maximumFractionDigits: 4 });

/** The lines under an order: what happened after NSE took it. */
export function OrderProgress({ o, basketSize }: { o: ProgressOrder; basketSize?: number }) {
  const today = todayIso();
  const lines: Array<{ text: string; tone?: "warn" }> = [];
  const c = o.sipChanges ?? {};
  if (o.kind === "xsip") {
    if (o.pausedFrom) lines.push({ text: `Paused from ${formatDate(o.pausedFrom)} — the next two instalments are skipped` });
    if (o.nextDueDate && !o.pausedFrom) lines.push({ text: `Next instalment ${formatDate(o.nextDueDate)}` });
    if (o.instalmentsPaid != null) lines.push({ text: `${o.instalmentsPaid} paid${o.amountPaid ? ` (${rupees(o.amountPaid)})` : ""}${o.lastPaidDate ? `, last on ${formatDate(o.lastPaidDate)}` : ""}` });
    if (sipLooksBehind(o, today)) lines.push({ text: `NSE reports no instalment since ${formatDate(o.lastPaidDate ?? o.startDate)}`, tone: "warn" });
    if (c.stepUp) lines.push({ text: `Step-up ${rupees(c.stepUp.amount)} ${c.stepUp.frequency === "annual" ? "every year" : "every six months"} from ${formatDate(c.stepUp.startDate)}` });
    if (c.topUp?.status === "registered") lines.push({ text: `Top-up ${rupees(c.topUp.amount)} a year from ${formatDate(c.topUp.startDate)} to ${formatDate(c.topUp.endDate)}` });
    if (c.topUp?.status === "failed") lines.push({ text: `Top-up not taken by NSE${c.topUp.remark ? `: ${c.topUp.remark}` : ""}`, tone: "warn" });
  }
  if (o.kind === "purchase" && o.allottedUnits)
    lines.push({ text: `${units(o.allottedUnits)} units allotted${o.allottedNav ? ` at NAV ${units(o.allottedNav)}` : ""}${o.allottedOn ? ` on ${formatDate(o.allottedOn)}` : ""}` });
  if (o.kind === "redemption" && o.payoutOn)
    lines.push({ text: `${o.payoutAmount ? rupees(o.payoutAmount) : "Money"} paid out on ${formatDate(o.payoutOn)}${o.payoutMode ? ` (${o.payoutMode.toLowerCase()})` : ""}` });
  if (o.basketRef && basketSize && basketSize > 1) lines.push({ text: `Paid together with ${basketSize - 1} other order${basketSize > 2 ? "s" : ""}` });
  if (!lines.length) return null;
  return (
    <div className="mt-0.5 space-y-0.5 text-xs">
      {lines.map((l) => (
        <div key={l.text} className={l.tone === "warn" ? "text-warning" : "text-muted-foreground"}>
          {l.text}
        </div>
      ))}
    </div>
  );
}

/** Pause, resume, top up or change the amount of a SIP that is running on NSE. */
export function SipChangeDialog({
  order,
  mode,
  onClose,
  onSaved,
}: {
  order: ProgressOrder & { schemeName: string | null; exchangeRef: string | null };
  mode: SipChangeMode;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const toast = useToast();
  const today = todayIso();
  const tomorrow = new Date(Date.now() + 86400_000 + 5.5 * 3600_000).toISOString().slice(0, 10);
  // A top-up starts on the SIP's own day; the first such date after today.
  const firstTopUp = (() => {
    if (!order.startDate || !order.frequency) return tomorrow;
    let n = 1;
    let d = order.startDate;
    while (d <= today && n < 1300) d = instalmentDate(order.startDate, order.frequency, ++n);
    return d;
  })();
  const [saving, setSaving] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  const [f, setF] = useState({
    effectiveDate: tomorrow,
    remarks: "",
    amount: "",
    startDate: firstTopUp,
    endDate: addMonthsIso(firstTopUp, 12),
  });

  async function save() {
    setSaving(true);
    try {
      const body =
        mode === "topup"
          ? { action: "topup", amount: Number(f.amount), startDate: f.startDate, endDate: f.endDate }
          : mode === "amount"
            ? { action: "change_amount", amount: Number(f.amount) }
            : { action: mode, effectiveDate: f.effectiveDate, remarks: f.remarks || null };
      const { ok, j } = await post(`/api/nse/orders/${order.id}`, body);
      if (!ok) return toast.error(j.error ?? "NSE did not take the change");
      if (mode === "topup") {
        if (j.link) {
          setLink(j.link);
          await onSaved();
          return;
        }
        toast.success("Top-up registered. NSE sends the client the authorisation.");
      } else if (mode === "amount") toast.success(`The SIP is now ${rupees(f.amount)}.`);
      else toast.success(mode === "pause" ? "Paused on NSE." : "Resumed on NSE.");
      await onSaved();
      onClose();
    } finally {
      setSaving(false);
    }
  }

  const title = mode === "pause" ? "Pause the SIP" : mode === "resume" ? "Resume the SIP" : mode === "amount" ? "Change the SIP amount" : "Top up the SIP every year";
  const early = mode === "amount" && order.instalmentsPaid != null && order.instalmentsPaid < 3;
  if (link)
    return (
      <Dialog open onOpenChange={(o) => !o && onClose()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Top-up registered</DialogTitle>
          </DialogHeader>
          <p className="mt-2 text-sm">The client approves it on NSE&apos;s link. NSE has also sent it to them.</p>
          <div className="mt-3 flex items-center gap-2 rounded-md bg-secondary/70 py-1 pl-3 pr-1">
            <span className="min-w-0 flex-1 truncate font-mono text-xs">{link}</span>
            <Button size="sm" onClick={async () => ((await copyText(link)) ? toast.success("Link copied") : toast.error("Could not copy. Select the link and copy it."))}>
              Copy
            </Button>
          </div>
          <DialogFooter>
            <Button variant="primary" onClick={onClose}>
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <p className="mt-2 text-sm text-muted-foreground">
          {order.schemeName} · {rupees(order.amount)} {order.frequency?.toLowerCase()} · <span className="font-mono">#{order.exchangeRef}</span>
        </p>
        <div className="mt-3 grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
          {mode === "amount" ? (
            <Field label="New instalment (₹)" required className="sm:col-span-2" hint={early ? `NSE changes the amount after 3 instalments; ${order.instalmentsPaid} so far.` : "Whole rupees. The date and the mandate stay the same."}>
              {(id, d) => <input id={id} aria-describedby={d} inputMode="numeric" className="input-base w-full" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value.replace(/[^0-9]/g, "") })} />}
            </Field>
          ) : mode !== "topup" ? (
            <>
              <Field label="Takes effect on" required hint={mode === "pause" ? "Before the next instalment. NSE skips the next two." : undefined}>
                {(id, d) => <DateField id={id} aria-describedby={d} className="input-base w-full" value={f.effectiveDate} onChange={(e) => setF({ ...f, effectiveDate: e.target.value })} />}
              </Field>
              <Field label="Reason">
                {(id) => <input id={id} className="input-base w-full" maxLength={200} value={f.remarks} onChange={(e) => setF({ ...f, remarks: e.target.value })} />}
              </Field>
            </>
          ) : (
            <>
              <Field label="Increase each year by" required className="sm:col-span-2">
                {(id) => <input id={id} inputMode="decimal" className="input-base w-full" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value.replace(/[^\d.]/g, "") })} />}
              </Field>
              <Field label="From" required hint="The SIP's own day of the month">
                {(id, d) => <DateField id={id} aria-describedby={d} className="input-base w-full" value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value })} />}
              </Field>
              <Field label="Until" required hint="Whole years after the start">
                {(id, d) => <DateField id={id} aria-describedby={d} className="input-base w-full" value={f.endDate} onChange={(e) => setF({ ...f, endDate: e.target.value })} />}
              </Field>
            </>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={saving} disabled={early || ((mode === "topup" || mode === "amount") && !(Number(f.amount) > 0))} onClick={save}>
            {mode === "pause" ? "Pause on NSE" : mode === "resume" ? "Resume on NSE" : mode === "amount" ? "Change on NSE" : "Register top-up"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const FORM_KINDS = [
  ["mandate", "Signed mandate (physical NACH)"],
  ["aof", "Account opening form"],
  ["cheque", "Cancelled cheque"],
  ["fatca", "FATCA form (non-individual / HUF)"],
] as const;
const FORM_LABEL: Record<DocRow["kind"], string> = { mandate: "Mandate", aof: "Account opening form", cheque: "Cancelled cheque", fatca: "FATCA form" };

/** Send a signed form to NSE; the file is not kept in the CRM. */
export function FormsDialog({
  investorId,
  pan,
  mandates,
  documents,
  onClose,
  onSaved,
}: {
  investorId: string;
  pan: string | null;
  mandates: MandateOpt[];
  documents: DocRow[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const toast = useToast();
  const scans = mandates.filter((m) => m.mandateId && m.mandateType === "X" && m.status !== "cancelled" && m.status !== "failed");
  const individual = (pan ?? "")[3] === "P";
  const kinds = FORM_KINDS.filter(([k]) => k !== "fatca" || !individual);
  const [kind, setKind] = useState<DocRow["kind"]>(scans.length ? "mandate" : "aof");
  const [mandateId, setMandateId] = useState(scans[0]?.mandateId ?? "");
  const [banks, setBanks] = useState<Bank[] | null>(null);
  const [bank, setBank] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (kind !== "cheque" || banks) return;
    void (async () => {
      const res = await fetch(`/api/investors/${investorId}/nse/ucc`, { cache: "no-store" });
      const j = await res.json().catch(() => ({}));
      const list: Bank[] = res.ok ? j.match?.banks ?? [] : [];
      setBanks(list);
      const d = list.find((b) => b.isDefault) ?? list[0];
      if (d) setBank(String(d.index));
    })();
  }, [kind, banks, investorId]);

  async function send() {
    if (!file) return;
    setSaving(true);
    try {
      const fd = new FormData();
      fd.set("kind", kind);
      fd.set("file", file);
      if (kind === "mandate") fd.set("mandateId", mandateId);
      if (kind === "cheque") fd.set("bankIndex", bank);
      const res = await fetch(`/api/investors/${investorId}/nse/documents`, { method: "POST", body: fd });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(j.error ?? "NSE did not take the file");
        await onSaved();
        return;
      }
      toast.success("Sent to NSE.");
      setFile(null);
      await onSaved();
    } finally {
      setSaving(false);
    }
  }

  const rule = UPLOAD_RULES[kind];
  const ext = (file?.name.split(".").pop() ?? "").toLowerCase();
  const wrongType = !!file && !rule.ext.includes(ext);
  const tooBig = !!file && file.size > rule.maxMb * 1024 * 1024;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Send a signed form to NSE</DialogTitle>
        </DialogHeader>
        <div className="mt-3 grid grid-cols-1 gap-3 text-sm">
          <Field label="Form">
            {(id) => (
              <select id={id} className="input-base w-full" value={kind} onChange={(e) => {
                  setKind(e.target.value as DocRow["kind"]);
                  setFile(null);
                }}>
                {kinds.map(([v, l]) => (
                  <option key={v} value={v} disabled={v === "mandate" && !scans.length}>
                    {l}
                  </option>
                ))}
              </select>
            )}
          </Field>
          {kind === "mandate" && (
            <Field label="Mandate" required hint={scans.length ? undefined : "No physical mandate on this client"}>
              {(id, d) => (
                <select id={id} aria-describedby={d} className="input-base w-full" value={mandateId} onChange={(e) => setMandateId(e.target.value)}>
                  {scans.map((m) => (
                    <option key={m.id} value={m.mandateId ?? ""}>
                      {mandateLabel(m)} · {m.mandateId} · up to {rupees(m.amount)}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          )}
          {kind === "cheque" && (
            <Field label="Bank" required hint={banks && !banks.length ? "Could not read the client's banks from NSE" : "The banks on the client's NSE record"}>
              {(id, d) =>
                banks === null ? (
                  <div className="h-9 animate-pulse rounded-md bg-secondary/60" aria-label="Loading banks" />
                ) : (
                  <select id={id} aria-describedby={d} className="input-base w-full" value={bank} onChange={(e) => setBank(e.target.value)}>
                    {banks.map((b) => (
                      <option key={b.index} value={String(b.index)}>
                        {[b.bankName || b.ifsc, b.accountMasked].filter(Boolean).join(" · ")}
                      </option>
                    ))}
                  </select>
                )
              }
            </Field>
          )}
          <Field label="Scan" required error={wrongType ? `NSE takes this form as ${rule.text}.` : tooBig ? `Larger than ${rule.maxMb} MB.` : null} hint={`NSE takes ${rule.text}, up to ${rule.maxMb} MB. It is not kept in the CRM.`}>
            {(id, d) => (
              <FileDrop key={kind} label="Drop the scan"><input
                id={id}
                aria-describedby={d}
                type="file"
                accept={uploadAccept(kind)}
                className="input-base w-full"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              /></FileDrop>
            )}
          </Field>
        </div>

        {documents.length > 0 && (
          <div className="mt-4">
            <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">Sent before</h3>
            <ul className="divide-y divide-border text-sm">
              {documents.slice(0, 8).map((d) => (
                <li key={d.id} className="flex items-start justify-between gap-2 py-1.5">
                  <div>
                    <div>
                      {FORM_LABEL[d.kind]}
                      {d.reference ? <span className="text-muted-foreground"> · {d.reference}</span> : null}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {formatDate(d.createdAt)}
                      {d.remark ? ` · ${d.remark}` : ""}
                    </div>
                  </div>
                  {d.status === "uploaded" ? <Badge tone="success">Sent</Badge> : <Badge tone="danger">Not taken</Badge>}
                </li>
              ))}
            </ul>
          </div>
        )}

        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
          <Button
            variant="primary"
            loading={saving}
            disabled={!file || tooBig || wrongType || (kind === "mandate" && !mandateId) || (kind === "cheque" && !bank)}
            onClick={send}
          >
            Send to NSE
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
