"use client";

/**
 * The client half of /rp/[token] — the firm's general risk-profile link.
 *
 * Asks for the PAN and mobile number the firm holds, posts them to
 * /api/public/risk-profile/general and, on a match, offers the client's own
 * questionnaire (/r/<token>): a first profile, or an update of the one on file.
 */

import { useState, type ReactNode } from "react";
import { ArrowRight, Loader2 } from "lucide-react";
import { PrivacyNoticeLink } from "@/components/privacy/PrivacyNoticeLink";
import { formatDate } from "@/lib/format";

type Firm = { name: string; logoUrl: string | null; primaryColor: string | null; arn: string | null; tenantId: string };

const INPUT =
  "w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring";

export function GeneralRiskLookup({ token, firm }: { token: string; firm: Firm }) {
  const brand = firm.primaryColor || "#1e3a8a";
  const [pan, setPan] = useState("");
  const [mobile, setMobile] = useState("");
  // Honeypot: a person never sees it, a form-filling bot fills it.
  const [hp, setHp] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [found, setFound] = useState<{ path: string; mode: "fresh" | "reprofile"; profiledAt: string | null } | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      const res = await fetch("/api/public/risk-profile/general", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token, pan, mobile, website: hp || undefined }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErr(j.error ?? "That didn't work. Please try again.");
        return;
      }
      setFound({ path: j.path, mode: j.mode, profiledAt: j.profiledAt ?? null });
    } catch {
      setErr("Please check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen bg-secondary px-4 py-8 sm:py-12">
      <div className="mx-auto max-w-xl overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
        <div className="flex items-center gap-3 px-6 py-5 text-white sm:px-8" style={{ backgroundColor: brand }}>
          {firm.logoUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={firm.logoUrl} alt="" className="h-10 w-auto rounded bg-white p-1" />
          )}
          <h1 className="text-base font-semibold">{firm.name}</h1>
        </div>

        {found ? (
          <div className="space-y-4 p-6 sm:p-8">
            <h2 className="text-xl font-semibold text-foreground">
              {found.mode === "reprofile" ? "Update your risk profile" : "Let's find your risk profile"}
            </h2>
            <p className="text-sm text-muted-foreground">
              {found.mode === "reprofile" ? (
                <>
                  We have your details. Your last risk profile was signed
                  {found.profiledAt ? <> on <strong className="text-foreground">{formatDate(found.profiledAt)}</strong></> : null}.
                  Answering again replaces it with a fresh one.
                </>
              ) : (
                <>We have your details. A short questionnaire tells us how much risk suits you; your answers are saved to your record with {firm.name}.</>
              )}
            </p>
            <p className="text-xs text-muted-foreground">
              This page is open for 24 hours. You will be asked for a code we email you before your answers are saved.
            </p>
            <a
              href={found.path}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white"
              style={{ backgroundColor: brand }}
            >
              {found.mode === "reprofile" ? "Update my risk profile" : "Start my risk profile"}
              <ArrowRight className="size-4" aria-hidden />
            </a>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-4 p-6 sm:p-8" noValidate>
            <div>
              <h2 className="text-xl font-semibold text-foreground">Your risk profile</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Enter the PAN and mobile number {firm.name} has on record for you. If you already have a risk profile,
                you can update it; if not, you can complete one now.
              </p>
            </div>

            <input
              type="text"
              name="website"
              tabIndex={-1}
              autoComplete="off"
              value={hp}
              onChange={(e) => setHp(e.target.value)}
              aria-hidden="true"
              style={{ position: "absolute", left: "-10000px", width: "1px", height: "1px", opacity: 0 }}
            />

            <Field id="rp-pan" label="PAN" required>
              <input
                id="rp-pan"
                className={INPUT}
                value={pan}
                onChange={(e) => setPan(e.target.value.toUpperCase())}
                maxLength={20}
                placeholder="ABCDE1234F"
                autoComplete="off"
                autoCapitalize="characters"
                required
              />
            </Field>
            <Field id="rp-mobile" label="Mobile number" required>
              <input
                id="rp-mobile"
                type="tel"
                inputMode="tel"
                className={INPUT}
                value={mobile}
                onChange={(e) => setMobile(e.target.value)}
                maxLength={20}
                placeholder="98765 43210"
                autoComplete="tel"
                required
              />
            </Field>

            {err && (
              <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
                {err}
              </p>
            )}

            <button
              type="submit"
              disabled={busy || !pan.trim() || !mobile.trim()}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
              style={{ backgroundColor: brand }}
            >
              {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
              {busy ? "Checking…" : "Continue"}
            </button>
            <p className="text-xs text-muted-foreground">
              Your details are used only to find your record and keep your risk profile up to date.
            </p>
          </form>
        )}

        <div className="border-t border-border px-6 py-3 text-xs text-muted-foreground sm:px-8">
          {firm.name}
          {firm.arn && <> · AMFI-registered Mutual Fund Distributor · ARN-{firm.arn.replace(/^ARN-?/i, "")}</>}
        </div>
      </div>
      <PrivacyNoticeLink tenantId={firm.tenantId} firmName={firm.name} className="mt-4" />
    </main>
  );
}

function Field({ id, label, required, children }: { id: string; label: string; required?: boolean; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-xs font-medium text-muted-foreground">
        {label}
        {required && <span className="text-destructive"> *</span>}
      </label>
      {children}
    </div>
  );
}
