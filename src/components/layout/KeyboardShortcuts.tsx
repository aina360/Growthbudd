"use client";

/**
 * Keyboard shortcuts for the whole CRM (lib/shortcuts/core). Press ? for the
 * list. They stay out of the way: nothing happens while someone types, holds
 * Ctrl / Alt, works in the sheet, or has a dialog open (J / K still walk an
 * open side panel). Each person can switch them off on their own computer.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { openCommandPalette } from "@/components/layout/CommandPalette";
import { readKey, SECOND_KEY_MS, shortcutsFor } from "@/lib/shortcuts/core";

const OPEN_EVENT = "crm:shortcuts-help";
const OFF_KEY = "crm:shortcuts-off";

export function openShortcutsHelp() {
  window.dispatchEvent(new Event(OPEN_EVENT));
}

const isOff = () => { try { return localStorage.getItem(OFF_KEY) === "1"; } catch { return false; } };

/** Typing, or somewhere that has its own keys. */
function busyWithKeys(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el?.closest) return false;
  return el.isContentEditable || !!el.closest("input, textarea, select, [contenteditable='true'], [role='grid'], [role='menu'], [role='listbox'], [role='combobox'], [data-floating-popup]");
}

export function KeyboardShortcuts({ pages, adds }: { pages: string[]; adds: string[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [off, setOff] = useState(false);
  const pagesKey = pages.join("\n"), addsKey = adds.join("\n");
  const list = useMemo(() => shortcutsFor(pagesKey.split("\n"), addsKey.split("\n")), [pagesKey, addsKey]);
  const first = useRef<{ key: "g" | "n"; at: number } | null>(null);

  useEffect(() => {
    setOff(isOff());
    const show = () => setOpen(true);
    window.addEventListener(OPEN_EVENT, show);
    return () => window.removeEventListener(OPEN_EVENT, show);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isOff() || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.isComposing || e.repeat || busyWithKeys(e.target)) return;
      if (e.key === "Shift") return;
      const waiting = first.current && Date.now() - first.current.at < SECOND_KEY_MS ? first.current.key : null;
      const r = readKey(list, waiting, e.key);
      first.current = r.act === "none" && r.waiting ? { key: r.waiting, at: Date.now() } : null;
      if (r.act === "none") return;

      const dialogs = document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"]');
      const top = dialogs[dialogs.length - 1];
      if (r.act === "next" || r.act === "prev") {
        const step = (top ?? document).querySelector<HTMLElement>(`[data-record-${r.act}]:not([disabled])`);
        if (step) { e.preventDefault(); step.click(); }
        return;
      }
      if (top) return;
      e.preventDefault();
      if (r.act === "go") router.push(r.href);
      else if (r.act === "search") openCommandPalette();
      else setOpen(true);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [list, router]);

  const row = (label: string, keys: string[], then = false) => (
    <li key={label} className="flex items-center justify-between gap-3 py-1.5 text-sm">
      <span>{label}</span>
      <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
        {keys.map((k, i) => (
          <span key={k} className="flex items-center gap-1">
            {i > 0 && (then ? "then" : "or")}
            <kbd className="min-w-6 rounded border border-border bg-secondary px-1.5 py-0.5 text-center font-sans text-xs text-foreground">{k}</kbd>
          </span>
        ))}
      </span>
    </li>
  );

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-w-2xl" aria-describedby={undefined}>
        <DialogHeader><DialogTitle>Keyboard shortcuts</DialogTitle></DialogHeader>
        <div className={`mt-4 grid gap-x-8 gap-y-4 sm:grid-cols-2 ${off ? "opacity-50" : ""}`}>
          <section>
            <h3 className="text-xs font-semibold text-muted-foreground">Go to</h3>
            <ul className="divide-y divide-border">{list.filter((s) => s.first === "g").map((s) => row(s.label, ["G", s.key.toUpperCase()], true))}</ul>
          </section>
          <div className="space-y-4">
            {list.some((s) => s.first === "n") && (
              <section>
                <h3 className="text-xs font-semibold text-muted-foreground">Create</h3>
                <ul className="divide-y divide-border">{list.filter((s) => s.first === "n").map((s) => row(s.label, ["N", s.key.toUpperCase()], true))}</ul>
              </section>
            )}
            <section>
              <h3 className="text-xs font-semibold text-muted-foreground">Anywhere</h3>
              <ul className="divide-y divide-border">
                {row("Search", ["/", "Ctrl K"])}
                {row("Next lead or client", ["J"])}
                {row("Previous lead or client", ["K"])}
                {row("This list", ["?"])}
              </ul>
            </section>
          </div>
        </div>
        <label className="mt-4 flex items-center gap-2 border-t border-border pt-4 text-sm">
          <input
            type="checkbox"
            checked={!off}
            onChange={(e) => {
              setOff(!e.target.checked);
              try { if (e.target.checked) localStorage.removeItem(OFF_KEY); else localStorage.setItem(OFF_KEY, "1"); } catch { /* private window */ }
            }}
          />
          Use shortcuts on this computer
        </label>
      </DialogContent>
    </Dialog>
  );
}
