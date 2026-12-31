"use client";

/** The client checks the insurer's proposal: open it, then confirm it or say what is wrong. */

import { useState } from "react";
import { FileText } from "lucide-react";
import { formatMoneyFull } from "@/lib/format";
import type { PublicCheck } from "@/lib/insurance/issuance/client-form";
import { PublicLinkMessage } from "./PublicLinkShell";

export function ProposalCheck({ token, check: c }: { token: string; check: Extract<PublicCheck, { client: string }> }) {
  const url = `/api/public/insurance-check/${token}`;
  const [state, setState] = useState(c.state), [asking, setAsking] = useState(false), [note, setNote] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState("");
  async function answer(ok: boolean) {
    if (!ok && !note.trim()) return setError("Please write what to correct.");
    setBusy(true); setError("");
    try {
      const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ok, note: note.trim() }) });
      if (res.ok) setState(ok ? "confirmed" : "asked");
      else setError((await res.json().catch(() => ({}))).error ?? "Please try again.");
    } catch {
      setError("Please check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }
  if (state === "confirmed") return <PublicLinkMessage title="Confirmed. Thank you." text={`We will send you the payment step for ${c.insurer} next.`} />;
  if (state === "asked") return <PublicLinkMessage title="Thank you. We have your correction." text={`We will ask ${c.insurer} to correct it and send you the new proposal.`} />;
  const facts: Array<[string, string]> = [["Insurer", c.insurer], ["Policy", c.policy], ["Plan", c.plan ?? ""], ["Sum insured", c.sumInsured ? formatMoneyFull(c.sumInsured) : ""], ["Premium", c.premium ? formatMoneyFull(c.premium) : ""]];
  return (
    <div className="rounded-lg bg-white p-5 shadow sm:p-6">
      <h1 className="text-xl font-semibold">Please check your proposal</h1>
      <p className="mt-1 text-sm text-muted-foreground">{c.client}</p>
      <dl className="mt-4 divide-y text-sm">{facts.filter(([, v]) => v).map(([k, v]) => <div key={k} className="flex justify-between gap-4 py-2"><dt className="text-muted-foreground">{k}</dt><dd className="text-right font-medium">{v}</dd></div>)}</dl>
      <a href={url} target="_blank" rel="noopener noreferrer" className="btn-secondary mt-4 flex w-full items-center justify-center gap-2"><FileText className="size-4" aria-hidden /> Open the proposal</a>
      <p className="mt-4 text-sm">Check your name, date of birth, address, nominee and cover.</p>
      {asking ? (
        <div className="mt-4">
          <label htmlFor="what" className="text-sm font-medium">What should be corrected?</label>
          <textarea id="what" rows={4} className="input-base mt-1.5 w-full" value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} aria-invalid={!!error} aria-describedby={error ? "check-error" : undefined} />
          <div className="mt-3 flex gap-2"><button type="button" className="btn-primary flex-1" disabled={busy} onClick={() => void answer(false)}>{busy ? "Sending…" : "Send"}</button><button type="button" className="btn-secondary" disabled={busy} onClick={() => { setAsking(false); setError(""); }}>Back</button></div>
        </div>
      ) : (
        <div className="mt-4 grid gap-2 sm:grid-cols-2">
          <button type="button" className="btn-primary" disabled={busy} onClick={() => void answer(true)}>{busy ? "Sending…" : "Everything is correct"}</button>
          <button type="button" className="btn-secondary" disabled={busy} onClick={() => setAsking(true)}>Something is wrong</button>
        </div>
      )}
      {error && <p id="check-error" role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
    </div>
  );
}
