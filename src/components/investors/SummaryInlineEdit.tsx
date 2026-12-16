"use client";

/**
 * Change the client's Relationship manager or Category straight from the
 * summary row (We Care, flag clientPageTidy) — the way Zoho edits a field in
 * place — instead of opening Edit client for one field. Saves through the
 * same PATCH /api/investors/:id as the edit page, so its permission checks,
 * the RM-change side effects and the audit trail all apply.
 */
import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Pencil } from "lucide-react";
import { RmSelector } from "@/components/common/RmSelector";
import { SelectField } from "@/components/ui/SelectField";
import { notify } from "@/components/ui/Toast";

export function SummaryInlineEdit({
  investorId,
  field,
  value,
  options,
  label,
  children,
}: {
  investorId: string;
  field: "rm" | "category";
  /** The RM's user id, or the category code. */
  value: string | null;
  /** Category choices; the RM list loads itself. */
  options?: { value: string; label: string }[];
  /** The cell's label, for screen readers ("Change Relationship manager"). */
  label: string;
  /** What the cell shows when not editing. */
  children: ReactNode;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);

  async function save(next: string | null) {
    if ((next ?? null) === (value ?? null)) {
      setEditing(false);
      return;
    }
    if (field === "rm" && !next) {
      setEditing(false);
      return; // the client page keeps an RM; unassigning stays on Edit client
    }
    setBusy(true);
    try {
      const res = await fetch(`/api/investors/${investorId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(field === "rm" ? { rmId: next } : { clientCategory: next || null }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        notify.error(j.error ?? "Could not save. Try again.");
        return;
      }
      setEditing(false);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  if (!editing) {
    return (
      <button
        type="button"
        onClick={() => setEditing(true)}
        aria-label={`Change ${label}`}
        className="group -mx-1 inline-flex max-w-full items-center gap-1.5 rounded px-1 text-left hover:bg-secondary"
      >
        <span className="min-w-0">{children}</span>
        <Pencil className="size-3 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" aria-hidden />
      </button>
    );
  }

  return (
    <span className="flex items-center gap-1.5">
      {field === "rm" ? (
        <RmSelector value={value} onChange={(id) => void save(id)} allowClear={false} placeholder="Choose RM" className="min-w-0 flex-1" />
      ) : (
        <SelectField
          value={value ?? ""}
          onChange={(e) => void save(e.target.value || null)}
          size="sm"
          aria-label={label}
          className="min-w-0 flex-1"
          options={[{ value: "", label: "Not set" }, ...(options ?? [])]}
        />
      )}
      {busy ? (
        <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" aria-label="Saving" />
      ) : (
        <button type="button" onClick={() => setEditing(false)} className="shrink-0 text-xs text-muted-foreground hover:text-foreground">
          Cancel
        </button>
      )}
    </span>
  );
}
