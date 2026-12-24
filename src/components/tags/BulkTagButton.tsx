"use client";

/** "Tags" on the bulk bar of the Leads and Clients lists: put one tag on, or take it off, the ticked records. */
import { useState } from "react";
import { Tag } from "lucide-react";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { Button } from "@/components/ui/Button";
import { notify } from "@/components/ui/Toast";
import { cleanTag } from "@/lib/tags/core";
import { loadFirmTagList, TagInput } from "./TagInput";

const BATCH = 2000;

export function BulkTagButton({ subject, ids, onDone }: { subject: "lead" | "investor"; ids: string[]; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"add" | "remove">("add");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const noun = (n: number) => `${n.toLocaleString("en-IN")} ${subject === "lead" ? "lead" : "client"}${n === 1 ? "" : "s"}`;

  async function apply(tag = text) {
    const clean = cleanTag(tag);
    if (!clean || busy) return;
    setBusy(true);
    let changed = 0;
    try {
      for (let i = 0; i < ids.length; i += BATCH) {
        const res = await fetch("/api/tags", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ subject, ids: ids.slice(i, i + BATCH), [mode]: clean }),
        });
        const j = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(j.error ?? `Not saved (${res.status})`);
        changed += Number(j.changed ?? 0);
      }
      if (changed) notify.success(mode === "add" ? `“${clean}” added to ${noun(changed)}.` : `“${clean}” taken off ${noun(changed)}.`);
      else notify.info(mode === "add" ? "Nothing changed. They have this tag already, or you can't edit them." : "Nothing changed. None of them has this tag, or you can't edit them.");
      void loadFirmTagList(true);
      setOpen(false);
      setText("");
      onDone();
    } catch (e) {
      notify.error(`${e instanceof Error ? e.message : "Not saved."}${changed ? ` ${noun(changed)} had been changed before that.` : ""}`, "Tags not saved");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg bg-secondary/80 hover:bg-secondary text-foreground transition-colors"
      >
        <Tag className="size-3.5" /> Tags
      </button>
      <Dialog open={open} onOpenChange={(o) => !busy && setOpen(o)}>
        <DialogContent className="max-w-sm overflow-visible" aria-describedby={undefined}>
          <DialogHeader><DialogTitle>Tags for {noun(ids.length)}</DialogTitle></DialogHeader>
          <div className="mt-4 space-y-3">
            <div className="dash-seg" role="group" aria-label="Add or remove">
              <button type="button" aria-pressed={mode === "add"} onClick={() => setMode("add")}>Add</button>
              <button type="button" aria-pressed={mode === "remove"} onClick={() => setMode("remove")}>Remove</button>
            </div>
            <TagInput value={text} onValue={setText} onPick={setText} busy={busy} onlyKnown={mode === "remove"} />
          </div>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setOpen(false)} disabled={busy}>Cancel</Button>
            <Button variant="primary" onClick={() => apply()} disabled={busy || !cleanTag(text)}>
              {busy ? "Saving…" : mode === "add" ? "Add tag" : "Remove tag"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
