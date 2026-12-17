"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { buttonClass } from "@/components/ui/button-class";

const REQUEST_TYPES: Array<[string, string]> = [
  ["statement_request", "Account statement"],
  ["capital_gain_report", "Capital gains statement"],
  ["nominee_update", "Change nominee"],
  ["bank_update", "Change bank account"],
  ["contact_update", "Change mobile or email"],
  ["kyc_update", "KYC update"],
  ["complaint", "Complaint"],
  ["other", "Something else"],
];

export function NewRequestForm() {
  const router = useRouter();
  const [type, setType] = useState("statement_request");
  const [subject, setSubject] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    const res = await fetch("/api/client/requests", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ type, subject: subject.trim(), description: description.trim() || undefined }),
    });
    const j = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setMsg({ ok: false, text: j.error ?? "Could not send." }); return; }
    setMsg({ ok: true, text: `Request ${j.ticketNo} raised. We will update you here.` });
    setSubject(""); setDescription("");
    router.refresh();
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">Type</span>
          <select className="input-base w-full" value={type} onChange={(e) => setType(e.target.value)}>
            {REQUEST_TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">Subject</span>
          <input className="input-base w-full" value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={160} required />
        </label>
      </div>
      <label className="block space-y-1.5">
        <span className="text-sm font-medium">Details</span>
        <textarea className="input-base w-full min-h-[5rem]" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} />
      </label>
      {type === "nominee_update" || type === "bank_update" || type === "contact_update" ? (
        <p className="text-2xs text-muted-foreground">Changes to a folio are made by the fund house. We will send you the form and help you sign it.</p>
      ) : null}
      <div className="flex items-center justify-between gap-3">
        {msg ? <p className={msg.ok ? "text-sm text-success" : "text-sm text-destructive"} role="status">{msg.text}</p> : <span />}
        <button type="submit" className={buttonClass("primary", "sm")} disabled={busy || subject.trim().length < 3}>{busy ? "Sending…" : "Raise request"}</button>
      </div>
    </form>
  );
}

export function FamilyShareToggle({ headName, shared }: { headName: string; shared: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm">{shared ? `${headName} can see your investments.` : `${headName} cannot see your investments.`}</p>
      <button
        type="button" className={buttonClass(shared ? "secondary" : "primary", "sm")} disabled={busy}
        onClick={async () => {
          setBusy(true);
          await fetch("/api/client/family-share", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ share: !shared }) });
          setBusy(false);
          router.refresh();
        }}
      >
        {shared ? "Stop sharing" : `Share with ${headName.split(/\s+/)[0]}`}
      </button>
    </div>
  );
}

const RIGHTS: Array<[string, string]> = [
  ["access", "Send me a summary of my data"],
  ["correction", "Correct or update my data"],
  ["withdraw_consent", "Stop using my data for marketing"],
  ["erasure", "Erase my data"],
  ["nomination", "Nominate someone to act for me"],
  ["grievance", "Raise a privacy grievance"],
];

export function PrivacyRequestForm() {
  const [type, setType] = useState("access");
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true); setMsg(null);
        const res = await fetch("/api/client/privacy", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type, details: details.trim() || undefined }) });
        const j = await res.json().catch(() => ({}));
        setBusy(false);
        setMsg(res.ok ? { ok: true, text: `Recorded as ${j.reference}. We reply within 90 days.` } : { ok: false, text: j.error ?? "Could not send." });
        if (res.ok) setDetails("");
      }}
    >
      <select className="input-base w-full" value={type} onChange={(e) => setType(e.target.value)} aria-label="Privacy request">
        {RIGHTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
      </select>
      {type === "erasure" && <p className="text-2xs text-muted-foreground">The law makes us keep investment records for five years after you stop being a client. Anything else we will erase.</p>}
      <textarea className="input-base w-full min-h-[4rem]" placeholder="Anything we should know (optional)" value={details} onChange={(e) => setDetails(e.target.value)} maxLength={2000} />
      <div className="flex items-center justify-between gap-3">
        {msg ? <p className={msg.ok ? "text-sm text-success" : "text-sm text-destructive"} role="status">{msg.text}</p> : <span />}
        <button type="submit" className={buttonClass("secondary", "sm")} disabled={busy}>{busy ? "Sending…" : "Send"}</button>
      </div>
    </form>
  );
}
