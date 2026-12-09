"use client";

/**
 * Choose an insured member from the Client list — or, when they are not there,
 * add them as a client first (lib/insurance/insured-members.ts). Either way the
 * policy row only ever receives a client.
 */

import { useState } from "react";
import { Loader2, UserPlus } from "lucide-react";
import { InvestorLookup } from "@/components/common/InvestorLookup";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { DatePicker } from "@/components/ui/DatePicker";
import { SelectField } from "@/components/ui/SelectField";
import { ownPan } from "@/lib/investors/pan-display";
import { isUnderAge, memberFromClient, newClientBody, type ClientMember, type NewMember } from "@/lib/insurance/insured-members";

const BLANK: NewMember = { name: "", dob: "", gender: "", pan: "", guardianName: "", guardianPan: "", phone: "", email: "" };

export function MemberPickerDialog({
  name,
  taken,
  holderId,
  onPick,
  onClose,
}: {
  /** The name already on the row (typed earlier or read off a document). */
  name: string;
  /** Clients on the policy's other rows. */
  taken: string[];
  holderId: string | null;
  onPick: (member: ClientMember) => void;
  onClose: () => void;
}) {
  const [adding, setAdding] = useState(false);
  const [m, setM] = useState<NewMember>({ ...BLANK, name });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  /** The client already holding the PAN typed. */
  const [existing, setExisting] = useState<{ id: string; name: string } | null>(null);
  const set = (k: keyof NewMember, v: string) => setM((s) => ({ ...s, [k]: v }));
  const minor = isUnderAge(m.dob);

  async function readClient(id: string) {
    const res = await fetch(`/api/investors/${id}`, { cache: "no-store" });
    const inv = res.ok ? (await res.json())?.investor : null;
    if (!inv) throw new Error("Could not open that client.");
    return inv;
  }

  async function choose(id: string) {
    setErr(null);
    if (taken.includes(id)) {
      setErr("That client is already on this policy.");
      return;
    }
    setBusy(true);
    try {
      onPick(memberFromClient({ ...(await readClient(id)), id }));
    } catch (e: any) {
      setErr(e.message || "Could not open that client.");
    } finally {
      setBusy(false);
    }
  }

  async function fillGuardianFromHolder() {
    if (!holderId) return;
    try {
      const inv = await readClient(holderId);
      setM((s) => ({ ...s, guardianName: String(inv.name ?? ""), guardianPan: ownPan(inv.pan) ?? "" }));
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function add() {
    setErr(null);
    setExisting(null);
    const made = newClientBody(m);
    if ("error" in made) {
      setErr(made.error);
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/investors", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(made.body),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        // A PAN the CRM already holds is never a second client.
        if (j.existing?.id && j.existing.state === "active") setExisting({ id: j.existing.id, name: j.existing.name ?? "that client" });
        setErr(
          res.status === 403
            ? "You don't have permission to add clients. Ask someone who does to add them, then choose them here."
            : j.error ?? `Could not add the client (${res.status}).`,
        );
        return;
      }
      onPick(memberFromClient({ id: j.id, name: made.body.name, gender: made.body.gender, dob: made.body.dob }));
    } catch (e: any) {
      setErr(e.message || "Could not add the client.");
    } finally {
      setBusy(false);
    }
  }

  const text = (label: string, k: keyof NewMember, placeholder = "") => (
    <label className="block">
      <div className="text-xs font-medium mb-1">{label}</div>
      <input value={m[k]} onChange={(e) => set(k, e.target.value)} placeholder={placeholder} aria-label={label} className="input-base" />
    </label>
  );

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{adding ? "Add the member to the Client list" : "Choose insured member"}</DialogTitle>
          <DialogDescription>
            {adding ? "They are saved as a client first, then put on this policy." : "Search the Client list. If they are not there, add them as a client first."}
          </DialogDescription>
        </DialogHeader>

        {!adding ? (
          <div className="mt-3 min-h-[20rem] space-y-3">
            <InvestorLookup
              initialQuery={name}
              onSelect={(id) => void choose(id)}
              onCreate={(q) => { setM((s) => ({ ...s, name: q || s.name })); setErr(null); setAdding(true); }}
              placeholder="Search client by name, PAN, mobile…"
            />
            <button type="button" onClick={() => { setErr(null); setAdding(true); }} className="btn-secondary text-xs inline-flex items-center gap-1.5">
              <UserPlus className="size-3.5" /> Not in the list — add as a client
            </button>
            {busy && <Loader2 className="size-4 animate-spin text-brand-cyan" />}
          </div>
        ) : (
          <div className="mt-3 grid grid-cols-2 gap-3">
            <div className="col-span-2">{text("Name *", "name")}</div>
            <div>
              <div className="text-xs font-medium mb-1">Date of birth *</div>
              <DatePicker value={m.dob} onChange={(v) => set("dob", v)} className="w-full" ariaLabel="Date of birth" />
            </div>
            <label className="block">
              <div className="text-xs font-medium mb-1">Gender *</div>
              <SelectField value={m.gender} onChange={(e) => set("gender", e.target.value)} className="w-full" aria-label="Gender">
                <option value="">Select…</option>
                <option value="M">Male</option>
                <option value="F">Female</option>
                <option value="O">Other</option>
              </SelectField>
            </label>
            {text(minor ? "PAN (if the child has one)" : "PAN *", "pan", "ABCDE1234F")}
            {text("Mobile", "phone")}
            {text("Email", "email")}
            {minor && (
              <div className="col-span-2 grid grid-cols-2 gap-3 rounded-lg border bg-secondary/40 p-3">
                <div className="col-span-2 text-xs text-muted-foreground">
                  Under 18, so they are added as a minor.
                  {holderId && (
                    <button type="button" onClick={() => void fillGuardianFromHolder()} className="ml-2 text-brand-cyan-deep hover:underline">
                      ⤷ Policyholder is the guardian
                    </button>
                  )}
                </div>
                {text("Guardian name", "guardianName")}
                {text("Guardian PAN", "guardianPan", "ABCDE1234F")}
              </div>
            )}
          </div>
        )}

        {err && <p className="mt-3 text-xs text-destructive" role="alert">{err}</p>}
        {existing && (
          <button type="button" onClick={() => void choose(existing.id)} className="mt-1 text-xs text-brand-cyan-deep hover:underline">
            Use {existing.name}
          </button>
        )}

        {adding && (
          <DialogFooter>
            <button type="button" onClick={() => { setAdding(false); setErr(null); setExisting(null); }} className="btn-secondary" disabled={busy}>
              Back to search
            </button>
            <button type="button" onClick={() => void add()} className="btn-primary" disabled={busy}>
              {busy && <Loader2 className="size-4 animate-spin" />} Add client and member
            </button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
