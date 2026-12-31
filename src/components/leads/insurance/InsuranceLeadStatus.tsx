"use client";

/** An insurance lead's status, picked by hand. Converted comes from "Convert to client". */

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Field } from "@/components/ui/Field";
import { insuranceLeadStatus, JUNK_REASON, LOST_REASONS, OPEN_STATUS_KEYS, PICKABLE_STATUSES, productAndNature, type LeadStatusKey } from "@/lib/insurance/leads/core";

const OTHER = "Other";

export function InsuranceLeadStatus({ lead, canEdit }: {
  lead: { id: string; stage: string; lostReason: string | null; insuranceProduct: string | null; policyNature: string | null; companyName: string | null; converted: boolean; clientInvestorId: string | null };
  canEdit: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<LeadStatusKey | null>(null);
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const [typed, setTyped] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const now = lead.converted ? { key: "converted" as const, label: "Converted" } : insuranceLeadStatus(lead);
  const locked = !canEdit || lead.converted || busy !== null;

  async function save(status: LeadStatusKey, why: string | null = null) {
    setBusy(status);
    setErr(null);
    try {
      const res = await fetch(`/api/leads/${lead.id}/insurance-status`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ status, reason: why }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { setErr(j.error ?? "The status could not be saved."); return; }
      setAsking(false);
      router.refresh();
    } catch {
      setErr("No connection. Try again.");
    } finally {
      setBusy(null);
    }
  }

  const facts = [productAndNature(lead), lead.companyName].filter(Boolean).join(" · ");
  const why = reason === OTHER ? typed.trim() : reason;
  return (
    <Card className="space-y-3 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold">Status</h2>
        <span className="text-sm text-muted-foreground">
          {facts}
          {lead.clientInvestorId && !lead.converted && <> · <Link href={`/dashboard/investors/${lead.clientInvestorId}`} className="font-medium text-primary hover:underline">Client</Link></>}
        </span>
      </div>
      <div className="flex flex-wrap gap-2">
        {PICKABLE_STATUSES.map((s) => {
          const on = now?.key === s.key;
          const closing = !OPEN_STATUS_KEYS.includes(s.key);
          return (
            <button
              key={s.key} type="button" aria-pressed={on} disabled={locked || on}
              onClick={() => (s.key === "lost" ? setAsking(true) : save(s.key))}
              className={`rounded-full border px-3 py-1.5 text-sm font-medium transition-colors ${
                on ? (closing ? "border-destructive bg-destructive text-destructive-foreground" : "border-primary bg-primary text-primary-foreground")
                  : "border-border bg-card hover:bg-secondary disabled:opacity-50"}`}
            >
              {busy === s.key ? "Saving…" : s.label}
            </button>
          );
        })}
      </div>
      {now?.key === "lost" && lead.lostReason && lead.lostReason !== JUNK_REASON && <p className="text-sm text-muted-foreground">Lost: {lead.lostReason}</p>}
      {asking && (
        <div className="grid gap-3 rounded-lg bg-secondary/60 p-3 sm:grid-cols-2">
          <Field label="Why was it lost?" required>
            {(id) => (
            <select id={id} className="input-base" value={reason} onChange={(e) => setReason(e.target.value)}>
              <option value="">Choose a reason</option>
              {[...LOST_REASONS, OTHER].map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
            )}
          </Field>
          {reason === OTHER && (
            <Field label="Reason" required>
              {(id) => <input id={id} className="input-base" maxLength={300} value={typed} onChange={(e) => setTyped(e.target.value)} />}
            </Field>
          )}
          <div className="flex gap-2 sm:col-span-2">
            <Button size="sm" onClick={() => setAsking(false)}>Cancel</Button>
            <Button size="sm" variant="primary" disabled={!why || locked} loading={busy === "lost"} onClick={() => save("lost", why)}>Mark lost</Button>
          </div>
        </div>
      )}
      {err && <p role="alert" className="text-sm text-destructive">{err}</p>}
    </Card>
  );
}
