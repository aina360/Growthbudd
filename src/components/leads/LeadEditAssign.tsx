"use client";

/** The lead header's Edit and Assign (flag `leadAssign`, lib/leads/assign-rule). */

import { useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { Loader2, Pencil, UserCheck } from "lucide-react";
import { RmSelector } from "@/components/common/RmSelector";
import { buttonClass } from "@/components/ui/button-class";
import { useToast } from "@/components/ui/Toast";

/** LeadEditPanel opens its form on this. */
export const LEAD_EDIT_EVENT = "lead:edit";

export function LeadEditAssign({ leadId, ownerId, keepsLead }: {
  leadId: string;
  ownerId: string | null;
  /** False for someone who sees only their own leads: once given away it is no longer theirs to open. */
  keepsLead: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState<string | null>(ownerId);
  const [busy, setBusy] = useState(false);

  async function assign() {
    if (!to || to === ownerId) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/leads/${leadId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ownerId: to }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error ?? "Couldn't assign the lead");
      toast.success("Lead assigned");
      setOpen(false);
      if (keepsLead) router.refresh();
      else router.push("/dashboard/leads");
    } catch (e: any) {
      toast.error(e?.message ?? "Couldn't assign the lead", "Not assigned");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {/* The tabs strip opens the tab that holds an in-page link's target. */}
      <a href="#rl-sec-edit_panel" onClick={() => window.dispatchEvent(new CustomEvent(LEAD_EDIT_EVENT))} className={buttonClass("secondary", "md")}>
        <Pencil className="size-4" /> Edit
      </a>
      <button type="button" onClick={() => { setTo(ownerId); setOpen(true); }} className={buttonClass("secondary", "md")}>
        <UserCheck className="size-4" /> Assign
      </button>
      {open && createPortal(
        <div className="fixed inset-0 z-[120] grid place-items-center bg-black/40 p-4" onClick={() => !busy && setOpen(false)}>
          <div role="dialog" aria-modal="true" aria-label="Assign lead" className="w-full max-w-sm rounded-lg bg-card p-5 shadow-lg" onClick={(e) => e.stopPropagation()}>
            <h2 className="font-semibold">Assign lead</h2>
            <label className="mt-3 block text-sm" htmlFor="lead-assign-to">Assign to</label>
            <RmSelector id="lead-assign-to" value={to} onChange={setTo} allowClear={false} className="mt-1 w-full" />
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" disabled={busy} onClick={() => setOpen(false)} className={buttonClass("secondary", "md")}>Cancel</button>
              <button type="button" disabled={busy || !to || to === ownerId} onClick={assign} className={buttonClass("primary", "md")}>
                {busy && <Loader2 className="size-4 animate-spin" />} Assign
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
