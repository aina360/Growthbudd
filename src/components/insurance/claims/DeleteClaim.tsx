"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import { useCanDelete } from "@/components/common/CanDelete";
import { Button } from "@/components/ui/Button";
import { confirmDialog } from "@/components/ui/ConfirmProvider";
import { useToast } from "@/components/ui/Toast";
import { messageOf, send } from "../commission/api";

export function DeleteClaim({ claimId, name, backTo, canWrite }: { claimId: string; name: string; backTo: string; canWrite: boolean }) {
  const router = useRouter(), toast = useToast(), mayDelete = useCanDelete();
  const [busy, setBusy] = useState(false);
  if (!canWrite || !mayDelete) return null;
  const remove = async () => {
    if (!(await confirmDialog({ title: "Delete this claim?", message: `The claim of ${name} and the files on it will be removed for good.`, confirmLabel: "Delete", tone: "danger" }))) return;
    setBusy(true);
    try {
      await send(`/api/insurance-claims/${claimId}`, "DELETE");
      toast.success("Claim deleted.");
      router.push(backTo);
      router.refresh();
    } catch (e) {
      toast.error(messageOf(e));
      setBusy(false);
    }
  };
  return <Button size="sm" variant="ghost" className="text-destructive" loading={busy} icon={<Trash2 className="size-3.5" />} onClick={remove}>Delete</Button>;
}
