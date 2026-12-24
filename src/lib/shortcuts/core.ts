/**
 * Keyboard shortcuts — which ones a person has, and what a key press means.
 * Pure, so it is tested without a browser; components/layout/KeyboardShortcuts
 * listens and acts.
 *
 * Two keys, one after the other: G then L goes to Leads, N then L opens a new
 * lead. A page the person's menu does not hold is not offered.
 */
export type Shortcut = { first: "g" | "n"; key: string; label: string; href: string };

const GO: Omit<Shortcut, "first">[] = [
  { key: "d", label: "Dashboard", href: "/dashboard" },
  { key: "l", label: "Leads", href: "/dashboard/leads" },
  { key: "c", label: "Clients", href: "/dashboard/investors" },
  { key: "f", label: "Families", href: "/dashboard/families" },
  { key: "t", label: "Tasks", href: "/dashboard/tasks" },
  { key: "m", label: "Meetings", href: "/dashboard/review-meetings" },
  { key: "o", label: "Opportunities", href: "/dashboard/opportunities" },
  { key: "p", label: "Proposals", href: "/dashboard/proposals" },
  { key: "i", label: "Insurance", href: "/dashboard/insurance" },
  { key: "s", label: "Service requests", href: "/dashboard/service-requests" },
  { key: "r", label: "Reports", href: "/dashboard/reports" },
];

const NEW: Omit<Shortcut, "first">[] = [
  { key: "l", label: "New lead", href: "/dashboard/leads/new" },
  { key: "c", label: "New client", href: "/dashboard/investors/new" },
  { key: "t", label: "New task", href: "/dashboard/tasks/new" },
  { key: "m", label: "New meeting", href: "/dashboard/review-meetings/new" },
  { key: "p", label: "New proposal", href: "/dashboard/proposals/new" },
];

const pathOf = (href: string) => href.split(/[?#]/)[0];

/** `pages` = the person's own menu, `adds` = what their "+ Add" button offers. */
export function shortcutsFor(pages: readonly string[], adds: readonly string[]): Shortcut[] {
  const menu = new Set(pages.map(pathOf)), create = new Set(adds.map(pathOf));
  return [
    ...GO.filter((s) => s.href === "/dashboard" || menu.has(s.href)).map((s) => ({ first: "g" as const, ...s })),
    ...NEW.filter((s) => create.has(s.href)).map((s) => ({ first: "n" as const, ...s })),
  ];
}

export type KeyResult =
  | { act: "none"; waiting: "g" | "n" | null }
  | { act: "go"; href: string }
  | { act: "search" | "help" | "next" | "prev" };

/** How long the second key may take. */
export const SECOND_KEY_MS = 1500;

export function readKey(list: readonly Shortcut[], waiting: "g" | "n" | null, key: string): KeyResult {
  const k = key.toLowerCase();
  if (waiting) {
    const hit = list.find((s) => s.first === waiting && s.key === k);
    if (hit) return { act: "go", href: hit.href };
  }
  if (key === "?") return { act: "help" };
  if (key === "/") return { act: "search" };
  if (k === "j") return { act: "next" };
  if (k === "k") return { act: "prev" };
  if (k === "g" || k === "n") return { act: "none", waiting: list.some((s) => s.first === k) ? k : null };
  return { act: "none", waiting: null };
}
