"use client";

/**
 * "Saved filters" — the person's named filters for the list on screen, with how
 * many records each matches, at the top of the list's filter panel
 * (CompactFilterBar and the Advanced filter). Stored on the server
 * (/api/saved-filters), so they follow the person to any device.
 */

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Check, ChevronDown, ChevronRight, Loader2, Pencil, Plus, Save, Star, Trash2, X } from "lucide-react";
import { notify } from "@/components/ui/Toast";
import { filterParams, hasFilters, MAX_NAME, type SavedFilter } from "@/lib/saved-filters/core";

/** What a list ships with besides the person's own. */
export type FilterPreset = { id: string; name: string; params: string };
export type SavedFilterExtras = {
  presets?: FilterPreset[];
  /** localStorage key the old per-browser views were kept under. */
  legacyKey?: string;
};

/** A filter bar hosts the section; a <CustomViews> inside it hands over its presets. */
export const SavedFiltersHost = createContext<{ extras: SavedFilterExtras; register: ((e: SavedFilterExtras) => void) | null }>({
  extras: {},
  register: null,
});

/** Views this browser kept before they were saved on the server: moved over once. */
async function importLegacy(list: string, key: string): Promise<void> {
  let old: Array<{ name?: unknown; params?: unknown; pinned?: unknown }> = [];
  try {
    old = JSON.parse(localStorage.getItem(key) ?? "[]");
  } catch {
    return;
  }
  const items = (Array.isArray(old) ? old : [])
    .filter((v) => typeof v?.name === "string" && typeof v?.params === "string" && v.params)
    .slice(0, 100)
    .map((v) => ({ name: v.name as string, params: v.params as string, pinned: v.pinned === true }));
  if (!items.length) return;
  const res = await fetch("/api/saved-filters", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ list, import: items }),
  });
  // Only forget the browser's copy once the server has it.
  if (res.ok) localStorage.removeItem(key);
}

