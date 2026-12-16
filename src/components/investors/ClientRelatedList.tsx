"use client";

/**
 * Related List on the client page (We Care; flag clientRelatedList) — every
 * kind of record about the client with its count, Zoho style. A click on a
 * line jumps to its section: InvestorDetailTabs switches to the tab that
 * holds an `#anchor` target and scrolls to it, and this lights the section
 * up for a moment so the eye lands on it. Lines for records the client page
 * does not list open that module filtered to the client.
 *
 * From `lg` it is a sticky column beside the tabs; below that, one
 * "Related list" button that folds the same lines open.
 */
import Link from "next/link";
import { useState } from "react";
import { ChevronDown, ListTree } from "lucide-react";
import type { RelatedItem } from "@/lib/investors/related-counts";

const GROUPS: RelatedItem["group"][] = ["Work", "Money", "Profile", "Contact"];

function flash(href: string) {
  const id = decodeURIComponent(href.slice(1));
  // After the tab switch and the smooth scroll have started.
  window.setTimeout(() => {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.remove("rl-flash");
    void el.offsetWidth; // restart the animation on a second click
    el.classList.add("rl-flash");
    window.setTimeout(() => el.classList.remove("rl-flash"), 1800);
  }, 120);
}

function Lines({ items, onPick }: { items: RelatedItem[]; onPick?: () => void }) {
  return (
    <div className="space-y-3">
      {GROUPS.map((g) => {
        const rows = items.filter((i) => i.group === g);
        if (!rows.length) return null;
        return (
          <div key={g}>
            <div className="px-2 pb-1 text-2xs font-semibold uppercase tracking-wide text-muted-foreground">{g}</div>
            <ul>
              {rows.map((i) => {
                const inner = (
                  <>
                    <span className="truncate">{i.label}</span>
                    <span
                      className={`ml-2 shrink-0 rounded-full px-2 py-px text-2xs font-semibold tabular-nums ${
                        i.count ? "bg-primary/10 text-primary" : "bg-secondary text-muted-foreground"
                      }`}
                    >
                      {i.count}
                    </span>
                  </>
                );
                const cls = "flex items-center justify-between rounded-md px-2 py-1.5 text-sm transition-colors";
                return (
                  <li key={i.key}>
                    {i.count === 0 ? (
                      // Nothing to jump to — said, not linked.
                      <span className={`${cls} text-muted-foreground`}>{inner}</span>
                    ) : i.href.startsWith("#") ? (
                      <a href={i.href} onClick={() => { flash(i.href); onPick?.(); }} className={`${cls} hover:bg-secondary`}>
                        {inner}
                      </a>
                    ) : (
                      <Link href={i.href} className={`${cls} hover:bg-secondary`}>
                        {inner}
                      </Link>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

export function ClientRelatedList({ items }: { items: RelatedItem[] }) {
  const [open, setOpen] = useState(false);
  const total = items.filter((i) => i.count > 0).length;
  return (
    <>
      <style>{`.rl-flash{animation:rl-flash 1.8s ease;border-radius:14px}@keyframes rl-flash{0%,60%{box-shadow:0 0 0 3px hsl(var(--primary)/.45)}100%{box-shadow:0 0 0 3px hsl(var(--primary)/0)}}`}</style>

      {/* Phone and tablet: one button that folds the list open. */}
      <div className="lg:hidden card-surface">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="flex w-full items-center justify-between px-4 py-3 text-sm font-semibold"
        >
          <span className="inline-flex items-center gap-2"><ListTree className="size-4 text-primary" aria-hidden /> Related list</span>
          <span className="inline-flex items-center gap-2 text-xs font-medium text-muted-foreground">
            {total} with records <ChevronDown className={`size-4 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
          </span>
        </button>
        {open && (
          <div className="border-t px-2 py-3">
            <Lines items={items} onPick={() => setOpen(false)} />
          </div>
        )}
      </div>

      {/* Desktop: a column that stays in view while the page scrolls. */}
      <nav
        aria-label="Related list"
        className="hidden lg:block sticky top-20 overflow-y-auto card-surface px-2 py-3"
        style={{ maxHeight: "calc(100vh - 6rem)" }}
      >
        <div className="px-2 pb-2 text-sm font-semibold">Related list</div>
        <Lines items={items} />
      </nav>
    </>
  );
}
