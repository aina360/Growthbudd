"use client";

/**
 * The meeting page's Delete (DELETE /api/review-meetings/[id]/purge): asks
 * first, then returns to the meetings list. The list has its own in the ⋯ menu.
 */

import { useCanDelete } from "@/components/common/CanDelete";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Trash2 } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/Toast";
import { buttonClass } from "@/components/ui/button-class";

export function DeleteMeetingButton({ id, className = "" }: { id: string; className?: string }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const canDelete = useCanDelete();
  if (!canDelete) return null;

  async function doDelete() {
    setBusy(true);
    try {
      const res = await fetch(`/api/review-meetings/${id}/purge`, { method: "DELETE" });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error ?? "Couldn't delete the meeting");
      toast.success("Meeting deleted");
      setConfirm(false);
      router.push("/dashboard/review-meetings");
    } catch (e: any) {
      toast.error(e?.message ?? "Couldn't delete the meeting", "Not deleted");
      setConfirm(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setConfirm(true)}
        disabled={busy}
        className={buttonClass("ghost", "sm", `gap-1.5 text-rose-600 hover:bg-rose-50 ${className}`)}
      >
        {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />} Delete
      </button>
      <ConfirmDialog
        open={confirm}
        title="Delete this meeting?"
        message="It is removed for good, with its notes, outcome and action items, and this cannot be undone. Tasks already made from the action items stay. For a meeting that was called off, cancel it instead."
        confirmLabel="Delete meeting"
        cancelLabel="Keep"
        tone="danger"
        busy={busy}
        onConfirm={doDelete}
        onCancel={() => setConfirm(false)}
      />
    </>
  );
}
