"use client";

/**
 * The popup that asks for the schemes when a suitability note is sent to a
 * client whose portfolio has no value in the CRM yet. The chosen template is
 * sent; what is given here fills its own blanks, and the equity share is worked
 * out from the schemes. Both
 * "send a template" dialogs use it: `useManualSuitability` says when to swap.
 */

import { useEffect, useState } from "react";
import { Loader2, Plus, Send, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { SelectField } from "@/components/ui/SelectField";
import { SchemeAutocomplete } from "@/components/mf/SchemeAutocomplete";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import {
  INVESTMENT_TYPES,
  INVESTMENT_TYPE_LABEL,
  MAX_SCHEMES,
  SuitabilityDetails,
  equityShare,
  suitabilityEmailVariables,
} from "@/lib/comms/suitability-email";

export type SuitabilityInfo = {
  noPortfolioValue: boolean;
  riskCategory: string | null;
  band: string | null;
  profiledOn: string | null;
  provisional: boolean;
};

/**
 * `info` is set when the chosen template states the equity share and the client
 * has no portfolio value. `checking` holds the Send button while that is being
 * found out. A failed check changes nothing: the send itself still refuses.
 */
export function useManualSuitability(type: "investor" | "lead", id: string, quotesExposure: boolean) {
  const [state, setState] = useState<{ checking: boolean; info: SuitabilityInfo | null }>({ checking: false, info: null });
  useEffect(() => {
    if (type !== "investor" || !quotesExposure) {
      setState({ checking: false, info: null });
      return;
    }
    let live = true;
    setState({ checking: true, info: null });
    fetch(`/api/investors/${id}/suitability-email`, { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<SuitabilityInfo>) : null))
      .then((info) => live && setState({ checking: false, info: info?.noPortfolioValue ? info : null }))
      .catch(() => live && setState({ checking: false, info: null }));
    return () => { live = false; };
  }, [type, id, quotesExposure]);
  return state;
}

// `key` keeps each row's scheme box its own when a row above it is removed.
type Row = { key: number; name: string; category: string; type: string; amount: string; date: string };
const emptyRow = (key: number): Row => ({ key, name: "", category: "", type: "", amount: "", date: "" });

export function SuitabilityDetailsDialog({
  investorId,
  template,
  name,
  to,
  info,
  onBack,
  onClose,
  onSent,
}: {
  investorId: string;
  template: { key: string; name: string };
  name?: string;
  to?: string | null;
  info: SuitabilityInfo;
  onBack: () => void;
  onClose: () => void;
  onSent: (message: string) => void;
}) {
  const [rows, setRows] = useState<Row[]>([emptyRow(0)]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const setRow = (i: number, patch: Partial<Row>) => setRows((all) => all.map((r, n) => (n === i ? { ...r, ...patch } : r)));
  const noProfile = !info.riskCategory || !info.band;
  // The note says holdings sit outside the range, so say when the typed figure does not.
  const [floor, ceiling] = (info.band ?? "").replace("%", "").split("-").map(Number);
  const named = rows.filter((r) => r.name.trim());
  const share = named.length ? equityShare(named) : null;
  const inRange = !!share && share.pct !== null && share.pct >= floor && share.pct <= ceiling;

  async function send() {
    const parsed = SuitabilityDetails.safeParse({ schemes: rows });
    if (!parsed.success) { setErr(parsed.error.issues[0]?.message ?? "Check the details."); return; }
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch("/api/comms/email-thread", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          mode: "template",
          type: "investor",
          id: investorId,
          templateKey: template.key,
          variables: suitabilityEmailVariables(parsed.data, info.profiledOn),
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErr(res.status === 403 ? "You don’t have permission to send messages to clients. Ask your firm admin to enable it for you." : (j.error ?? "Could not send"));
        return;
      }
      if (j.status === "skipped") {
        setErr(`Not sent: ${j.skipped?.detail ?? j.skipped?.reason ?? "the consent or compliance check stopped it"}.`);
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
          <DialogTitle>{template.name}{name ? ` · ${name}` : ""}</DialogTitle>
          <DialogDescription>
            To: <span className="font-medium text-foreground">{to || "no email on file"}</span>
          </DialogDescription>
        </DialogHeader>

        <div className="mt-4 space-y-4">
          <p className="rounded-lg bg-secondary/70 px-3 py-2 text-sm">
            The CRM has no portfolio value for this client yet. Add the schemes this email is about; the rest of it
            stays as it is.
          </p>

          {noProfile ? (
            <p className="rounded-lg border border-warning/50 bg-warning/5 px-3 py-2 text-sm">
              This client has no risk profile on record, and the email states it.{" "}
              <a href={`/dashboard/investors/${investorId}`} className="font-medium text-primary underline">
                Capture one on the client page
              </a>{" "}
              first.
            </p>
          ) : (
            <p className="text-sm">
              Risk category: <span className="font-medium">{info.riskCategory}</span> · usual equity range{" "}
              <span className="font-medium">{info.band}</span>
              {info.provisional && (
                <span className="block text-xs text-muted-foreground">
                  Suggested from the client’s age. The email may say they signed it.
                </span>
              )}
            </p>
          )}

          {rows.map((r, i) => (
            <div key={r.key} role="group" aria-label={`Scheme ${i + 1}`} className="space-y-2 rounded-lg border p-3">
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
                <SchemeAutocomplete
                  id={`sn-name-${i}`}
                  allowFreeText
                  placeholder="Search the Scheme Master, or type the name…"
                  onSelect={(s) => setRow(i, { name: s.schemeName, category: s.category ?? "" })}
                  onQueryChange={(typed) => setRow(i, { name: typed, category: "" })}
                />
              </div>
              <div className="grid gap-2 sm:grid-cols-3">
                <div>
                  <label htmlFor={`sn-type-${i}`} className="mb-1 block text-xs font-medium">Type</label>
                  <SelectField id={`sn-type-${i}`} className="w-full" value={r.type} onChange={(e) => setRow(i, { type: e.target.value })}>
                    <option value="">Not stated</option>
                    {INVESTMENT_TYPES.map((t) => <option key={t} value={t}>{INVESTMENT_TYPE_LABEL[t]}</option>)}
                  </SelectField>
                </div>
                <div>
                  <label htmlFor={`sn-amount-${i}`} className="mb-1 block text-xs font-medium">Amount (₹)</label>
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
            <Button variant="ghost" icon={<Plus className="size-4" />} onClick={() => setRows((all) => [...all, emptyRow(Math.max(...all.map((r) => r.key)) + 1)])}>
              Add another scheme
            </Button>
          )}

          {share && (
            <div className="rounded-lg bg-secondary/70 px-3 py-2 text-sm" aria-live="polite">
              {share.pct === null ? (
                <>The “Equity exposure today” row will be left out: {share.why}.</>
              ) : (
                <>Equity exposure in the email: <span className="font-semibold">{share.pct}%</span>, worked out from these schemes.</>
              )}
              {inRange && (
                <p className="mt-1 text-xs text-warning-foreground">
                  This is within the usual range, but the email says some holdings sit outside it.
                </p>
              )}
            </div>
          )}

          {err && <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">{err}</p>}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onBack}>Back</Button>
          <Button
            variant="primary"
            onClick={send}
            disabled={busy || noProfile || !to}
            icon={busy ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
          >
            {busy ? "Sending…" : "Send mail"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
