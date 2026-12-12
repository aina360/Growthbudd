"use client";

import { useEffect, type RefObject } from "react";

/**
 * Let a dropdown menu that is portalled to <body> scroll while a modal is open.
 *
 * A Radix Dialog / Sheet locks scrolling with react-remove-scroll, which cancels
 * every wheel / touch-move that starts OUTSIDE the dialog's own content. Our
 * Select and MultiSelectField render their list in a portal on <body>, so inside
 * a dialog ("Add opportunity" → Assign to) the list could not be scrolled at all.
 * react-remove-scroll listens on `document` (bubble phase), so stopping the event
 * here — before it gets there — leaves the browser's own scrolling of the list
 * alone and the lock never sees it. Pair with `overscroll-contain` so a flick at
 * the end of the list does not scroll the page behind.
 */
export function useMenuScroll(ref: RefObject<HTMLElement | null>, open: boolean) {
  useEffect(() => {
    if (!open) return;
    const el = ref.current;
    if (!el) return;
    const stop = (e: Event) => e.stopPropagation();
    el.addEventListener("wheel", stop, { passive: true });
    el.addEventListener("touchmove", stop, { passive: true });
    return () => {
      el.removeEventListener("wheel", stop);
      el.removeEventListener("touchmove", stop);
    };
  }, [ref, open]);
}
