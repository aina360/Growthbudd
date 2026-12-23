"use client";

/**
 * Group Code at the top of Client details → Identity (firm switch
 * groupCodeFamily). Picking a family saves at once; the server then adds the
 * client to it, so address, review frequency and family head follow.
 */

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Pencil } from "lucide-react";
import { FamilyFieldPicker } from "@/components/common/FamilyFieldPicker";

export function GroupCodeField({
  investorId,
  fieldKey,
  label,
  value,
}: {
  investorId: string;
  fieldKey: string;
  label: string;
  value: string;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; error: boolean } | null>(null);

  async function save(next: string) {
    setBusy(true); setMsg(null);
    try {
      const res = await fetch("/api/custom-fields/values", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ entity: "investor", recordId: investorId, values: { [fieldKey]: next }, only: [fieldKey] }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { setMsg({ text: j.error ?? "Couldn't save.", error: true }); return; }
      setEditing(false);
      if (j.note) setMsg({ text: j.note, error: false });
      router.refresh();
    } catch {
      setMsg({ text: "Couldn't save.", error: true });
    } finally { setBusy(false); }
  }

  return (
    <div>
      <div className="text-xs text-muted-foreground">{label}</div>
      {editing ? (
        <div className="mt-0.5 space-y-1">
          <FamilyFieldPicker value="" onChange={(v) => { if (v) void save(v); }} />
          <div className="flex items-center gap-3 text-xs">
            {busy && <Loader2 className="size-3.5 animate-spin" aria-label="Saving" />}
            {value && (
              <button type="button" disabled={busy} onClick={() => void save("")} className="font-semibold text-destructive hover:underline">
                Clear
              </button>
            )}
            <button type="button" disabled={busy} onClick={() => { setEditing(false); setMsg(null); }} className="text-muted-foreground hover:underline">
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button type="button" onClick={() => setEditing(true)} className="group mt-0.5 inline-flex min-h-6 items-center gap-1.5 text-sm text-left">
          {value ? <span className="font-medium">{value}</span> : <span className="italic text-muted-foreground/60">Add</span>}
          <Pencil className="size-3 text-muted-foreground opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" aria-hidden />
        </button>
      )}
      {msg && <div className={`text-xs mt-0.5 ${msg.error ? "text-destructive" : "text-muted-foreground"}`}>{msg.text}</div>}
    </div>
  );
}
