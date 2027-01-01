"use client";

/** Delete one Business entry from the list (flag businessEntryRowDelete). */

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import { confirmDialog } from "@/components/ui/ConfirmProvider";
import { useToast } from "@/components/ui/Toast";

export function DeleteEntryButton({ id, clientName }: { id: string; clientName: string }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  async function remove() {
    if (!(await confirmDialog({ title: "Delete this business entry?", message: `${clientName}'s entry and its schemes are removed for good. This cannot be undone.`, confirmLabel: "Delete", tone: "danger" }))) return;
    setBusy(true);
    try {
      const res = await fetch("/api/business-entries/bulk", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids: [id], action: "delete" }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error ?? "Could not delete the entry");
      if (!j.count) throw new Error("You can only delete entries you booked");
      toast.success("Entry deleted");
      router.refresh();
    } catch (e) {
      toast.error((e as Error).message, "Not deleted");
    } finally {
      setBusy(false);
    }
  }

  return (
    <button type="button" className="btn-icon text-muted-foreground hover:text-destructive" onClick={remove} disabled={busy} title="Delete" aria-label={`Delete the entry of ${clientName}`}>
      <Trash2 className="size-4" />
    </button>
  );
}
