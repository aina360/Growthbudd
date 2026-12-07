"use client";

/**
 * The popup that asks for the investment when a suitability note is chosen for a
 * client whose portfolio has no value in the CRM yet. Both "send a template"
 * dialogs use it: `useManualSuitability` says when to swap to it.
 */

import { useEffect, useState } from "react";
import { Loader2, Plus, Send, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { SelectField } from "@/components/ui/SelectField";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import {
  FIT_CHOICES,
  FIT_LABEL,
  INVESTMENT_TYPES,
  INVESTMENT_TYPE_LABEL,
  MAX_SCHEMES,
  SuitabilityDetails,
  type SuitabilityTemplateKind,
} from "@/lib/comms/suitability-email";

export type SuitabilityInfo = { noPortfolioValue: boolean; riskCategory: string | null; provisional: boolean };

/**
 * For the chosen template: `info` is set when the details must be typed in —
 * the hand-written note always, the portfolio note only when the client has no
 * portfolio value. `checking` holds the Send button while that is being found
 * out. A failed check changes nothing: the send itself still refuses safely.
 */
export function useManualSuitability(type: "investor" | "lead", id: string, templateKind: SuitabilityTemplateKind | undefined) {
  const [state, setState] = useState<{ checking: boolean; info: SuitabilityInfo | null }>({ checking: false, info: null });
  useEffect(() => {
    if (type !== "investor" || !templateKind) {
      setState({ checking: false, info: null });
      return;
    }
    let live = true;
    setState({ checking: true, info: null });
    fetch(`/api/investors/${id}/suitability-email`, { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<SuitabilityInfo>) : null))
      .then((info) => {
        if (!live) return;
        const ask = !!info && (templateKind === "manual" || info.noPortfolioValue);
        setState({ checking: false, info: ask ? info : null });
      })
      .catch(() => live && setState({ checking: false, info: null }));
    return () => { live = false; };
  }, [type, id, templateKind]);
  return state;
}

type Row = { name: string; type: string; amount: string; date: string };
const emptyRow = (): Row => ({ name: "", type: "sip", amount: "", date: "" });

export function SuitabilityDetailsDialog({
  investorId,
  name,
  to,
  info,
  onBack,
  onClose,
  onSent,
}: {
  investorId: string;
  name?: string;
  to?: string | null;
  info: SuitabilityInfo;
  onBack: () => void;
  onClose: () => void;
  onSent: (message: string) => void;
}) {
  const [rows, setRows] = useState<Row[]>([emptyRow()]);
  const [fit, setFit] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const setRow = (i: number, patch: Partial<Row>) => setRows((all) => all.map((r, n) => (n === i ? { ...r, ...patch } : r)));
  const blocked = !info.riskCategory || !to;

  async function send() {
    const parsed = SuitabilityDetails.safeParse({ schemes: rows, fit, reason });
    if (!parsed.success) { setErr(parsed.error.issues[0]?.message ?? "Check the details."); return; }
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/investors/${investorId}/suitability-email`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErr(res.status === 403 ? "You don’t have permission to send messages to clients. Ask your firm admin to enable it for you." : (j.error ?? "Could not send"));
        return;
      }
      onSent(j.status === "queued" ? "Email queued for sending." : "Email sent.");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Network error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Suitability note{name ? ` · ${name}` : ""}</DialogTitle>
          <DialogDescription>
            To: <span className="font-medium text-foreground">{to || "no email on file"}</span>
          </DialogDescription>
        </DialogHeader>

        <div className="mt-4 space-y-4">
          <p className="rounded-lg bg-secondary/70 px-3 py-2 text-sm">
            {info.noPortfolioValue ? "The CRM has no portfolio value for this client yet. " : ""}
            Enter the investment this note is about. The email states no equity percentage.
          </p>

          {!info.riskCategory ? (
            <p className="rounded-lg border border-warning/50 bg-warning/5 px-3 py-2 text-sm">
              This client has no risk profile on record, and the note states it.{" "}
              <a href={`/dashboard/investors/${investorId}`} className="font-medium text-primary underline">
                Capture one on the client page
              </a>{" "}
              first.
            </p>
          ) : (
            <p className="text-sm">
              Risk profile: <span className="font-medium">{info.riskCategory}</span>
              {info.provisional && (
                <span className="block text-xs text-muted-foreground">
                  Suggested from the client’s age; they have not confirmed it.
                </span>
              )}
            </p>
          )}

          {rows.map((r, i) => (
            <div key={i} role="group" aria-label={`Scheme ${i + 1}`} className="space-y-2 rounded-lg border p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold">Scheme {i + 1}</span>
                {rows.length > 1 && (
                  <button type="button" className="btn-icon" aria-label={`Remove scheme ${i + 1}`} onClick={() => setRows((all) => all.filter((_, n) => n !== i))}>
                    <Trash2 className="size-4" />
                  </button>
                )}
              </div>
              <div>
                <label htmlFor={`sn-name-${i}`} className="mb-1 block text-xs font-medium">Scheme name *</label>
                <input id={`sn-name-${i}`} className="input-base w-full" maxLength={200} value={r.name} onChange={(e) => setRow(i, { name: e.target.value })} />
              </div>
              <div className="grid gap-2 sm:grid-cols-3">
                <div>
                  <label htmlFor={`sn-type-${i}`} className="mb-1 block text-xs font-medium">Type</label>
                  <SelectField id={`sn-type-${i}`} className="w-full" value={r.type} onChange={(e) => setRow(i, { type: e.target.value })}>
                    {INVESTMENT_TYPES.map((t) => <option key={t} value={t}>{INVESTMENT_TYPE_LABEL[t]}</option>)}
                  </SelectField>
                </div>
                <div>
                  <label htmlFor={`sn-amount-${i}`} className="mb-1 block text-xs font-medium">Amount (₹) *</label>
                  <input id={`sn-amount-${i}`} type="number" min="1" inputMode="decimal" className="input-base w-full" value={r.amount} onChange={(e) => setRow(i, { amount: e.target.value })} />
                </div>
                <div>
                  <label htmlFor={`sn-date-${i}`} className="mb-1 block text-xs font-medium">Date</label>
                  <input id={`sn-date-${i}`} type="date" className="input-base w-full" value={r.date} onChange={(e) => setRow(i, { date: e.target.value })} />
                </div>
              </div>
            </div>
          ))}
          {rows.length < MAX_SCHEMES && (
            <Button variant="ghost" icon={<Plus className="size-4" />} onClick={() => setRows((all) => [...all, emptyRow()])}>
              Add another scheme
            </Button>
          )}

          <div>
            <label htmlFor="sn-fit" className="mb-1 block text-xs font-medium">How it sits with their risk profile *</label>
            <SelectField id="sn-fit" className="w-full" value={fit} onChange={(e) => setFit(e.target.value)}>
              <option value="">Choose…</option>
              {FIT_CHOICES.map((f) => <option key={f} value={f}>{FIT_LABEL[f]}</option>)}
            </SelectField>
          </div>
          <div>
            <label htmlFor="sn-reason" className="mb-1 block text-xs font-medium">Why it was recommended *</label>
            <textarea
              id="sn-reason"
              className="input-base w-full"
              rows={4}
              maxLength={2000}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="For example: for your retirement goal in 15 years, which can absorb market swings."
            />
          </div>

          {err && <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">{err}</p>}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onBack}>Back</Button>
          <Button
            variant="primary"
            onClick={send}
            disabled={busy || blocked}
            icon={busy ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
          >
            {busy ? "Sending…" : "Send mail"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
