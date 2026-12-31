"use client";

/** What can be done on one commission: mark it received / paid, edit, see its history, delete. */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Trash2 } from "lucide-react";
import { useCanDelete } from "@/components/common/CanDelete";
import { ChangeLogButton } from "@/components/common/ChangeLog";
import { Button } from "@/components/ui/Button";
import { confirmDialog } from "@/components/ui/ConfirmProvider";
import { useToast } from "@/components/ui/Toast";
import { KIND_LABEL, rupees, settledStatus, STATUS_LABEL } from "@/lib/insurance/commission/core";
import type { CommissionRow } from "@/lib/insurance/commission/list";
import { API, messageOf, send } from "./api";
import { CommissionDialog } from "./CommissionDialog";

export function CommissionActions({ commission: c, canWrite }: { commission: CommissionRow; canWrite: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const canDelete = useCanDelete();
  const [busy, setBusy] = useState(false);
  const to = settledStatus(c.kind), word = STATUS_LABEL[to].toLowerCase();

  const run = async (question: Parameters<typeof confirmDialog>[0], method: "PATCH" | "DELETE", body: unknown, said: string) => {
    if (!(await confirmDialog(question))) return;
    setBusy(true);
    try {
      await send(`${API}/${c.id}`, method, body);
      toast.success(said);
      router.refresh();
    } catch (e) {
      toast.error(messageOf(e));
    } finally {
      setBusy(false);
    }
  };

  const about = `${KIND_LABEL[c.kind]} ${rupees(c.amount)}${c.policyNumber ? ` on policy ${c.policyNumber}` : ""}`;
  return (
    <div className="flex items-center justify-end gap-1">
      {canWrite && c.status === "pending" && (
        <Button
          size="sm" loading={busy} icon={<Check className="size-3.5" aria-hidden />}
          onClick={() => run({ title: `Mark as ${word}?`, message: `${about} will be ${c.amount < 0 ? "recovered" : word} in full, today. To enter another amount or date, use Edit.`, confirmLabel: `Mark ${word}` },
            "PATCH", { status: to }, `Marked as ${word}.`)}
        >
          Mark {word}
        </Button>
      )}
      {canWrite && <CommissionDialog commission={c} />}
      <ChangeLogButton entityType="insurance_commission" entityId={c.id} variant="ghost" />
      {canWrite && canDelete && (
        <button
          type="button" className="btn-icon hover:text-destructive" aria-label="Delete commission" title="Delete" disabled={busy}
          onClick={() => run({ title: "Delete this commission?", message: `${about} will be removed. This cannot be undone.`, confirmLabel: "Delete", tone: "danger" }, "DELETE", undefined, "Commission deleted.")}
        >
          <Trash2 className="size-4" />
        </button>
      )}
    </div>
  );
}
