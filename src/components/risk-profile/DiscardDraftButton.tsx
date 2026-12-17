"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useToast, type ToastApi } from "@/components/ui/Toast";
import { confirmDialog } from "@/components/ui/ConfirmProvider";

/** Throw away a client's saved risk-profile draft, after asking. True when it has gone. */
export async function discardRiskDraft(investorId: string, name: string, toast: ToastApi): Promise<boolean> {
  const ok = await confirmDialog({
    title: "Discard this draft?",
    message: `The answers saved for ${name} are removed. Their current risk profile does not change.`,
    confirmLabel: "Discard draft",
    tone: "danger",
  });
  if (!ok) return false;
  const res = await fetch(`/api/risk-profiles/draft?investorId=${investorId}`, { method: "DELETE" });
  if (res.ok) return true;
  const j = await res.json().catch(() => ({}));
  toast.error(j.error ?? "Couldn't discard the draft.");
  return false;
}

export function DiscardDraftButton({ investorId, name }: { investorId: string; name: string }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      className="btn-ghost text-xs px-2 py-1"
      onClick={async () => {
        setBusy(true);
        try {
          if (await discardRiskDraft(investorId, name, toast)) router.refresh();
        } finally {
          setBusy(false);
        }
      }}
    >
      Discard
    </button>
  );
}
