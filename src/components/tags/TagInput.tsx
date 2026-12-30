"use client";

/**
 * Type a tag, or pick one the firm already uses. The suggestions come from
 * GET /api/tags, read once per page. Used by the tags row on a record and by
 * "Tags" for many records. The Owner / Admin also gets a delete icon beside
 * each suggestion, which takes that tag off every lead and client.
 */
import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import { confirmDialog } from "@/components/ui/ConfirmProvider";
import { notify } from "@/components/ui/Toast";
import { cleanTag, suggestTags, tagKey } from "@/lib/tags/core";

export type FirmTags = { tags: string[]; canDelete: boolean; counts: Record<string, number> };
const NONE: FirmTags = { tags: [], canDelete: false, counts: {} };

let firmTags: Promise<FirmTags> | null = null;
export function loadFirmTagList(fresh = false): Promise<FirmTags> {
  if (!firmTags || fresh) {
    firmTags = fetch("/api/tags", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : NONE))
      .then((j): FirmTags => ({ tags: Array.isArray(j.tags) ? (j.tags as string[]) : [], canDelete: j.canDelete === true, counts: j.counts ?? {} }))
      .catch(() => { firmTags = null; return NONE; });
  }
  return firmTags;
}

export function TagInput({
  onRecord = [], onPick, onCancel, busy = false, value, onValue, onlyKnown = false, autoFocus = true, label = "Tag",
}: {
  onRecord?: string[];
  onPick: (tag: string) => void;
  onCancel?: () => void;
  busy?: boolean;
  value: string;
  onValue: (v: string) => void;
  /** Only tags already in use (taking one off). */
  onlyKnown?: boolean;
  autoFocus?: boolean;
  label?: string;
}) {
  const [firm, setFirm] = useState<FirmTags>(NONE);
  const [at, setAt] = useState(-1);
  const [deleting, setDeleting] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const listId = useId();
  useEffect(() => { void loadFirmTagList().then(setFirm); }, []);
  const options = suggestTags(firm.tags, onRecord, value);

  async function deleteTag(tag: string) {
    if (deleting) return;
    setDeleting(true);
    try {
      // Counted afresh: the list read when the page opened may be old.
      const n = (await loadFirmTagList(true)).counts[tagKey(tag)] ?? 0;
      const ok = await confirmDialog({
        title: `Delete the tag “${tag}”?`,
        message: `${n ? `It will be taken off the ${n.toLocaleString("en-IN")} lead / client record${n === 1 ? " that has" : "s that have"} it.` : "It will be taken off every lead and client that has it."} This cannot be undone.`,
        confirmLabel: "Delete tag",
        tone: "danger",
      });
      if (!ok) return;
      const res = await fetch("/api/tags", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tag }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error ?? `Not deleted (${res.status})`);
      notify.success(`Tag “${tag}” deleted.`);
      setFirm(await loadFirmTagList(true));
      setAt(-1);
      router.refresh();
    } catch (e) {
      notify.error(e instanceof Error ? e.message : "Not deleted", "Tag not deleted");
    } finally {
      setDeleting(false);
      input.current?.focus();
    }
  }

  return (
    <div className="relative">
      <input
        ref={input}
        value={value}
        onChange={(e) => { onValue(e.target.value); setAt(-1); }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            if (options.length) setAt((i) => (e.key === "ArrowDown" ? (i + 1) % options.length : (i <= 0 ? options.length : i) - 1));
          } else if (e.key === "Enter") {
            e.preventDefault();
            const pick = options[at] ?? (onlyKnown ? "" : cleanTag(value));
            if (pick && !busy) onPick(pick);
          } else if (e.key === "Escape" && onCancel) {
            e.preventDefault();
            e.stopPropagation();
            onCancel();
          }
        }}
        autoFocus={autoFocus}
        disabled={busy}
        maxLength={60}
        placeholder="Type a tag"
        aria-label={label}
        role="combobox"
        aria-expanded={options.length > 0}
        aria-controls={listId}
        aria-activedescendant={at >= 0 ? `${listId}-${at}` : undefined}
        autoComplete="off"
        className="input-base w-full text-sm"
      />
      {options.length > 0 && (
        <ul id={listId} role="listbox" className="absolute left-0 right-0 top-full z-20 mt-1 max-h-56 overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-lg">
          {options.map((t, i) => (
            <li key={t} role="presentation" className={`flex items-center gap-1 rounded ${i === at ? "bg-secondary" : "hover:bg-secondary"}`}>
              <div
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === at}
                // Before the input loses focus, so the pick is not lost with it.
                onMouseDown={(e) => { e.preventDefault(); if (!busy) onPick(t); }}
                className="min-w-0 flex-1 cursor-pointer break-words px-2 py-1.5 text-sm"
              >
                {t}
              </div>
              {firm.canDelete && (
                <button
                  type="button"
                  onClick={() => deleteTag(t)}
                  disabled={busy || deleting}
                  aria-label={`Delete tag ${t}`}
                  title="Delete this tag"
                  className="btn-icon mr-0.5 size-7 shrink-0 hover:text-destructive disabled:opacity-50"
                >
                  <Trash2 className="size-3.5" aria-hidden />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
