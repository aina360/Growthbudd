"use client";

/**
 * Drag and drop onto any attachment field (2026-12-18, the firm's request).
 *
 * Wrap the area of a field that holds its `<input type="file">`: files dragged
 * over it show a dashed "Drop to attach" outline, and dropped files are handed
 * to THAT input — set as its files and announced with a change event — so the
 * field's own onChange runs exactly as if they had been picked. Its accept,
 * multiple and disabled are honoured: a file of the wrong type is refused with
 * a short note, and a single-file field takes the first file only.
 *
 * While any drop zone is on screen, a file dropped beside it is swallowed
 * instead of the browser opening it and leaving the page (and the form).
 */

import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Upload } from "lucide-react";
import { acceptsFile } from "@/lib/files/accepts";


const hasFiles = (types: readonly string[] | DOMStringList | undefined) => Array.from(types ?? []).includes("Files");

// Mounted drop zones; while any is, stray file drops anywhere are cancelled.
let zones = 0;
function guard(e: DragEvent) {
  if (hasFiles(e.dataTransfer?.types)) e.preventDefault();
}
function useStrayDropGuard() {
  useEffect(() => {
    if (zones++ === 0) {
      window.addEventListener("dragover", guard);
      window.addEventListener("drop", guard);
    }
    return () => {
      if (--zones === 0) {
        window.removeEventListener("dragover", guard);
        window.removeEventListener("drop", guard);
      }
    };
  }, []);
}

export function FileDrop({
  children,
  className = "",
  label = "Drop to attach",
  inputSelector = 'input[type="file"]',
  target,
  onBeforeDrop,
}: {
  children: ReactNode;
  className?: string;
  /** The words on the outline while files are dragged over. */
  label?: string;
  /** Which file input inside receives the drop (the first one by default). */
  inputSelector?: string;
  /** The file input to receive the drop when it sits outside the wrapped area. */
  target?: RefObject<HTMLInputElement | null>;
  /** Runs just before a drop is handed over — e.g. to say which slot a shared input is for. */
  onBeforeDrop?: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const depth = useRef(0);
  const [over, setOver] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  useStrayDropGuard();

  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), 3000);
    return () => clearTimeout(t);
  }, [note]);

  const input = () => target?.current ?? box.current?.querySelector<HTMLInputElement>(inputSelector) ?? null;

  function deliver(el: HTMLInputElement, dropped: File[]) {
    const ok = dropped.filter((f) => acceptsFile(el.accept, f));
    if (!ok.length) {
      setNote(el.accept ? `Only ${el.accept.replace(/,/g, ", ")} can be added here` : "That file can't be added here");
      return;
    }
    const pick = el.multiple ? ok : ok.slice(0, 1);
    const dt = new DataTransfer();
    pick.forEach((f) => dt.items.add(f));
    el.files = dt.files;
    el.dispatchEvent(new Event("change", { bubbles: true }));
    if (ok.length < dropped.length) setNote("Some files were skipped: not a type this field takes");
    else if (!el.multiple && dropped.length > 1) setNote("This field takes one file; the first was added");
  }

  return (
    <div
      ref={box}
      className={`relative ${className}`}
      onDragEnter={(e) => {
        const el = input();
        if (!hasFiles(e.dataTransfer?.types) || !el || el.disabled) return;
        e.preventDefault();
        depth.current += 1;
        setOver(true);
      }}
      onDragOver={(e) => {
        const el = input();
        if (!hasFiles(e.dataTransfer?.types) || !el) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = el.disabled ? "none" : "copy";
      }}
      onDragLeave={(e) => {
        if (!hasFiles(e.dataTransfer?.types)) return;
        depth.current = Math.max(0, depth.current - 1);
        if (depth.current === 0) setOver(false);
      }}
      onDrop={(e) => {
        if (!hasFiles(e.dataTransfer?.types)) return;
        e.preventDefault();
        e.stopPropagation();
        depth.current = 0;
        setOver(false);
        const el = input();
        if (el && !el.disabled) {
          onBeforeDrop?.();
          deliver(el, Array.from(e.dataTransfer.files));
        }
      }}
    >
      {children}
      {over && (
        <div className="pointer-events-none absolute inset-0 z-20 grid place-items-center rounded-lg border-2 border-dashed border-primary bg-primary/10">
          <span className="inline-flex items-center gap-2 rounded-md bg-card px-3 py-1.5 text-sm font-medium text-primary shadow-sm">
            <Upload className="size-4" aria-hidden /> {label}
          </span>
        </div>
      )}
      {note && (
        <div role="status" className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex justify-center p-1">
          <span className="rounded-md bg-card px-2.5 py-1 text-2xs font-medium text-destructive shadow-sm ring-1 ring-border">{note}</span>
        </div>
      )}
    </div>
  );
}
