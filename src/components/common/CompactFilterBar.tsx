"use client";

/**
 * CompactFilterBar — one clean row: a search box + a single "Filters" button
 * whose dropdown holds every filter as a collapsible sub-section (multi-select
 * or date range). Replaces a long strip of individual filter chips.
 *
 * All state lives in URL search params, so the SSR'd page reads them and the
 * URL stays shareable — same contract as the older FilterBar.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams, usePathname } from "next/navigation";
import { Search, X, ChevronDown, ChevronRight, SlidersHorizontal, Loader2, ArrowDownUp, Check } from "lucide-react";
import { formatMoney } from "@/lib/format";
import { DateRangeField } from "@/components/ui/DateRangeField";
import { formatTimeLabel } from "@/lib/dates/typed-date";
import { SEARCH_ABOVE } from "@/components/ui/Select";
import { SavedFiltersHost, SavedFiltersSection, type SavedFilterExtras } from "@/components/common/SavedFilters";

/**
 * Accepts the full legacy `FilterDef` union so any page still on the old
 * <FilterBar> can move to this one by swapping the import — `search` becomes the
 * search box, `sort` becomes the icon-only sort dropdown, and select/multi/
 * date_range become sections inside the single Filters dropdown.
 */
export type CompactFilter = (
  | { type: "search"; key: string; placeholder?: string }
  | { type: "select"; key: string; label: string; options: { value: string; label: string }[]; allLabel?: string }
  | { type: "multi"; key: string; label: string; options: { value: string; label: string }[] }
  | { type: "sort"; key: string; label: string; options: { value: string; label: string }[] }
  /** `withTime`: each end also takes a time — the params then read `yyyy-mm-ddTHH:mm` (India time). */
  | { type: "date_range"; key: string; label: string; withTime?: boolean }
  /** A rupee range: `${key}_min` (inclusive) and `${key}_max` (exclusive), in
   *  rupees. Presets are one-click bands; a custom range takes lakh / crore. */
  | { type: "amount_range"; key: string; label: string; presets?: AmountPreset[] }
  /** A set of INDEPENDENT boolean params (?mine=1&no_rm=1…), each with its
   *  own URL key — what a "quick filters" chip strip really is. */
  | {
      type: "flags";
      label: string;
      options: { key: string; label: string; count?: number }[];
    }
  /** Free text: the list keeps rows whose field CONTAINS what was typed. */
  | { type: "text"; key: string; label: string; placeholder?: string }
) & {
  /** Heading the filter sits under in the panel (consecutive filters share it). */
  group?: string;
};

/** Past this many filters the panel gets a "Find a filter" box. */
const FIND_THRESHOLD = 6;

export type AmountPreset = { label: string; min?: number; max?: number };

/** "₹10 L – ₹1 Cr", "₹5 Cr and above", "Under ₹1 L". */
function amountSummary(min: string, max: string, presets?: AmountPreset[]): string {
  if (!min && !max) return "";
  const lo = min ? Number(min) : undefined;
  const hi = max ? Number(max) : undefined;
  const preset = presets?.find((p) => p.min === lo && p.max === hi);
  if (preset) return preset.label;
  const m = (n: number) => formatMoney(n, { decimals: n % 100000 === 0 ? 0 : 1 }).replace(" Lakh", " L");
  if (lo != null && hi != null) return `${m(lo)} – ${m(hi)}`;
  if (lo != null) return `${m(lo)} and above`;
  return `Under ${m(hi!)}`;
}

