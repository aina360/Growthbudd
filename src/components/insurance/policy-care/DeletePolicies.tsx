"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import { useCanDelete } from "@/components/common/CanDelete";
import { useFirmFlag } from "@/components/common/FirmFlags";
import { Button } from "@/components/ui/Button";
import { useConfirm } from "@/components/ui/ConfirmProvider";
import { useToast } from "@/components/ui/Toast";
import { plural } from "@/lib/plural";
import { messageOf, send } from "../commission/api";

/** Moves policies to Trash, for whoever may delete records. `back` is where to go when the open policy itself is deleted. */
export function DeletePolicies({ ids, back, onDone }: { ids: string[]; back?: string; onDone?: () => void }) {
  const router = useRouter(), toast = useToast(), confirm = useConfirm();
  const may = useCanDelete(), on = useFirmFlag("insuranceBin");
  const [busy, setBusy] = useState(false);
  if (!may || !on) return null;

  const remove = async () => {
    const many = ids.length > 1;
    if (!(await confirm({ title: many ? `Delete ${ids.length} policies?` : "Delete this policy?", message: `${many ? "They" : "It"} can be restored from Trash for 180 days. A policy with a claim is not deleted.`, confirmLabel: "Delete", tone: "danger" }))) return;
    setBusy(true);
    try {
      const { deleted, claimed, skipped } = await send<{ deleted: number; claimed: number; skipped: number }>("/api/insurance/delete", "POST", { ids });
      const left = [claimed && `${claimed} ${plural("policy", claimed)} with a claim kept`, skipped && `${skipped} not found`].filter(Boolean).join(", ");
      if (deleted) toast.success(`${deleted} ${plural("policy", deleted)} moved to Trash${left ? `. ${left}` : ""}.`);
      else toast.error(claimed ? "A policy with a claim cannot be deleted. Delete the claim first." : "Nothing was deleted.");
      if (!deleted) return;
      onDone?.();
      if (back) router.push(back);
      router.refresh();
    } catch (e) {
      toast.error(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  return <Button size="sm" variant={back ? "secondary" : "danger"} icon={<Trash2 className="size-3.5" />} loading={busy} onClick={remove}>Delete</Button>;
}
