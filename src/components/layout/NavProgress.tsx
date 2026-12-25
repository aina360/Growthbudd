"use client";

/**
 * Top navigation progress bar. App Router shows no feedback between a link click
 * and the next route painting — and in dev, the first visit to a route compiles
 * on-demand (can take several seconds), so clicks feel dead ("nothing happens").
 *
 * This thin bar starts the instant an internal link is clicked and completes
 * when the address changes, which the router does as the new page renders. The
 * whole address counts, not only the path: a filter, a page number or
 * Kanban / List / Sheet changes just the part after "?". It reads the address
 * itself because useSearchParams would need a Suspense boundary in the root
 * layout. Dependency-free; works in dev and production (in prod the compile lag
 * is gone, so it just flashes).
 */

import { useEffect, useState } from "react";

/** A click that never changes the address (cancelled, or sent back to the same page) stops here. */
const GIVE_UP_MS = 15_000;
const address = () => window.location.pathname + window.location.search;

export function NavProgress() {
  /** The page the click was made on; null when nothing is loading. */
  const [from, setFrom] = useState<{ url: string } | null>(null);
  const [width, setWidth] = useState(0);
  const visible = from !== null;

  // The address moved on → snap to 100%, then fade out.
  useEffect(() => {
    if (!from) return;
    const started = Date.now();
    let fade: ReturnType<typeof setTimeout> | undefined;
    const watch = setInterval(() => {
      if (address() === from.url && Date.now() - started < GIVE_UP_MS) return;
      clearInterval(watch);
      setWidth(100);
      fade = setTimeout(() => { setFrom(null); setWidth(0); }, 250);
    }, 100);
    return () => { clearInterval(watch); clearTimeout(fade); };
  }, [from]);

  // Start on any same-origin link click that changes the page.
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as HTMLElement)?.closest?.("a");
      if (!a) return;
      const href = a.getAttribute("href");
      if (!href || !href.startsWith("/") || a.getAttribute("target") === "_blank" || a.hasAttribute("download")) return;
      const to = new URL(href, window.location.href);
      if (to.origin !== window.location.origin || to.pathname + to.search === address()) return; // same page
      setFrom({ url: address() });
      setWidth(0);
      // Creep toward 90% with a long ease so it keeps moving during a slow compile.
      requestAnimationFrame(() => setWidth(90));
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  if (!visible) return null;

  return (
    <div className="fixed top-0 left-0 right-0 z-[200] h-0.5 pointer-events-none">
      <div
        className="h-full bg-gradient-to-r from-brand-navy via-brand-cyan to-brand-cyan-light shadow-[0_0_8px_rgba(14,165,233,0.6)]"
        style={{
          width: `${width}%`,
          transition: width === 100 ? "width 0.2s ease-out, opacity 0.3s" : "width 8s cubic-bezier(0.05, 0.7, 0.1, 1)",
          opacity: width === 100 ? 0 : 1,
        }}
      />
    </div>
  );
}
