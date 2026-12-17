"use client";

/**
 * A slim bar with the client's name and the everyday actions (Log call, Send
 * mail, Send WhatsApp) that appears under the app's top bar once the client
 * header has scrolled away (client page, Design B). The page is long;
 * without it the buttons were a scroll back up away.
 *
 * Placed right after the header: a zero-height sticky holder, so it takes no
 * room in the page, with the bar hanging from it. The app scrolls inside
 * <main id="main-content">, whose top bar is 4rem tall (dashboard layout).
 */
import { useEffect, useRef, useState, type ReactNode } from "react";

export function StickyClientBar({ name, children }: { name: string; children: ReactNode }) {
  const marker = useRef<HTMLDivElement>(null);
  const [show, setShow] = useState(false);

  useEffect(() => {
    const scroller = document.getElementById("main-content");
    const el = marker.current;
    if (!scroller || !el) return;
    const check = () => {
      const top = scroller.getBoundingClientRect().top;
      // The holder sticks at the top bar's foot; until then it sits under the
      // header, so "stuck" means the header has gone up behind the top bar.
      setShow(el.getBoundingClientRect().top <= top + 64 + 1 && scroller.scrollTop > 160);
    };
    check();
    scroller.addEventListener("scroll", check, { passive: true });
    window.addEventListener("resize", check);
    return () => {
      scroller.removeEventListener("scroll", check);
      window.removeEventListener("resize", check);
    };
  }, []);

  return (
    <div ref={marker} className="sticky top-16 z-30 !mt-0 h-0 print:hidden">
      <div
        aria-hidden={!show}
        inert={!show}
        className={`-mx-4 flex items-center gap-3 overflow-hidden border-b border-border bg-card px-4 py-2 shadow-sm transition-all duration-150 sm:-mx-6 sm:px-6 ${
          show ? "translate-y-0 opacity-100" : "pointer-events-none -translate-y-2 opacity-0"
        }`}
      >
        <span className="min-w-0 flex-1 truncate text-sm font-semibold">{name}</span>
        <div className="flex shrink-0 items-center gap-2">{children}</div>
      </div>
    </div>
  );
}
