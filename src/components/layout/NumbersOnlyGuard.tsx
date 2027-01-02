"use client";

/**
 * No letters in an amount or number field, anywhere in the app: one listener
 * for every field that `numberKind` calls a number or a phone number.
 */

import { useEffect } from "react";
import { notify } from "@/components/ui/Toast";
import { cleanPaste, numberKind, takes } from "@/lib/forms/numbers-only";

export function NumbersOnlyGuard() {
  useEffect(() => {
    const onBeforeInput = (e: InputEvent) => {
      const el = e.target;
      if (!(el instanceof HTMLInputElement)) return;
      const kind = numberKind({ type: el.type, inputMode: el.inputMode, letters: el.dataset.letters });
      if (!kind) return;
      const text = e.data ?? e.dataTransfer?.getData("text/plain") ?? "";
      if (!text || takes(kind, text)) return;
      e.preventDefault();
      if (e.inputType !== "insertFromPaste" && e.inputType !== "insertFromDrop") return;
      const clean = cleanPaste(kind, text);
      if (clean) document.execCommand("insertText", false, el.type === "number" ? clean.replace(/[,\s]/g, "") : clean);
      else notify.info("Only numbers go in this field.");
    };
    document.addEventListener("beforeinput", onBeforeInput, { capture: true });
    return () => document.removeEventListener("beforeinput", onBeforeInput, { capture: true });
  }, []);
  return null;
}
