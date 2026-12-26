"use client";

/** Cancel a planned training, or bring a cancelled one back. */

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { confirmDialog } from "@/components/ui/ConfirmProvider";
import { useToast } from "@/components/ui/Toast";

export function StatusButton({ trainingId, title, to }: { trainingId: string; title: string; to: "cancelled" | "planned" }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [refreshing, startRefresh] = useTransition();

  const run = async () => {
    if (to === "cancelled" && !(await confirmDialog({
      title: `Cancel ${title}?`, message: "The people on it are told. You can bring it back later.", confirmLabel: "Cancel training", cancelLabel: "Keep it", tone: "danger",
    }))) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/trainings/${trainingId}/status`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ status: to }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Could not change the training.");
      toast.success(to === "cancelled" ? "Training cancelled." : "Training is back on.");
      startRefresh(() => router.refresh());
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not change the training.");
    } finally {
      setBusy(false);
    }
  };

  return <Button type="button" variant="secondary" loading={busy || refreshing} onClick={run}>{to === "cancelled" ? "Cancel training" : "Bring back"}</Button>;
}
