"use client";

/**
 * Type a tag, or pick one the firm already uses. The suggestions come from
 * GET /api/tags, read once per page. Used by the tags row on a record and by
 * "Tags" for many records.
 */
import { useEffect, useId, useState } from "react";
import { cleanTag, suggestTags } from "@/lib/tags/core";

let firmTags: Promise<string[]> | null = null;
export function loadFirmTagList(fresh = false): Promise<string[]> {
  if (!firmTags || fresh) {
    firmTags = fetch("/api/tags", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { tags: [] }))
      .then((j) => (Array.isArray(j.tags) ? (j.tags as string[]) : []))
      .catch(() => { firmTags = null; return []; });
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
  const [known, setKnown] = useState<string[]>([]);
  const [at, setAt] = useState(-1);
  const listId = useId();
  useEffect(() => { void loadFirmTagList().then(setKnown); }, []);
  const options = suggestTags(known, onRecord, value);

  return (
    <div className="relative">
      <input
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
            <li
              key={t}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === at}
              // Before the input loses focus, so the pick is not lost with it.
              onMouseDown={(e) => { e.preventDefault(); if (!busy) onPick(t); }}
              className={`cursor-pointer rounded px-2 py-1.5 text-sm ${i === at ? "bg-secondary" : "hover:bg-secondary"}`}
            >
              {t}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
