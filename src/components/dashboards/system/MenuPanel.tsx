"use client";

/**
 * The panel under a filter-bar button. It opens in line with the button's left
 * edge and slides left only as far as it must to stay inside the page's
 * content area, so it is never cut off by the sidebar or the screen edge
 * whichever row or width its button wrapped to.
 */

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Space kept between the panel and the edge of the content area. */
const EDGE = 8;

/** How far to move a panel (px) so it sits inside [left, right]; the left edge wins. */
export function panelShift(panel: { left: number; right: number }, area: { left: number; right: number }): number {
  const over = Math.min(0, area.right - EDGE - panel.right);
  return Math.max(over, area.left + EDGE - panel.left);
}

export function MenuPanel({ className, role, children }: { className?: string; role?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [left, setLeft] = useState(0);

  useLayoutEffect(() => {
    const place = () => {
      const el = ref.current;
      const anchor = el?.parentElement;
      if (!el || !anchor) return;
      const start = anchor.getBoundingClientRect().left;
      const content = el.closest(".dashboard-content")?.getBoundingClientRect();
      const width = document.documentElement.clientWidth;
      setLeft(panelShift(
        { left: start, right: start + el.offsetWidth },
        { left: Math.max(0, content?.left ?? 0), right: Math.min(width, content?.right ?? width) },
      ));
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, []);

  return (
    <div
      ref={ref}
      role={role}
      style={{ left }}
      className={cn("absolute top-full z-40 mt-1 max-w-[calc(100vw-2rem)] rounded-lg border border-border bg-card p-1 shadow-lg", className)}
    >
      {children}
    </div>
  );
}