export function SavedFiltersSection(props: SavedFilterExtras) {
  const host = useContext(SavedFiltersHost);
  const presets = props.presets ?? host.extras.presets ?? [];
  const legacyKey = props.legacyKey ?? host.extras.legacyKey;
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const [filters, setFilters] = useState<SavedFilter[] | null>(null);
  const [open, setOpen] = useState(true);
  const [busy, setBusy] = useState(false);
  /** null = not naming; otherwise what is typed for the new filter. */
  const [naming, setNaming] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);

  const current = filterParams(sp.toString());

  // Names first, then the numbers: counting must not hold the list back.
  const load = useCallback(async () => {
    const url = `/api/saved-filters?list=${encodeURIComponent(pathname)}`;
    try {
      const res = await fetch(url);
      const names: SavedFilter[] = res.ok ? (await res.json()).filters : [];
      setFilters(names);
      if (!names.length) return;
      const counted = await fetch(`${url}&counts=1`);
      if (counted.ok) setFilters((await counted.json()).filters);
    } catch {
      setFilters((f) => f ?? []);
    }
  }, [pathname]);

  useEffect(() => {
    (async () => {
      if (legacyKey) await importLegacy(pathname, legacyKey).catch(() => {});
      await load();
    })();
  }, [pathname, legacyKey, load]);

  /** One change, then the list again. True when the server took it. */
  async function send(url: string, method: "POST" | "PATCH" | "DELETE", body?: unknown): Promise<boolean> {
    setBusy(true);
    try {
      const res = await fetch(url, {
        method,
        headers: { "content-type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (!res.ok) {
        notify.error((await res.json().catch(() => ({}))).error ?? "Could not save the filter.");
        return false;
      }
      await load();
      return true;
    } finally {
      setBusy(false);
    }
  }

  function apply(params: string) {
    router.push(params ? `${pathname}?${params}` : pathname);
  }

  async function saveNew() {
    if (!naming?.trim()) return;
    if (await send("/api/saved-filters", "POST", { list: pathname, name: naming, params: current })) setNaming(null);
  }

  async function rename() {
    if (!editing?.name.trim()) return;
    if (await send(`/api/saved-filters/${editing.id}`, "PATCH", { name: editing.name })) setEditing(null);
  }

  const canSave = hasFilters(current);

  return (
    <div className="border-b border-border pb-1.5 mb-1.5">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="w-full flex items-center gap-1.5 px-2 py-1.5 text-xs font-semibold hover:bg-secondary/60 rounded"
      >
        {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        Saved filters
        {filters && <span className="rounded border border-border px-1.5 text-2xs font-medium tabular-nums">{filters.length}</span>}
        {(busy || !filters) && <Loader2 className="size-3 animate-spin text-muted-foreground" />}
      </button>

      {open && (
        <>
          <ul className="max-h-44 overflow-y-auto scrollbar-thin">
            {(filters ?? []).map((f) => {
              const active = f.params === current;
              if (editing?.id === f.id) {
                return (
                  <li key={f.id}>
                    <NameBox value={editing.name} onChange={(name) => setEditing({ id: f.id, name })} onSave={rename} onCancel={() => setEditing(null)} busy={busy} />
                  </li>
                );
              }
              return (
                <li
                  key={f.id}
                  className={`group flex items-center gap-1 border-l-2 pl-4 pr-1 text-xs ${
                    active ? "border-primary bg-brand-cyan-light/40 font-medium" : "border-transparent hover:bg-secondary/60"
                  }`}
                >
                  <button type="button" onClick={() => apply(f.params)} className="flex min-w-0 flex-1 items-center gap-2 py-1.5 text-left" title={f.name}>
                    {f.pinned && <Star className="size-3 shrink-0 fill-current text-warning" aria-label="Pinned" />}
                    <span className="truncate">{f.name}</span>
                    {f.count != null && (
                      <span className="rounded border border-border bg-card px-1.5 text-2xs tabular-nums">{f.count.toLocaleString("en-IN")}</span>
                    )}
                  </button>
                  {deleting === f.id ? (
                    <span className="flex items-center gap-1 text-2xs">
                      Delete?
                      <button
                        type="button"
                        disabled={busy}
                        onClick={async () => { await send(`/api/saved-filters/${f.id}`, "DELETE"); setDeleting(null); }}
                        className="rounded px-1.5 py-1 font-semibold text-destructive hover:bg-destructive/10"
                      >
                        Yes
                      </button>
                      <button type="button" onClick={() => setDeleting(null)} className="rounded px-1.5 py-1 hover:bg-secondary">No</button>
                    </span>
                  ) : (
                    <span className="flex items-center sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100">
                      {!active && canSave && (
                        <RowIcon label={`Save the current filters as “${f.name}”`} onClick={() => send(`/api/saved-filters/${f.id}`, "PATCH", { params: current })}>
                          <Save className="size-3" />
                        </RowIcon>
                      )}
                      <RowIcon label={f.pinned ? `Unpin “${f.name}”` : `Pin “${f.name}” to the top`} onClick={() => send(`/api/saved-filters/${f.id}`, "PATCH", { pinned: !f.pinned })}>
                        <Star className={`size-3 ${f.pinned ? "fill-current text-warning" : ""}`} />
                      </RowIcon>
                      <RowIcon label={`Rename “${f.name}”`} onClick={() => setEditing({ id: f.id, name: f.name })}>
                        <Pencil className="size-3" />
                      </RowIcon>
                      <RowIcon label={`Delete “${f.name}”`} onClick={() => setDeleting(f.id)}>
                        <Trash2 className="size-3" />
                      </RowIcon>
                    </span>
                  )}
                </li>
              );
            })}
            {presets.map((p) => {
              const active = filterParams(p.params) === current;
              return (
                <li key={p.id} className={`border-l-2 pl-4 ${active ? "border-primary bg-brand-cyan-light/40 font-medium" : "border-transparent hover:bg-secondary/60"}`}>
                  <button type="button" onClick={() => apply(p.params)} className="w-full py-1.5 text-left text-xs truncate">
                    {p.name} <span className="text-2xs text-muted-foreground">· ready-made</span>
                  </button>
                </li>
              );
            })}
          </ul>

          {naming !== null ? (
            <NameBox value={naming} onChange={setNaming} onSave={saveNew} onCancel={() => setNaming(null)} busy={busy} />
          ) : (
            <button
              type="button"
              onClick={() => setNaming("")}
              disabled={!canSave}
              className="mt-0.5 flex w-full items-center gap-1.5 rounded px-2 py-1.5 text-xs font-medium text-brand-cyan-deep hover:bg-secondary/60 disabled:font-normal disabled:text-muted-foreground disabled:hover:bg-transparent"
            >
              <Plus className="size-3.5" />
              {canSave ? "Save current filter" : "Apply a filter to save it"}
            </button>
          )}
        </>
      )}
    </div>
  );
}

function RowIcon({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} title={label} aria-label={label} className="grid size-6 place-items-center rounded text-muted-foreground hover:bg-secondary hover:text-foreground">
      {children}
    </button>
  );
}

function NameBox({
  value,
  onChange,
  onSave,
  onCancel,
  busy,
}: {
  value: string;
  onChange: (v: string) => void;
  onSave: () => void;
  onCancel: () => void;
  busy: boolean;
}) {
  return (
    <div className="flex items-center gap-1 px-2 py-1">
      <input
        autoFocus
        value={value}
        maxLength={MAX_NAME}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); onSave(); }
          if (e.key === "Escape") { e.stopPropagation(); onCancel(); }
        }}
        placeholder="Name this filter"
        aria-label="Filter name"
        className="input-base h-8 min-w-0 flex-1 text-xs"
      />
      <button type="button" onClick={onSave} disabled={busy || !value.trim()} className="btn-primary h-8 px-2" aria-label="Save">
        <Check className="size-3.5" />
      </button>
      <button type="button" onClick={onCancel} className="btn-icon" aria-label="Cancel">
        <X className="size-3.5" />
      </button>
    </div>
  );
}