export function CompactFilterBar({
  searchKey: searchKeyProp,
  searchPlaceholder: searchPlaceholderProp,
  filters: allFilters,
  sort: sortProp,
  totalCount,
  rightSlot,
  leftSlot,
  bare = false,
}: {
  searchKey?: string;
  searchPlaceholder?: string;
  filters: CompactFilter[];
  /** Optional sort control rendered inline (a list is always sorted by something). */
  sort?: { key: string; options: { value: string; label: string }[] };
  totalCount?: number;
  rightSlot?: React.ReactNode;
  /** Slot rendered at the START of the row (parity with the legacy FilterBar). */
  leftSlot?: React.ReactNode;
  /** Render without the card wrapper (e.g. embedded inside a table header). */
  bare?: boolean;
}) {
  // Split the incoming defs: search + sort get their own controls, the rest are
  // sections inside the Filters dropdown.
  const searchDef = allFilters.find((f) => f.type === "search") as Extract<CompactFilter, { type: "search" }> | undefined;
  const sortDef = allFilters.find((f) => f.type === "sort") as Extract<CompactFilter, { type: "sort" }> | undefined;
  const filters = allFilters.filter(
    (f) => f.type === "multi" || f.type === "select" || f.type === "date_range" || f.type === "flags" || f.type === "amount_range" || f.type === "text"
  ) as Array<Extract<CompactFilter, { type: "multi" | "select" | "date_range" | "flags" | "amount_range" | "text" }>>;
  const searchKey = searchKeyProp ?? searchDef?.key ?? "q";
  const searchPlaceholder = searchPlaceholderProp ?? searchDef?.placeholder ?? "Search…";
  const sort = sortProp ?? (sortDef ? { key: sortDef.key, options: sortDef.options } : undefined);
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [openSection, setOpenSection] = useState<string | null>(null);
  const [find, setFind] = useState("");
  const [sortOpen, setSortOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  /** Room below the Filters button when it was opened, so the panel stays on the screen. */
  const [room, setRoom] = useState<number>();
  // A <CustomViews> in the row hands the panel its ready-made views.
  const [extras, setExtras] = useState<SavedFilterExtras>({});
  const sortRef = useRef<HTMLDivElement>(null);

  const values = useMemo(() => {
    const out: Record<string, any> = {};
    for (const f of allFilters) {
      if (f.type === "multi") {
        const v = sp.get(f.key);
        out[f.key] = v ? v.split(",").filter(Boolean) : [];
      } else if (f.type === "select" || f.type === "text") {
        out[f.key] = sp.get(f.key) ?? "";
      } else if (f.type === "date_range") {
        out[`${f.key}_from`] = sp.get(`${f.key}_from`) ?? "";
        out[`${f.key}_to`] = sp.get(`${f.key}_to`) ?? "";
      } else if (f.type === "amount_range") {
        out[`${f.key}_min`] = sp.get(`${f.key}_min`) ?? "";
        out[`${f.key}_max`] = sp.get(`${f.key}_max`) ?? "";
      } else if (f.type === "flags") {
        for (const o of f.options) out[o.key] = sp.get(o.key) === "1";
      }
    }
    return out;
  }, [sp, allFilters]);

  useEffect(() => {
    if (!open) return;
    function onDown(e: MouseEvent) {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  useEffect(() => {
    if (!sortOpen) return;
    function onDown(e: MouseEvent) {
      if (sortRef.current && !sortRef.current.contains(e.target as Node)) setSortOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [sortOpen]);

  function pushParams(next: Record<string, any>) {
    setBusy(true);
    const params = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(next)) {
      if (v == null || v === "" || (Array.isArray(v) && v.length === 0)) params.delete(k);
      else if (Array.isArray(v)) params.set(k, v.join(","));
      else params.set(k, String(v));
    }
    params.delete("page");
    params.delete("upage"); // a screen with two lists (Meetings) pages each on its own
    params.delete("ppage");
    router.push(`${pathname}?${params.toString()}`);
    setTimeout(() => setBusy(false), 600);
  }

  /** How many distinct filters are active (search excluded). */
  const activeCount = filters.reduce((n, f) => {
    if (f.type === "flags") return n + f.options.filter((o) => values[o.key]).length;
    if (f.type === "multi") return n + ((values[f.key] as string[]).length > 0 ? 1 : 0);
    if (f.type === "select" || f.type === "text") return n + (values[f.key] ? 1 : 0);
    if (f.type === "amount_range") return n + (values[`${f.key}_min`] || values[`${f.key}_max`] ? 1 : 0);
    return n + (values[`${f.key}_from`] || values[`${f.key}_to`] ? 1 : 0);
  }, 0);

  function clearAll() {
    const next: Record<string, any> = {};
    for (const f of filters) {
      if (f.type === "flags") for (const o of f.options) next[o.key] = "";
      else if (f.type === "multi") next[f.key] = [];
      else if (f.type === "select" || f.type === "text") next[f.key] = "";
      else if (f.type === "amount_range") {
        next[`${f.key}_min`] = "";
        next[`${f.key}_max`] = "";
      } else {
        next[`${f.key}_from`] = "";
        next[`${f.key}_to`] = "";
      }
    }
    // "Clear all" also clears the Advanced filter popover's conditions (?af=).
    next.af = "";
    pushParams(next);
  }

  // The panel's sections, narrowed by "Find a filter" (label or group).
  const needle = find.trim().toLowerCase();
  const shown = needle
    ? filters.filter((f) => f.label.toLowerCase().includes(needle) || (f.group ?? "").toLowerCase().includes(needle))
    : filters;

  /** Short summary of a section's active selection, shown on its collapsed row. */
  function summaryFor(f: (typeof filters)[number]): string {
    if (f.type === "flags") {
      const on = f.options.filter((o) => values[o.key]);
      if (!on.length) return "";
      return on.length === 1 ? on[0].label : `${on.length} selected`;
    }
    if (f.type === "multi") {
      const v = values[f.key] as string[];
      if (!v.length) return "";
      const labels = v.map((x) => f.options.find((o) => o.value === x)?.label ?? x);
      return labels.length <= 2 ? labels.join(", ") : `${labels.length} selected`;
    }
    if (f.type === "select") {
      const v = values[f.key] as string;
      return v ? f.options.find((o) => o.value === v)?.label ?? v : "";
    }
    if (f.type === "amount_range") return amountSummary(values[`${f.key}_min`], values[`${f.key}_max`], f.presets);
    if (f.type === "text") return values[f.key] ? `“${values[f.key]}”` : "";
    const from = values[`${f.key}_from`];
    const to = values[`${f.key}_to`];
    if (!from && !to) return "";
    const show = (v: unknown) => String(v).replace("T", " ");
    return `${from ? show(from) : "…"} → ${to ? show(to) : "…"}`;
  }

  return (
    <SavedFiltersHost.Provider value={{ extras, register: filters.length ? setExtras : null }}>
    <div className={bare ? "relative z-30 w-full" : "card-surface p-2.5 relative z-30"}>
      <div className="flex items-center gap-2 flex-wrap">
        {leftSlot}
        {/* Search */}
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground pointer-events-none" />
          <SearchInput
            initial={sp.get(searchKey) ?? ""}
            placeholder={searchPlaceholder}
            onSubmit={(v) => pushParams({ [searchKey]: v })}
          />
        </div>

        {/* Push the filter / sort / view controls to the right, grouped. */}
        <div className="flex-1" />

        {/* Single Filters dropdown — hidden when there are no filters to show,
            otherwise the button opens an empty panel (search-only callers). */}
        <div className={`relative ${filters.length === 0 ? "hidden" : ""}`} ref={panelRef}>
          <button
            type="button"
            onClick={(e) => {
              setRoom(Math.max(320, window.innerHeight - e.currentTarget.getBoundingClientRect().bottom - 12));
              setOpen((o) => !o);
            }}
            title="Filters"
            aria-label="Filters"
            className={`relative inline-flex items-center justify-center rounded-lg border size-8 transition ${
              activeCount > 0
                ? "bg-brand-cyan-light/40 border-brand-cyan/40 text-brand-cyan-deep"
                : "bg-card border-border hover:bg-brand-cyan-light/40"
            }`}
          >
            <SlidersHorizontal className="size-4" />
            {activeCount > 0 && (
              <span className="absolute -top-1.5 -right-1.5 bg-brand-cyan text-white rounded-full min-w-[15px] h-[15px] px-1 text-2xs font-bold tabular-nums flex items-center justify-center">{activeCount}</span>
            )}
          </button>

          {open && (
            <div style={{ maxHeight: room }} className="absolute right-0 top-full mt-1 z-50 w-[300px] max-h-[80vh] overflow-y-auto scrollbar-thin card-elevated bg-card p-1.5">
              <SavedFiltersSection />
              <p className="px-2 py-1 text-xs font-semibold">Filter by</p>
              {filters.length > FIND_THRESHOLD && (
                <div className="relative p-1 pb-1.5">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground pointer-events-none" />
                  <input
                    value={find}
                    onChange={(e) => setFind(e.target.value)}
                    placeholder="Find a filter…"
                    aria-label="Find a filter"
                    className="input-base h-8 pl-8 text-xs w-full"
                  />
                </div>
              )}
              <div className="max-h-[50vh] overflow-y-auto scrollbar-thin">
                {shown.length === 0 && <p className="px-2 py-2 text-xs text-muted-foreground">No filter by that name.</p>}
                {shown.map((f, i) => {
                  // A flags section owns several URL keys, so it is identified
                  // by its label rather than a single key.
                  const sectionId = f.type === "flags" ? `flags:${f.label}` : f.key;
                  const isOpen = openSection === sectionId;
                  const summary = summaryFor(f);
                  // A heading where the group changes among the filters shown.
                  const heading = f.group && shown[i - 1]?.group !== f.group ? f.group : null;
                  return (
                    <div key={sectionId} className="border-b border-border last:border-0">
                      {heading && (
                        <div className="px-2 pt-2 pb-0.5 text-2xs uppercase tracking-wider text-muted-foreground font-semibold">{heading}</div>
                      )}
                      <button
                        type="button"
                        onClick={() => setOpenSection(isOpen ? null : sectionId)}
                        className="w-full flex items-center gap-1.5 px-2 py-2 text-xs hover:bg-secondary/60 rounded"
                      >
                        {isOpen ? <ChevronDown className="size-3 opacity-60" /> : <ChevronRight className="size-3 opacity-60" />}
                        <span className="font-medium">{f.label}</span>
                        {summary && <span className="ml-auto text-2xs text-brand-cyan-deep truncate max-w-[120px]">{summary}</span>}
                      </button>

                      {isOpen && (
                        <div className="px-2 pb-2 pt-0.5">
                          {f.type === "flags" ? (
                            <ul className="space-y-0.5 max-h-60 overflow-y-auto scrollbar-thin">
                              {f.options.map((o) => {
                                const checked = !!values[o.key];
                                return (
                                  <li key={o.key}>
                                    <label
                                      className={`flex items-center gap-2 px-2 py-1.5 text-xs rounded cursor-pointer transition ${
                                        checked ? "bg-brand-cyan-light/40 text-brand-cyan-deep font-medium" : "hover:bg-secondary/60"
                                      }`}
                                    >
                                      <input
                                        type="checkbox"
                                        checked={checked}
                                        onChange={() => pushParams({ [o.key]: checked ? "" : "1" })}
                                        className="size-3.5 rounded border-border accent-brand-cyan"
                                      />
                                      <span className="truncate">{o.label}</span>
                                      {typeof o.count === "number" && (
                                        <span className="ml-auto tabular-nums text-2xs text-muted-foreground">{o.count}</span>
                                      )}
                                    </label>
                                  </li>
                                );
                              })}
                            </ul>
                          ) : f.type === "multi" ? (
                            <OptionList label={f.label} options={f.options}>
                              {(shown) => (
                                <>
                                  {shown.map((o) => {
                                    const cur = values[f.key] as string[];
                                    const checked = cur.includes(o.value);
                                    return (
                                      <li key={o.value}>
                                        <label
                                          className={`flex items-center gap-2 px-2 py-1.5 text-xs rounded cursor-pointer transition ${
                                            checked ? "bg-brand-cyan-light/40 text-brand-cyan-deep font-medium" : "hover:bg-secondary/60"
                                          }`}
                                        >
                                          <input
                                            type="checkbox"
                                            checked={checked}
                                            onChange={() =>
                                              pushParams({ [f.key]: checked ? cur.filter((v) => v !== o.value) : [...cur, o.value] })
                                            }
                                            className="size-3.5 rounded border-border accent-brand-cyan"
                                          />
                                          <span className="capitalize truncate">{o.label}</span>
                                        </label>
                                      </li>
                                    );
                                  })}
                                </>
                              )}
                            </OptionList>
                          ) : f.type === "select" ? (
                            <OptionList label={f.label} options={f.options}>
                              {(shown) => (
                                <>
                                  <li>
                                    <button
                                      type="button"
                                      onClick={() => pushParams({ [f.key]: "" })}
                                      className={`w-full text-left flex items-center gap-2 px-2 py-1.5 text-xs rounded transition ${
                                        !values[f.key] ? "bg-brand-cyan-light/40 text-brand-cyan-deep font-medium" : "hover:bg-secondary/60"
                                      }`}
                                    >
                                      {!values[f.key] ? <Check className="size-3.5 shrink-0" /> : <span className="size-3.5 shrink-0" />}
                                      {f.allLabel ?? `All ${f.label.toLowerCase()}`}
                                    </button>
                                  </li>
                                  {shown.map((o) => {
                                    const checked = values[f.key] === o.value;
                                    return (
                                      <li key={o.value}>
                                        <button
                                          type="button"
                                          onClick={() => pushParams({ [f.key]: checked ? "" : o.value })}
                                          className={`w-full text-left flex items-center gap-2 px-2 py-1.5 text-xs rounded transition ${
                                            checked ? "bg-brand-cyan-light/40 text-brand-cyan-deep font-medium" : "hover:bg-secondary/60"
                                          }`}
                                        >
                                          {checked ? <Check className="size-3.5 shrink-0" /> : <span className="size-3.5 shrink-0" />}
                                          <span className="capitalize truncate">{o.label}</span>
                                        </button>
                                      </li>
                                    );
                                  })}
                                </>
                              )}
                            </OptionList>
                          ) : f.type === "text" ? (
                            <TextFilterSection
                              label={f.label}
                              placeholder={f.placeholder}
                              value={values[f.key]}
                              onApply={(v) => pushParams({ [f.key]: v })}
                            />
                          ) : f.type === "amount_range" ? (
                            <AmountRangeSection
                              key={`${values[`${f.key}_min`]}|${values[`${f.key}_max`]}`}
                              filterKey={f.key}
                              label={f.label}
                              presets={f.presets ?? []}
                              min={values[`${f.key}_min`]}
                              max={values[`${f.key}_max`]}
                              onApply={(min, max) => pushParams({ [`${f.key}_min`]: min, [`${f.key}_max`]: max })}
                            />
                          ) : f.withTime ? (
                            <DateTimeRangeSection
                              label={f.label}
                              from={String(values[`${f.key}_from`] || "")}
                              to={String(values[`${f.key}_to`] || "")}
                              onChange={(from, to) => pushParams({ [`${f.key}_from`]: from, [`${f.key}_to`]: to })}
                            />
                          ) : (
                            // Inline calendar: a floating one would cover this panel.
                            <DateRangeField
                              from={String(values[`${f.key}_from`] || "")}
                              to={String(values[`${f.key}_to`] || "")}
                              fromLabel={`${f.label} from`}
                              toLabel="To"
                              onChange={(from, to) => pushParams({ [`${f.key}_from`]: from, [`${f.key}_to`]: to })}
                            />
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {activeCount > 0 && (
                <div className="border-t border-border pt-1.5 mt-1">
                  <button onClick={clearAll} className="w-full text-xs text-destructive hover:bg-destructive/10 rounded py-1.5 font-medium">
                    Clear all filters
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {sort && (
          <div className="relative" ref={sortRef}>
            <button
              type="button"
              onClick={() => setSortOpen((o) => !o)}
              title="Sort"
              aria-label="Sort"
              className={`inline-flex items-center justify-center rounded-lg border size-8 transition ${
                sp.get(sort.key)
                  ? "bg-brand-cyan-light/40 border-brand-cyan/40 text-brand-cyan-deep"
                  : "bg-card border-border hover:bg-brand-cyan-light/40"
              }`}
            >
              <ArrowDownUp className="size-4" />
            </button>
            {sortOpen && (
              <div className="absolute right-0 top-full mt-1 z-50 w-52 card-elevated bg-card p-1 animate-scale-in">
                <div className="px-2 py-1 text-2xs uppercase font-bold tracking-wide text-muted-foreground">Sort by</div>
                {sort.options.map((o) => {
                  const active = o.value === (sp.get(sort.key) || sort.options[0]?.value || "");
                  return (
                    <button
                      key={o.value}
                      type="button"
                      onClick={() => { pushParams({ [sort.key]: o.value }); setSortOpen(false); }}
                      className={`w-full text-left flex items-center gap-2 rounded px-2 py-1.5 text-xs transition ${
                        active ? "bg-brand-cyan-light/50 text-brand-cyan-deep font-semibold" : "hover:bg-secondary/60"
                      }`}
                    >
                      {active ? <Check className="size-3.5 shrink-0" /> : <span className="size-3.5 shrink-0" />}
                      {o.label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {activeCount > 0 && (
          <button onClick={clearAll} className="btn-ghost text-xs text-muted-foreground hover:text-destructive">
            <X className="size-3" /> Clear
          </button>
        )}

        {busy && <Loader2 className="size-3.5 animate-spin text-brand-cyan" />}
        {totalCount != null && (
          <span className="text-xs text-muted-foreground tabular-nums">
            {totalCount.toLocaleString("en-IN")} result{totalCount === 1 ? "" : "s"}
          </span>
        )}
        {rightSlot}
      </div>
    </div>
    </SavedFiltersHost.Provider>
  );
}

/**
 * Amount range: one-click bands, then a custom "from – to" in lakh or crore.
 * Nothing is pushed while typing; Apply sends both bounds at once.
 */
function AmountRangeSection({
  filterKey,
  label,
  presets,
  min,
  max,
  onApply,
}: {
  filterKey: string;
  label: string;
  presets: AmountPreset[];
  min: string;
  max: string;
  onApply: (min: string, max: string) => void;
}) {
  const [unit, setUnit] = useState<"lakh" | "crore">(() =>
    [min, max].some((v) => v && Number(v) >= 1e7 && Number(v) % 1e7 === 0) ? "crore" : "lakh"
  );
  const scale = unit === "crore" ? 1e7 : 1e5;
  const toText = (v: string) => (v ? String(Number(v) / scale) : "");
  const [lo, setLo] = useState(() => toText(min));
  const [hi, setHi] = useState(() => toText(max));
  const [err, setErr] = useState<string | null>(null);

  function changeUnit(next: "lakh" | "crore") {
    const nextScale = next === "crore" ? 1e7 : 1e5;
    const conv = (t: string) => (t.trim() === "" || Number.isNaN(Number(t)) ? t : String((Number(t) * scale) / nextScale));
    setLo(conv(lo));
    setHi(conv(hi));
    setUnit(next);
  }

  function apply() {
    const parse = (t: string) => (t.trim() === "" ? null : Number(t));
    const a = parse(lo);
    const b = parse(hi);
    if ((a != null && (!Number.isFinite(a) || a < 0)) || (b != null && (!Number.isFinite(b) || b < 0))) {
      setErr("Enter amounts of zero or more.");
      return;
    }
    if (a != null && b != null && a >= b) {
      setErr("“To” must be more than “From”.");
      return;
    }
    setErr(null);
    onApply(a == null ? "" : String(Math.round(a * scale)), b == null ? "" : String(Math.round(b * scale)));
  }

  return (
    <div className="space-y-2">
      {presets.length > 0 && (
        <ul className="space-y-0.5">
          {presets.map((p) => {
            const pMin = p.min != null ? String(p.min) : "";
            const pMax = p.max != null ? String(p.max) : "";
            const checked = pMin === min && pMax === max && (min !== "" || max !== "");
            return (
              <li key={p.label}>
                <button
                  type="button"
                  onClick={() => onApply(checked ? "" : pMin, checked ? "" : pMax)}
                  className={`w-full text-left flex items-center gap-2 px-2 py-1.5 text-xs rounded transition ${
                    checked ? "bg-brand-cyan-light/40 text-brand-cyan-deep font-medium" : "hover:bg-secondary/60"
                  }`}
                >
                  {checked ? <Check className="size-3.5 shrink-0" /> : <span className="size-3.5 shrink-0" />}
                  {p.label}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="rounded border border-border p-2 space-y-1.5">
        <div className="flex items-center justify-between text-2xs font-medium text-muted-foreground">
          <span>Custom range</span>
          <span className="inline-flex overflow-hidden rounded border border-border">
            {(["lakh", "crore"] as const).map((u) => (
              <button
                key={u}
                type="button"
                onClick={() => changeUnit(u)}
                aria-pressed={unit === u}
                className={`px-1.5 py-0.5 ${unit === u ? "bg-secondary text-foreground" : "hover:bg-secondary/60"}`}
              >
                {u === "lakh" ? "₹ Lakh" : "₹ Crore"}
              </button>
            ))}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <input
            inputMode="decimal"
            value={lo}
            onChange={(e) => setLo(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && apply()}
            placeholder="From"
            aria-label={`${label} from, in ${unit}`}
            id={`${filterKey}-min`}
            className="input-base h-7 text-2xs flex-1 min-w-0"
          />
          <span className="text-muted-foreground text-xs">–</span>
          <input
            inputMode="decimal"
            value={hi}
            onChange={(e) => setHi(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && apply()}
            placeholder="To"
            aria-label={`${label} to, in ${unit}`}
            id={`${filterKey}-max`}
            className="input-base h-7 text-2xs flex-1 min-w-0"
          />
          <button type="button" onClick={apply} className="btn-secondary h-7 px-2 text-2xs">
            Apply
          </button>
        </div>
        {err ? (
          <p className="text-2xs text-destructive">{err}</p>
        ) : (
          <p className="text-2xs text-muted-foreground">Leave one side empty for “and above” or “under”.</p>
        )}
      </div>
    </div>
  );
}

/** Free-text filter: nothing is pushed while typing; Enter or Apply sends it. */
function TextFilterSection({
  label,
  placeholder,
  value,
  onApply,
}: {
  label: string;
  placeholder?: string;
  value: string;
  onApply: (v: string) => void;
}) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <div className="flex items-center gap-1.5">
      <input
        value={v}
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && onApply(v.trim())}
        placeholder={placeholder ?? "Contains…"}
        aria-label={`${label} contains`}
        className="input-base h-7 text-2xs flex-1 min-w-0"
      />
      <button type="button" onClick={() => onApply(v.trim())} className="btn-secondary h-7 px-2 text-2xs">
        Apply
      </button>
      {value && (
        <button type="button" onClick={() => onApply("")} className="btn-ghost h-7 px-1.5 text-2xs" aria-label={`Clear ${label}`}>
          <X className="size-3" />
        </button>
      )}
    </div>
  );
}

/** A section's options; a long list gets a box to type in (cleared when the section closes). */
function OptionList({ label, options, children }: {
  label: string;
  options: { value: string; label: string }[];
  children: (shown: { value: string; label: string }[]) => React.ReactNode;
}) {
  const [query, setQuery] = useState("");
  const long = options.length > SEARCH_ABOVE;
  const needle = query.trim().toLowerCase();
  const shown = long && needle ? options.filter((o) => o.label.toLowerCase().includes(needle)) : options;
  return (
    <>
      {long && (
        <input
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={`Search ${label}…`}
          aria-label={`Search ${label}`}
          className="input-base mb-1 h-8 w-full text-xs"
        />
      )}
      <ul className="space-y-0.5 max-h-52 overflow-y-auto scrollbar-thin">
        {children(shown)}
        {shown.length === 0 && <li className="text-2xs text-muted-foreground px-1 py-1">{options.length ? "No matches" : "No options"}</li>}
      </ul>
    </>
  );
}

function SearchInput({ initial, placeholder, onSubmit }: { initial: string; placeholder: string; onSubmit: (v: string) => void }) {
  const [v, setV] = useState(initial);
  const dirty = useRef(false);
  /** The last value we pushed into the URL. Anything else arriving in `initial`
   *  is an EXTERNAL change (back button, a filter link, a reset) — this is what
   *  tells the two apart. */
  const submitted = useRef(initial);

  // Only adopt an external change. The previous version ran `setV(initial)` on
  // every change of `initial`, including the echo of our OWN push — which
  // arrives one server round-trip after the keystroke that caused it. Anything
  // typed during that round-trip was overwritten by the older value: on a heavy
  // list (Families aggregates member counts, AUM and health across the book)
  // the navigation is slow enough that a normal typing speed loses characters
  // mid-word, which reads as the box "changing what you type by itself".
  useEffect(() => {
    if (initial === submitted.current) return;
    submitted.current = initial;
    setV(initial);
    dirty.current = false;
  }, [initial]);

  useEffect(() => {
    if (!dirty.current || v === submitted.current) return;
    const t = setTimeout(() => {
      submitted.current = v;
      onSubmit(v);
    }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v]);
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSubmit(v); }}>
      <input
        value={v}
        onChange={(e) => { dirty.current = true; setV(e.target.value); }}
        placeholder={placeholder}
        className="input-base pl-9 text-xs h-8"
      />
    </form>
  );
}

const TIME_STEPS: string[] = [];
for (let h = 0; h < 24; h++) for (const m of [0, 15, 30, 45]) TIME_STEPS.push(`${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`);
TIME_STEPS.push("23:59");

/** A date range plus a time on each end. A day with no time yet reads 12:00 am to 11:59 pm. */
function DateTimeRangeSection({
  label,
  from,
  to,
  onChange,
}: {
  label: string;
  from: string;
  to: string;
  onChange: (from: string, to: string) => void;
}) {
  const day = (v: string) => v.slice(0, 10);
  const fromTime = from.slice(11, 16) || "00:00";
  const toTime = to.slice(11, 16) || "23:59";
  const options = (cur: string) => (TIME_STEPS.includes(cur) ? TIME_STEPS : [...TIME_STEPS, cur].sort());
  return (
    <div className="space-y-2">
      {/* Inline calendar: a floating one would cover this panel. */}
      <DateRangeField
        from={day(from)}
        to={day(to)}
        fromLabel={`${label} from`}
        toLabel="To"
        onChange={(f, t) => onChange(f ? `${f}T${fromTime}` : "", t ? `${t}T${toTime}` : "")}
      />
      <div className="flex items-center gap-2 text-2xs text-muted-foreground">
        <label className="flex items-center gap-1">
          From
          <select
            aria-label={`${label} from time`}
            value={fromTime}
            disabled={!from}
            onChange={(e) => onChange(`${day(from)}T${e.target.value}`, to)}
            className="input-base h-8 w-28 py-1 text-xs tabular-nums"
          >
            {options(fromTime).map((t) => <option key={t} value={t}>{formatTimeLabel(t)}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-1">
          To
          <select
            aria-label={`${label} to time`}
            value={toTime}
            disabled={!to}
            onChange={(e) => onChange(from, `${day(to)}T${e.target.value}`)}
            className="input-base h-8 w-28 py-1 text-xs tabular-nums"
          >
            {options(toTime).map((t) => <option key={t} value={t}>{formatTimeLabel(t)}</option>)}
          </select>
        </label>
      </div>
    </div>
  );
}
