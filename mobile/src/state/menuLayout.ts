/**
 * The user's own arrangement of the More menu (Zoho's "Rearrange modules"):
 * the order of modules and which are hidden. Per account, on this device.
 * `order: null` = the app's default grouped menu. A module the app adds later
 * is not in a saved order: it is shown after the user's own, never lost.
 */
import { create } from "zustand";
import { storageGet, storageSet, storageDelete } from "../lib/storage";
import { getAccountScope, onAccountChange } from "../lib/accountScope";

const key = (owner: string) => `menu_layout_v1.${owner}`;

interface MenuLayoutState {
  order: string[] | null;
  hidden: string[];
  hydrated: boolean;
  hydrate: () => Promise<void>;
  save: (order: string[] | null, hidden: string[]) => void;
  reset: () => void;
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

export const useMenuLayout = create<MenuLayoutState>((set) => ({
  order: null,
  hidden: [],
  hydrated: false,
  hydrate: async () => {
    const scope = getAccountScope();
    if (!scope.owner) return;
    try {
      const raw = await storageGet(key(scope.owner));
      const p = raw ? JSON.parse(raw) : null;
      if (getAccountScope().generation !== scope.generation) return;
      set({ order: p && Array.isArray(p.order) ? strings(p.order) : null, hidden: strings(p?.hidden), hydrated: true });
    } catch {
      set({ hydrated: true });
    }
  },
  save: (order, hidden) => {
    set({ order, hidden });
    const { owner } = getAccountScope();
    if (owner) storageSet(key(owner), JSON.stringify({ order, hidden })).catch(() => {});
  },
  reset: () => {
    set({ order: null, hidden: [] });
    const { owner } = getAccountScope();
    if (owner) storageDelete(key(owner)).catch(() => {});
  },
}));
onAccountChange(() => useMenuLayout.setState({ order: null, hidden: [], hydrated: false }));

/** Every available key in the user's order: saved ones first, new ones after. */
export function arrange(available: string[], order: string[] | null): string[] {
  if (!order) return available;
  const have = new Set(available);
  const saved = order.filter((k) => have.has(k));
  const seen = new Set(saved);
  return [...saved, ...available.filter((k) => !seen.has(k))];
}
