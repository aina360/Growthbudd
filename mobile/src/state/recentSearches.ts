/**
 * The last few things typed into global search (only terms that led to opening
 * a result), newest first, per account on this phone — so "that client I looked
 * up this morning" is one tap. Same storage and sign-out rules as recently viewed.
 */
import { create } from "zustand";
import { storageGet, storageSet, storageDelete } from "../lib/storage";
import { getAccountScope, onAccountChange } from "../lib/accountScope";

const key = (owner: string) => `recent_searches_v1.${owner}`;
const MAX = 6;

interface State {
  terms: string[];
  add: (term: string) => void;
  hydrate: () => Promise<void>;
  clear: () => void;
}

const persist = (terms: string[]) => {
  const { owner } = getAccountScope();
  if (owner) storageSet(key(owner), JSON.stringify(terms)).catch(() => {});
};

export const useRecentSearches = create<State>((set) => ({
  terms: [],
  add: (term) => set((s) => {
    const t = term.trim();
    if (t.length < 2) return s;
    const terms = [t, ...s.terms.filter((x) => x.toLowerCase() !== t.toLowerCase())].slice(0, MAX);
    persist(terms);
    return { terms };
  }),
  hydrate: async () => {
    const scope = getAccountScope();
    if (!scope.owner) return;
    try {
      const parsed = JSON.parse((await storageGet(key(scope.owner))) ?? "[]");
      if (Array.isArray(parsed) && getAccountScope().generation === scope.generation) {
        set({ terms: parsed.filter((x): x is string => typeof x === "string").slice(0, MAX) });
      }
    } catch { /* start empty */ }
  },
  clear: () => {
    set({ terms: [] });
    const { owner } = getAccountScope();
    if (owner) storageDelete(key(owner)).catch(() => {});
  },
}));
onAccountChange(() => useRecentSearches.setState({ terms: [] }));
