"use client";

/**
 * "Referred By", detailed (2026-12-09, Akshar Invest; switch `referralDetails`).
 *
 * Reference person name (searched by name, PAN or mobile), their PAN and mobile
 * (filled from their CRM record, or typed for someone who is not a client), the
 * relationship from a list, and whether they are a Client or a Non-Client. A client
 * is saved as the link alone — their PAN and mobile are read from their record each
 * time; a non-client is a name with the PAN and mobile as typed. Saved through
 * PATCH /api/investors/[id]. PANs are shown masked.
 */

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ExternalLink, Loader2, Pencil, Plus, Save, UserCheck, UserPlus } from "lucide-react";
import { InvestorLookup } from "@/components/common/InvestorLookup";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { relationChoices } from "@/lib/investors/referral-relations";

export type ReferredByDetails = { relation: string | null; pan: string | null; mobile: string | null };

type Kind = "client" | "non_client";
const PAN_RE = /^[A-Za-z]{5}[0-9]{4}[A-Za-z]$/;
const BOX = "w-full border rounded-md px-2.5 py-1.5 text-sm bg-background";

export function ReferredByDetailed({
  investorId,
  referrer,
  typedName,
  details,
  canEdit = true,
}: {
  investorId: string;
  referrer: { id: string; name: string; removed: boolean } | null;
  typedName: string | null;
  details: ReferredByDetails;
  canEdit?: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const recorded = !!referrer || !!typedName;
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [kind, setKind] = useState<Kind>("client");
  const [picked, setPicked] = useState<{ id: string; name: string; pan: string | null; mobile: string | null } | null>(null);
  const [name, setName] = useState("");
  const [pan, setPan] = useState("");
  const [mobile, setMobile] = useState("");
  const [relation, setRelation] = useState("");

  function startEdit() {
    const client = !!referrer && !referrer.removed;
    setKind(referrer && !client ? "non_client" : client || !typedName ? "client" : "non_client");
    setPicked(client ? { id: referrer!.id, name: referrer!.name, pan: details.pan, mobile: details.mobile } : null);
    setName(referrer ? "" : (typedName ?? ""));
    // A typed referrer's PAN is shown masked, so the box starts empty: leave it blank to keep what is on file.
    setPan("");
    setMobile(referrer ? "" : (details.mobile ?? ""));
    setRelation(details.relation ?? "");
    setEditing(true);
  }

  async function save(next: Record<string, unknown>) {
    setBusy(true);
    try {
      const res = await fetch(`/api/investors/${investorId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(next),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(j.issues?.[0]?.message ?? j.error ?? `Save failed (${res.status})`, "Referred by");
        return;
      }
      toast.success("Referred by updated");
      setEditing(false);
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Network error", "Referred by");
    } finally {
      setBusy(false);
    }
  }

  function submit() {
    if (kind === "client") {
      if (!picked) return toast.error("Search and pick the client who referred them.", "Referred by");
      return save({
        referredByInvestorId: picked.id, referralClientName: picked.name,
        referredByRelation: relation || null, referredByPan: null, referredByMobile: null,
      });
    }
    if (!name.trim()) return toast.error("Type the reference person's name.", "Referred by");
    if (pan.trim() && !PAN_RE.test(pan.trim())) return toast.error("Enter a valid PAN, such as ABCDE1234F.", "Referred by");
    // PAN left blank keeps the one on file for the same person (it is only ever shown masked).
    return save({
      referredByInvestorId: null, referralClientName: name.trim(), referredByRelation: relation || null,
      ...(pan.trim() ? { referredByPan: pan.trim().toUpperCase() } : referrer || typedName === name.trim() ? {} : { referredByPan: null }),
      referredByMobile: mobile.trim() || null,
    });
  }

  const linked = !!referrer && !referrer.removed;

  return (
    <div className="border rounded-lg bg-card p-5">
      <div className="flex items-center justify-between mb-4 border-b pb-3">
        <h2 className="font-semibold flex items-center gap-2 text-base">
          <UserCheck className="size-4 text-brand-cyan" /> Referred By
        </h2>
        {canEdit && !editing && (
          <Button variant={recorded ? "secondary" : "primary"} size="sm" onClick={startEdit}>
            {recorded ? <><Pencil className="size-3.5" /> Edit</> : <><Plus className="size-3.5" /> Add Referred By</>}
          </Button>
        )}
      </div>

      {editing ? (
        <div className="max-w-xl space-y-3">
          <div>
            <div className="text-xs font-medium mb-1">Reference person name</div>
            {kind === "client" ? (
              <InvestorLookup
                value={picked?.id ?? null}
                displayName={picked?.name ?? null}
                onSelect={(id, n, _kind, record) => {
                  if (id === investorId) return toast.error("A client cannot be their own referrer.", "Referred by");
                  setPicked({ id, name: n, pan: record?.pan_display ?? record?.pan ?? null, mobile: record?.phone ?? null });
                }}
                onClear={() => setPicked(null)}
                placeholder="Search by name, PAN or mobile…"
              />
            ) : (
              <input className={BOX} value={name} maxLength={200} onChange={(e) => setName(e.target.value)} placeholder="Name of the person who referred them" />
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <div className="text-xs font-medium mb-1">PAN card number</div>
              {kind === "client" ? (
                <input className={`${BOX} bg-secondary/40`} value={picked?.pan ?? ""} readOnly placeholder="Filled from the client" />
              ) : (
                <input
                  className={`${BOX} uppercase`} value={pan} maxLength={10} onChange={(e) => setPan(e.target.value)}
                  placeholder={typedName && details.pan ? `${details.pan} — leave blank to keep` : "ABCDE1234F (optional)"}
                />
              )}
            </label>
            <label className="block">
              <div className="text-xs font-medium mb-1">Mobile number</div>
              {kind === "client" ? (
                <input className={`${BOX} bg-secondary/40`} value={picked?.mobile ?? ""} readOnly placeholder="Filled from the client" />
              ) : (
                <input className={BOX} value={mobile} maxLength={20} onChange={(e) => setMobile(e.target.value)} placeholder="+919XXXXXXXXX (optional)" />
              )}
            </label>
            <label className="block">
              <div className="text-xs font-medium mb-1">Relationship</div>
              <select className={BOX} value={relation} onChange={(e) => setRelation(e.target.value)}>
                <option value="">Select…</option>
                {relationChoices(relation).map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </label>
            <label className="block">
              <div className="text-xs font-medium mb-1">Client / Non-Client</div>
              <select
                className={BOX}
                value={kind}
                onChange={(e) => {
                  const next = e.target.value as Kind;
                  if (next === "non_client" && picked) setName(picked.name);
                  setPicked(null);
                  setKind(next);
                }}
              >
                <option value="client">Client</option>
                <option value="non_client">Non-Client</option>
              </select>
            </label>
          </div>
          <div className="flex flex-wrap gap-2 pt-1">
            <Button size="sm" disabled={busy} onClick={submit}>
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Save className="size-3.5" />} Save
            </Button>
            <Button variant="secondary" size="sm" disabled={busy} onClick={() => setEditing(false)}>Cancel</Button>
            {recorded && (
              <Button
                variant="ghost" size="sm" disabled={busy}
                onClick={() => save({ referredByInvestorId: null, referralClientName: null, referredByRelation: null, referredByPan: null, referredByMobile: null })}
              >
                Remove referrer
              </Button>
            )}
          </div>
        </div>
      ) : recorded ? (
        <div>
          <div className="text-sm font-semibold">
            {linked ? (
              <Link href={`/dashboard/investors/${referrer!.id}`} className="hover:underline">{referrer!.name}</Link>
            ) : (
              referrer?.name ?? typedName
            )}
            <span className={`chip text-2xs ml-2 align-middle ${linked ? "bg-emerald-50 text-emerald-700" : "bg-secondary text-muted-foreground"}`}>
              {referrer?.removed ? "Client — in the Trash" : linked ? "Client" : "Non-Client"}
            </span>
          </div>
          <div className="mt-2 grid grid-cols-2 sm:grid-cols-4 gap-x-3 gap-y-1.5 text-xs">
            <KV label="PAN card number" value={details.pan} mono />
            <KV label="Mobile number" value={details.mobile} mono />
            <KV label="Relationship" value={details.relation} />
            <div>
              <div className="text-2xs text-muted-foreground">Client profile</div>
              {linked ? (
                <Link href={`/dashboard/investors/${referrer!.id}`} className="inline-flex items-center gap-1 text-brand-cyan-deep hover:underline">
                  Open profile <ExternalLink className="size-3" />
                </Link>
              ) : (
                <span>—</span>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="text-center text-sm text-muted-foreground py-6">
          <UserPlus className="size-7 mx-auto text-muted-foreground/40 mb-2" />
          No referrer recorded for this client.
        </div>
      )}
    </div>
  );
}

function KV({ label, value, mono }: { label: string; value?: string | null; mono?: boolean }) {
  return (
    <div>
      <div className="text-2xs text-muted-foreground">{label}</div>
      <div className={`${mono ? "font-mono" : ""} break-words`}>{value || "—"}</div>
    </div>
  );
}
