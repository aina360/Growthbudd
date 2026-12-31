"use client";

import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import { useCanDelete } from "@/components/common/CanDelete";
import { confirmDialog } from "@/components/ui/ConfirmProvider";
import { useToast } from "@/components/ui/Toast";
import { messageOf, send } from "../commission/api";

export function DeleteEndorsement({ policyId, id, kind, applied }: { policyId: string; id: string; kind: string; applied: boolean }) {
  const router = useRouter();
  const toast = useToast();
  if (!useCanDelete()) return null;
  const remove = async () => {
    const message = `${kind} will be removed from the list. ${applied ? "What it changed on the policy stays. " : ""}This cannot be undone.`;
    if (!(await confirmDialog({ title: "Delete this endorsement?", message, confirmLabel: "Delete", tone: "danger" }))) return;
    try {
      await send(`/api/insurance/${policyId}/endorsements/${id}`, "DELETE");
      toast.success("Endorsement deleted.");
      router.refresh();
    } catch (e) {
      toast.error(messageOf(e));
    }
  };
  return <button type="button" className="btn-icon hover:text-destructive" aria-label="Delete endorsement" title="Delete" onClick={remove}><Trash2 className="size-4" /></button>;
}
