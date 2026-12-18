"use client";

/**
 * The firm's client-category choices for a client component that is not handed
 * them by its page (the Add client form, the bulk bar, the mass-update dialog).
 * One request per page load, shared; until it answers (or if it fails) the
 * four letters are offered under their default names, so a picker is never empty.
 */

import { useEffect, useState } from "react";
import { categoryOptions, type CategoryOption, type CategoryRow } from "./client-categories";

let cached: Promise<CategoryRow[]> | null = null;

function fetchRows(): Promise<CategoryRow[]> {
  if (!cached) {
    cached = fetch("/api/masters/client_category")
      .then((r) => (r.ok ? r.json() : { values: [] }))
      .then((j) => (Array.isArray(j.values) ? (j.values as CategoryRow[]) : []))
      .catch(() => {
        cached = null;
        return [] as CategoryRow[];
      });
  }
  return cached;
}

/** Drop the shared answer (after the names are edited on the same page). */
export function forgetClientCategories() {
  cached = null;
}

export function useClientCategoryOptions(current?: string | null): CategoryOption[] {
  const [rows, setRows] = useState<CategoryRow[] | null>(null);
  useEffect(() => {
    let live = true;
    fetchRows().then((r) => live && setRows(r));
    return () => {
      live = false;
    };
  }, []);
  return categoryOptions(rows, current);
}

let autoCached: Promise<boolean> | null = null;

/** True when the firm sets client categories automatically (family AUM / SIP). */
export function useCategoryAuto(): boolean {
  const [auto, setAuto] = useState(false);
  useEffect(() => {
    let live = true;
    if (!autoCached) {
      autoCached = fetch("/api/client-categories/rule")
        .then((r) => (r.ok ? r.json() : {}))
        .then((j: { rule?: { enabled?: boolean } }) => j?.rule?.enabled === true)
        .catch(() => {
          autoCached = null;
          return false;
        });
    }
    autoCached.then((a) => live && setAuto(a));
    return () => {
      live = false;
    };
  }, []);
  return auto;
}
