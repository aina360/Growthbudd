"use client";

/**
 * Module tab bar — the in-page switcher for a module whose views used to be
 * separate sidebar entries (SIP Book, Insurance, …). Consolidating them here
 * keeps one nav item per domain instead of five, while every view stays one
 * click away.
 *
 * Active tab = exact path match, or a prefix match for the module root when
 * `exact` is false (so /insurance/[id] still highlights "Policies").
 */

import Link from "next/link";
import { usePathname } from "next/navigation";

export type ModuleTab = {
  href: string;
  label: string;
  /** Match this href exactly (default). Set false to also match child routes. */
  exact?: boolean;
};

export function ModuleTabs({ tabs }: { tabs: ModuleTab[] }) {
  const pathname = usePathname() ?? "";

  // A tab may carry a query (the Insurance module's ?segment=); only its path is matched.
  const pathOf = (t: ModuleTab) => t.href.split("?")[0];
  const isActive = (t: ModuleTab) => {
    if (t.exact === false) return pathname === pathOf(t) || pathname.startsWith(pathOf(t) + "/");
    return pathname === pathOf(t);
  };
  // If no tab matched exactly, fall back to the longest href that prefixes the
  // current path — keeps a detail page (…/insurance/abc) on its parent tab.
  const anyActive = tabs.some(isActive);
  const fallback = anyActive
    ? null
    : tabs
        .filter((t) => pathname.startsWith(pathOf(t)))
        .sort((a, b) => pathOf(b).length - pathOf(a).length)[0] ?? null;

  return (
    <div className="flex items-center gap-1 overflow-x-auto scrollbar-none border-b border-border -mb-px">
      {tabs.map((t) => {
        const active = isActive(t) || t === fallback;
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={active ? "page" : undefined}
            className={`whitespace-nowrap px-3 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
              active
                ? "border-brand-navy text-brand-navy"
                : "border-transparent text-muted-foreground hover:text-foreground hover:border-border"
            }`}
          >
            {t.label}
          </Link>
        );
      })}
    </div>
  );
}

/** The SIP module's views (was: SIP Tracker + SIP Rejections + SIP At-Risk). */
export const SIP_TABS: ModuleTab[] = [
  { href: "/dashboard/sips", label: "SIP Book" },
  { href: "/dashboard/sips/at-risk", label: "At-risk" },
  { href: "/dashboard/sip-rejections", label: "Rejections" },
];
