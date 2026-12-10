"use client";

/**
 * "Referred By" on the Client 360 page: who sent this client to the firm. Another client is
 * picked from the CRM (and then lists this one under their Referrals); someone outside it is
 * typed by name. Saved through PATCH /api/investors/[id].
 */

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { UserCheck, Pencil, Loader2, Save, UserPlus } from "lucide-react";
import { InvestorLookup } from "@/components/common/InvestorLookup";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { ReferredByDetailed, type ReferredByDetails } from "./ReferredByDetailed";

export function ReferredBySection({
  investorId,
  referrer,
  typedName,
  canEdit = true,
  details,
}: {
  investorId: string;
  /** The linked client, when the referrer is one. */
  referrer: { id: string; name: string; removed: boolean } | null;
  /** The referrer's name as stored — all there is for someone who is not a client. */
  typedName: string | null;
  canEdit?: boolean;
  /** Present for a firm with the Referrals details switch: PAN, mobile and relationship (lib/investors/referral-details.ts). */
  details?: ReferredByDetails;
}) {
  if (details) return <ReferredByDetailed investorId={investorId} referrer={referrer} typedName={typedName} details={details} canEdit={canEdit} />;
  return <PlainReferredBy investorId={investorId} referrer={referrer} typedName={typedName} canEdit={canEdit} />;
}

function PlainReferredBy({
  investorId,
  referrer,
  typedName,
  canEdit = true,
}: {
  investorId: string;
  referrer: { id: string; name: string; removed: boolean } | null;
  typedName: string | null;
  canEdit?: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState<{ id: string; name: string } | null>(null);
  const [name, setName] = useState("");
  const recorded = !!referrer || !!typedName;

  function startEdit() {
    setPicked(referrer && !referrer.removed ? { id: referrer.id, name: referrer.name } : null);
    setName(referrer ? "" : (typedName ?? ""));
    setEditing(true);
  }

  async function save(next: { id: string | null; name: string | null }) {
    setBusy(true);
    try {
      const res = await fetch(`/api/investors/${investorId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ referredByInvestorId: next.id, referralClientName: next.name }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(j.error ?? `Save failed (${res.status})`, "Referred by");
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

  return (
    <div className="border rounded-lg bg-card p-5">
      <div className="flex items-center justify-between mb-4 border-b pb-3">
        <h2 className="font-semibold flex items-center gap-2 text-base">
          <UserCheck className="size-4 text-brand-cyan" /> Referred By
        </h2>
        {canEdit && !editing && (
          <Button variant="secondary" size="sm" onClick={startEdit}>
            <Pencil className="size-3.5" /> {recorded ? "Edit" : "Add referrer"}
          </Button>
        )}
      </div>

      {editing ? (
        <div className="max-w-md space-y-3">
          <div>
            <div className="text-xs font-medium mb-1">Client who referred them</div>
            <InvestorLookup
              value={picked?.id ?? null}
              displayName={picked?.name ?? null}
              onSelect={(id, n) => {
                if (id === investorId) {
                  toast.error("A client cannot be their own referrer.", "Referred by");
                  return;
                }
                setPicked({ id, name: n });
                setName("");
              }}
              onClear={() => setPicked(null)}
              placeholder="Search client name, PAN or mobile…"
            />
          </div>
          {!picked && (
            <label className="block">
              <span className="text-xs font-medium">Not a client? Type their name</span>
              <input className="input-base mt-1 w-full" value={name} maxLength={200} onChange={(e) => setName(e.target.value)} />
            </label>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              disabled={busy || (!picked && !name.trim())}
              onClick={() => save(picked ? { id: picked.id, name: picked.name } : { id: null, name: name.trim() })}
            >
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Save className="size-3.5" />} Save
            </Button>
            <Button variant="secondary" size="sm" disabled={busy} onClick={() => setEditing(false)}>
              Cancel
            </Button>
            {recorded && (
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => save({ id: null, name: null })}>
                Remove referrer
              </Button>
            )}
          </div>
        </div>
      ) : referrer ? (
        <div className="text-sm font-semibold">
          {referrer.removed ? (
            referrer.name
          ) : (
            <Link href={`/dashboard/investors/${referrer.id}`} className="hover:underline">
              {referrer.name}
            </Link>
          )}
          <span className="ml-2 text-2xs font-normal text-muted-foreground">
            {referrer.removed ? "In the Trash" : "Client"}
          </span>
        </div>
      ) : typedName ? (
        <div className="text-sm font-semibold">
          {typedName}
          <span className="ml-2 text-2xs font-normal text-muted-foreground">Not linked to a client record</span>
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
