"use client";

/** An insurance lead becomes a client: the client they already are, or a new one with only a name. */

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { CONVERT_CLIENT_TYPES, clientTypeForLead } from "@/lib/leads/conversion";
import { lineOfLeadProduct } from "@/lib/insurance/leads/core";

export type ConvertLead = {
  id: string; name: string; phone?: string | null; email?: string | null; leadType?: string | null;
  companyName?: string | null; insuranceProduct?: string | null;
  /** The client it was opened for, from their page; the lead carries their name. */
  clientInvestorId?: string | null;
};
type Match = { id?: string; name?: string; rmName?: string | null; matchedOn: string[]; outsideBook?: boolean };
const NEW = "new";

export function InsuranceConvertDialog({ lead, onClose, onDone }: { lead: ConvertLead; onClose: () => void; onDone: (investorId: string) => void }) {
  const forCompany = !!lead.companyName && lineOfLeadProduct(lead.insuranceProduct) === "commercial";
  const [matches, setMatches] = useState<Match[] | null>(lead.clientInvestorId ? [{ id: lead.clientInvestorId, name: lead.name, matchedOn: [] }] : null);
  const [pick, setPick] = useState(lead.clientInvestorId ?? NEW);
  const [name, setName] = useState(forCompany ? lead.companyName! : lead.name);
  const [type, setType] = useState<string>(() => (forCompany ? "corporate" : clientTypeForLead(lead.leadType)));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (lead.clientInvestorId) return;
    let gone = false;
    const phone = (lead.phone ?? "").replace(/[^0-9]/g, "").length >= 10 ? lead.phone : undefined;
    const email = lead.email?.trim() || undefined;
    if (!phone && !email) { setMatches([]); return; }
    fetch("/api/leads/check-duplicate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ phone, email }) })
      .then((r) => (r.ok ? r.json() : { clients: [] }))
      .then((j) => {
        if (gone) return;
        const found: Match[] = j.clients ?? [];
        setMatches(found);
        const first = found.find((m) => m.id);
        if (first?.id) setPick(first.id);
      })
      .catch(() => { if (!gone) setMatches([]); });
    return () => { gone = true; };
  }, [lead.clientInvestorId, lead.phone, lead.email]);

  async function convert() {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/leads/${lead.id}/convert`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(pick === NEW ? { clientName: name.trim(), investorCategory: type } : { linkInvestorId: pick }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { setErr(j.error ?? "This lead could not be converted."); return; }
      onDone(j.investorId);
    } catch {
      setErr("No connection. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const own = (matches ?? []).filter((m) => m.id);
  const others = (matches ?? []).filter((m) => m.outsideBook);
  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Convert to client" className="card-surface w-full max-w-md space-y-4 p-5" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-base font-semibold">Convert to client</h2>
        {matches === null && <p className="text-sm text-muted-foreground">Checking your clients…</p>}
        {others.length > 0 && (
          <p className="rounded-lg border border-warning/50 bg-warning/5 px-3 py-2 text-sm">
            Another team member already has a client with this {others[0].matchedOn.join(" and ")}. Check with them before you add a new one.
          </p>
        )}
        {own.length > 0 && (
          <div className="space-y-2" role="radiogroup" aria-label="Client">
            {own.map((m) => (
              <label key={m.id} className="flex cursor-pointer items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm">
                <input type="radio" name="client" className="accent-primary" checked={pick === m.id} onChange={() => setPick(m.id!)} />
                <span className="min-w-0 flex-1 truncate font-medium">{m.name}</span>
                {m.matchedOn.length > 0 && <span className="text-xs text-muted-foreground">same {m.matchedOn.join(" and ")}</span>}
              </label>
            ))}
            <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm">
              <input type="radio" name="client" className="accent-primary" checked={pick === NEW} onChange={() => setPick(NEW)} />
              New client
            </label>
          </div>
        )}
        {matches !== null && pick === NEW && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Client name" required>
              {(id) => <input id={id} className="input-base" value={name} onChange={(e) => setName(e.target.value)} />}
            </Field>
            <Field label="Client type">
              {(id) => (
              <select id={id} className="input-base" value={type} onChange={(e) => setType(e.target.value)}>
                {CONVERT_CLIENT_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </select>
              )}
            </Field>
          </div>
        )}
        {err && <p role="alert" className="text-sm text-destructive">{err}</p>}
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} disabled={matches === null || (pick === NEW && name.trim().length < 2)} onClick={convert}>
            {pick === NEW ? "Create client" : "Use this client"}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
