"use client";

import { useState } from "react";
import { buttonClass } from "@/components/ui/button-class";

type Step = { kind: "contact" } | { kind: "code"; sentTo: string } | { kind: "choose"; people: Array<{ id: string; name: string }> };

export function ClientLoginForm({ firmId }: { firmId: string }) {
  const [contact, setContact] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<Step>({ kind: "contact" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function post(path: string, body: Record<string, unknown>) {
    const res = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ firmId, ...body }) });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error ?? "Something went wrong. Please try again.");
    return json;
  }

  function done() {
    document.cookie = `mfd_client_firm=${firmId}; path=/; max-age=31536000; samesite=lax`;
    window.location.href = "/client";
  }

  async function send(e?: React.FormEvent) {
    e?.preventDefault();
    setBusy(true); setError(null);
    try {
      const j = await post("/api/client/auth/send", { contact });
      setStep({ kind: "code", sentTo: j.sentTo });
      setCode("");
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const j = await post("/api/client/auth/verify", { contact, code });
      if (j.choose) setStep({ kind: "choose", people: j.choose });
      else done();
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }

  async function choose(investorId: string) {
    setBusy(true); setError(null);
    try { await post("/api/client/auth/choose", { contact, investorId }); done(); }
    catch (err) { setError((err as Error).message); setStep({ kind: "contact" }); }
    finally { setBusy(false); }
  }

  return (
    <div className="space-y-4">
      {step.kind === "contact" && (
        <form onSubmit={send} className="space-y-3">
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">Mobile number or email</span>
            <input
              className="input-base w-full" value={contact} onChange={(e) => setContact(e.target.value)}
              placeholder="98765 43210" autoComplete="username" inputMode="email" autoFocus required
            />
          </label>
          <p className="text-2xs text-muted-foreground">Use the mobile or email registered with us.</p>
          <button type="submit" className={buttonClass("primary", "md") + " w-full"} disabled={busy || contact.trim().length < 5}>
            {busy ? "Sending…" : "Send code"}
          </button>
        </form>
      )}

      {step.kind === "code" && (
        <form onSubmit={verify} className="space-y-3">
          <p className="text-sm">If <span className="font-medium">{step.sentTo}</span> is on our records, a 6-digit code is on its way.</p>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">Code</span>
            <input
              className="input-base w-full tracking-widest text-center text-lg" value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              inputMode="numeric" autoComplete="one-time-code" autoFocus required
            />
          </label>
          <button type="submit" className={buttonClass("primary", "md") + " w-full"} disabled={busy || code.length !== 6}>
            {busy ? "Checking…" : "Sign in"}
          </button>
          <div className="flex justify-between text-sm">
            <button type="button" className="text-primary hover:underline" onClick={() => { setStep({ kind: "contact" }); setError(null); }}>Change number</button>
            <button type="button" className="text-primary hover:underline" onClick={() => send()} disabled={busy}>Send again</button>
          </div>
        </form>
      )}

      {step.kind === "choose" && (
        <div className="space-y-3">
          <p className="text-sm">This contact is shared by your family. Who is signing in?</p>
          <div className="space-y-2">
            {step.people.map((p) => (
              <button key={p.id} type="button" className={buttonClass("secondary", "md") + " w-full justify-start"} disabled={busy} onClick={() => choose(p.id)}>
                {p.name}
              </button>
            ))}
          </div>
        </div>
      )}

      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
    </div>
  );
}
