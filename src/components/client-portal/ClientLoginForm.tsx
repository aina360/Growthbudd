"use client";

import { useEffect, useRef, useState } from "react";
import { AlertCircle, ChevronRight, Loader2, Mail, Smartphone } from "lucide-react";
import { buttonClass } from "@/components/ui/button-class";
import { readContact, typedMobile } from "@/lib/client-portal/core";
import { cn } from "@/lib/utils";

type Step = { kind: "contact" } | { kind: "code"; sentTo: string } | { kind: "choose"; people: Array<{ id: string; name: string }> };
type Via = "mobile" | "email";
type Failure = Error & { retryInSeconds?: number };

const CODE_LENGTH = 6;
const INPUT = "input-base h-12 text-base";
const SUBMIT = buttonClass("primary", "lg", "h-12 w-full text-base");

export function ClientLoginForm({ firmId, firmName, mobile }: { firmId: string; firmName: string; mobile: boolean }) {
  const [via, setVia] = useState<Via>(mobile ? "mobile" : "email");
  const [typed, setTyped] = useState<Record<Via, string>>({ mobile: "", email: "" });
  const [code, setCode] = useState("");
  const [step, setStep] = useState<Step>({ kind: "contact" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resendAt, setResendAt] = useState(0);
  const [now, setNow] = useState(0);
  const sent = useRef<{ contact: string; sentTo: string } | null>(null);
  const codeInput = useRef<HTMLInputElement>(null);

  const contact = typed[via].trim();
  const wait = Math.max(0, Math.ceil((resendAt - now) / 1000));

  // Counts down to "Send a new code" while there is something to count.
  useEffect(() => {
    if (resendAt <= Date.now()) return;
    const t = setInterval(() => { setNow(Date.now()); if (Date.now() >= resendAt) clearInterval(t); }, 1000);
    return () => clearInterval(t);
  }, [resendAt]);

  function holdResend(seconds: number) {
    const t = Date.now();
    setNow(t);
    setResendAt(t + seconds * 1000);
  }

  async function post(path: string, body: Record<string, unknown>) {
    const res = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ firmId, ...body }) });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(json.error ?? "Something went wrong. Please try again."), { retryInSeconds: json.retryInSeconds }) as Failure;
    return json;
  }

  /** Signed in: the button stays busy until the portfolio opens. */
  function done() {
    document.cookie = `mfd_client_firm=${firmId}; path=/; max-age=31536000; samesite=lax`;
    window.location.href = "/client";
  }

  async function send() {
    setError(null);
    if (!readContact(contact) || (via === "mobile") === contact.includes("@")) {
      setError(via === "mobile" ? "Enter your 10-digit mobile number." : "Enter your email address.");
      return;
    }
    // Back from "Change" with the same number: the code already sent still works.
    if (step.kind === "contact" && sent.current?.contact === contact && resendAt > Date.now()) {
      setCode("");
      setStep({ kind: "code", sentTo: sent.current.sentTo });
      return;
    }
    setBusy(true);
    try {
      const j = await post("/api/client/auth/send", { contact });
      sent.current = { contact, sentTo: j.sentTo };
      holdResend(j.resendInSeconds ?? 60);
      setCode("");
      setStep({ kind: "code", sentTo: j.sentTo });
      codeInput.current?.focus();
    } catch (err) {
      const f = err as Failure;
      if (f.retryInSeconds) holdResend(f.retryInSeconds);
      setError(f.message);
    } finally { setBusy(false); }
  }

  async function verify(value: string) {
    if (busy) return;
    setBusy(true); setError(null);
    try {
      const j = await post("/api/client/auth/verify", { contact, code: value });
      if (j.choose) { setStep({ kind: "choose", people: j.choose }); setBusy(false); }
      else done();
    } catch (err) {
      setError((err as Error).message);
      setCode("");
      setBusy(false);
      codeInput.current?.focus();
    }
  }

  async function choose(investorId: string) {
    setBusy(true); setError(null);
    try { await post("/api/client/auth/choose", { contact, investorId }); done(); }
    catch (err) { setError((err as Error).message); setStep({ kind: "contact" }); sent.current = null; setBusy(false); }
  }

  const problem = error ? (
    <p id="client-login-error" role="alert" className="flex items-start gap-2 rounded-lg bg-destructive/10 px-3 py-2.5 text-sm text-destructive">
      <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden /> {error}
    </p>
  ) : null;

  if (step.kind === "choose") {
    return (
      <div className="space-y-5">
        <Heading title="Who is signing in?">Your family shares this {via === "mobile" ? "number" : "email"}.</Heading>
        <ul className="space-y-2">
          {step.people.map((p) => (
            <li key={p.id}>
              <button
                type="button" disabled={busy} onClick={() => choose(p.id)}
                className="flex w-full items-center gap-3 rounded-xl border p-3 text-left transition-colors hover:border-primary/40 hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-50"
              >
                <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full bg-primary/10 font-semibold text-primary">{p.name.slice(0, 1).toUpperCase()}</span>
                <span className="min-w-0 flex-1 truncate text-base font-medium">{p.name}</span>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
        {problem}
      </div>
    );
  }

  if (step.kind === "code") {
    return (
      <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); if (code.length === CODE_LENGTH) void verify(code); }}>
        <Heading title="Enter the code">
          If <span className="whitespace-nowrap font-medium text-foreground">{step.sentTo}</span> is on our records, a 6-digit code is on its way.{" "}
          <button type="button" className="min-h-6 font-medium text-primary hover:underline" disabled={busy} onClick={() => { setStep({ kind: "contact" }); setError(null); }}>Change</button>
        </Heading>
        {/* One real input under six drawn boxes, so autofill from the SMS, paste and screen readers all work. */}
        <div className="group relative">
          <div aria-hidden className="grid grid-cols-6 gap-2">
            {Array.from({ length: CODE_LENGTH }, (_, i) => (
              <span
                key={i}
                className={cn(
                  "grid h-14 place-items-center rounded-xl border bg-card text-2xl font-semibold tabular-nums transition-colors",
                  code[i] && "border-primary/40 bg-primary/5",
                  i === Math.min(code.length, CODE_LENGTH - 1) && "group-focus-within:border-primary group-focus-within:ring-2 group-focus-within:ring-primary/20",
                  error && "border-destructive/50",
                )}
              >{code[i] ?? ""}</span>
            ))}
          </div>
          <input
            ref={codeInput} value={code} readOnly={busy} autoFocus
            onChange={(e) => {
              const next = e.target.value.replace(/\D/g, "").slice(0, CODE_LENGTH);
              setCode(next); setError(null);
              if (next.length === CODE_LENGTH) void verify(next);
            }}
            aria-label="6-digit code" aria-invalid={!!error} aria-describedby={error ? "client-login-error" : undefined}
            inputMode="numeric" autoComplete="one-time-code"
            className="absolute inset-0 size-full cursor-text text-base opacity-0"
          />
        </div>
        {problem}
        <button type="submit" className={SUBMIT} disabled={busy || code.length !== CODE_LENGTH}>
          {busy ? <><Loader2 className="size-4 animate-spin" aria-hidden /> Checking…</> : "Sign in"}
        </button>
        <div className="space-y-2 text-center text-sm text-muted-foreground">
          {wait > 0
            ? <p className="tabular-nums">Send a new code in {wait > 90 ? `${Math.ceil(wait / 60)} min` : `${wait}s`}</p>
            : <button type="button" className="min-h-6 font-medium text-primary hover:underline" onClick={send} disabled={busy}>Send a new code</button>}
          <p className="text-xs">Never share this code. {firmName} will never ask for it.</p>
        </div>
      </form>
    );
  }

  return (
    <form className="space-y-5" noValidate onSubmit={(e) => { e.preventDefault(); void send(); }}>
      <Heading title="Sign in">We&apos;ll send you a 6-digit code. No password needed.</Heading>
      {mobile && (
        <div className="grid grid-cols-2 gap-1 rounded-xl bg-secondary p-1" role="group" aria-label="Sign in with">
          {(["mobile", "email"] as const).map((v) => {
            const Icon = v === "mobile" ? Smartphone : Mail;
            return (
              <button
                key={v} type="button" aria-pressed={via === v} onClick={() => { setVia(v); setError(null); }}
                className={cn(
                  "flex h-10 items-center justify-center gap-2 rounded-lg text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                  via === v ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                )}
              ><Icon className="size-4" aria-hidden /> {v === "mobile" ? "Mobile" : "Email"}</button>
            );
          })}
        </div>
      )}
      <label className="block space-y-1.5">
        <span className="text-sm font-medium">{via === "mobile" ? "Registered mobile number" : "Registered email"}</span>
        <span className="relative block">
          {via === "mobile" && <span aria-hidden className="absolute inset-y-0 left-0 grid w-14 place-items-center border-r text-base text-muted-foreground">+91</span>}
          <input
            key={via} type={via === "mobile" ? "tel" : "email"} value={typed[via]} disabled={busy} autoFocus
            onChange={(e) => { const v = e.target.value; setTyped((t) => ({ ...t, [via]: via === "mobile" ? typedMobile(v) : v })); setError(null); }}
            placeholder={via === "mobile" ? "10-digit number" : "name@example.com"}
            inputMode={via === "mobile" ? "numeric" : "email"} autoComplete={via === "mobile" ? "tel-national" : "email"}
            aria-invalid={!!error} aria-describedby={error ? "client-login-error" : undefined}
            className={cn(INPUT, via === "mobile" && "pl-16 tabular-nums")}
          />
        </span>
      </label>
      {problem}
      <button type="submit" className={SUBMIT} disabled={busy}>
        {busy ? <><Loader2 className="size-4 animate-spin" aria-hidden /> Sending…</> : "Send code"}
      </button>
      <p className="text-center text-xs text-muted-foreground">Changed your number or email? Ask your relationship manager to update it.</p>
    </form>
  );
}

function Heading({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
      <p className="text-sm leading-relaxed text-muted-foreground">{children}</p>
    </div>
  );
}
