"use client";

/** The tags on one lead or client: see them, take one off, add one. Saves each change at once (POST /api/tags). */
import { useEffect, useState } from "react";
import { Check, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { notify } from "@/components/ui/Toast";
import { cleanTag, TAGS_PER_RECORD, tagKey } from "@/lib/tags/core";
import { loadFirmTagList, TagInput } from "./TagInput";

export function TagsEditor({
  subject, id, tags: initial, canEdit, onChanged,
}: {
  subject: "lead" | "investor";
  id: string;
  tags: string[];
  canEdit: boolean;
  onChanged?: () => void;
}) {
  const [tags, setTags] = useState(initial);
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const packed = JSON.stringify(initial);
  useEffect(() => { setTags(JSON.parse(packed) as string[]); }, [packed]);

  async function save(change: { add?: string; remove?: string }) {
    setBusy(true);
    try {
      const res = await fetch("/api/tags", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ subject, ids: [id], ...change }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error ?? `Not saved (${res.status})`);
      if (Array.isArray(j.tags)) { setTags(j.tags); onChanged?.(); }
      if (change.add) void loadFirmTagList(true);
      setText("");
      setAdding(false);
    } catch (e) {
      notify.error(e instanceof Error ? e.message : "Not saved", "Tag not saved");
    } finally {
      setBusy(false);
    }
  }

  if (!canEdit && tags.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5" aria-label="Tags">
      {tags.map((t) => (
        <span key={tagKey(t)} className="chip inline-flex items-center gap-0.5 bg-secondary text-xs text-foreground">
          {t}
          {canEdit && (
            <button
              type="button"
              onClick={() => save({ remove: t })}
              disabled={busy}
              aria-label={`Remove tag ${t}`}
              title="Remove"
              className="-mr-1.5 grid size-6 place-items-center rounded-full text-muted-foreground hover:text-foreground"
            >
              <X className="size-3" />
            </button>
          )}
        </span>
      ))}
      {canEdit && tags.length < TAGS_PER_RECORD && (adding ? (
        <div className="flex items-center gap-1.5">
          <div className="w-44">
            <TagInput
              onRecord={tags}
              value={text}
              onValue={setText}
              busy={busy}
              onPick={(t) => save({ add: t })}
              onCancel={() => { setAdding(false); setText(""); }}
              label="Add a tag"
            />
          </div>
          <Button
            variant="primary"
            size="icon"
            onClick={() => save({ add: cleanTag(text) })}
            disabled={!cleanTag(text)}
            loading={busy}
            icon={<Check className="size-4" aria-hidden />}
            aria-label="Save tag"
            title="Save tag"
          />
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="inline-flex h-6 items-center gap-1 rounded-full border border-dashed border-border px-2 text-xs text-muted-foreground hover:text-foreground"
        >
          <Plus className="size-3" /> Tag
        </button>
      ))}
    </div>
  );
}
