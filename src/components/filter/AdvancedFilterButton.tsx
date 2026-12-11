"use client";

/**
 * Zoho-style "Advanced filter": one button opens a popup where the user adds
 * any number of conditions (field + operator + value), combined with AND/OR
 * and optional nested groups, then hits Apply — one round trip, not digging
 * through the Filters dropdown's per-field sections one at a time.
 *
 * Built on the same FilterBuilder + field catalog the segment/report builders
 * use, so every subject with a catalog entry (src/lib/filter/catalog.ts) gets
 * this for free. State lives in the `af` URL param (lib/filter/url-ast.ts) —
 * same shareable-URL contract as every other filter on the page — and the
 * list page compiles it server-side via astExistsCondition (lib/filter/embed.ts).
 *
 * With the firm's filterSidePanel flag the same builder opens as a panel down
 * the right edge of the screen (FilterSidePanel below) instead of a popup over
 * the list, and the field list gets a search box.
 */

import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams, usePathname } from "next/navigation";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { ListFilter, Loader2, X } from "lucide-react";
import { useFirmFlag } from "@/components/common/FirmFlags";
import { FILTER_SIDE_PANEL_FLAG } from "@/lib/filter/side-panel";
import { FilterBuilder, type FieldOptions, type Group as BuilderGroup } from "./FilterBuilder";
import type { Group as AstGroup } from "@/lib/filter/ast";
import {
  ADVANCED_FILTER_PARAM,
  EMPTY_ADVANCED_FILTER,
  completeGroup,
  countPredicates,
  decodeAdvancedFilter,
  encodeAdvancedFilter,
} from "@/lib/filter/url-ast";

// FilterBuilder's Group/Predicate types are a UI-only subset of the catalog's
// AST Group (attr fields only, no rel/computed — the builder never produces
// those), so round-tripping through the URL's AST-typed encode/decode needs a
// cast at this boundary; the JSON shape is identical.
const asAst = (g: BuilderGroup) => g as unknown as AstGroup;
const asBuilder = (g: AstGroup) => g as unknown as BuilderGroup;

const PANEL_W = 600;
const SIDE_PANEL_W = 500;

/** A button low on the page would open the panel below the fold. */
const scrollPanelIntoView = (el: HTMLDivElement | null) => el?.scrollIntoView({ block: "nearest" });

export function AdvancedFilterButton({
  subject,
  label = "Advanced filter",
  fieldOptions,
}: {
  /** Catalog subject key — "investor", "lead", "task", "service_request", … */
  subject: string;
  label?: string;
  /** Dropdown values per field (lib/filter/options.ts loadAdvancedFilterOptions). */
  fieldOptions?: FieldOptions;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const applied = decodeAdvancedFilter(sp.get(ADVANCED_FILTER_PARAM)) ?? EMPTY_ADVANCED_FILTER;
  const activeCount = countPredicates(applied);

  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<BuilderGroup>(asBuilder(applied));
  const [busy, setBusy] = useState(false);
  const [pos, setPos] = useState({ width: PANEL_W, left: 0 });
  const panelRef = useRef<HTMLDivElement>(null);
  const sidePanel = useFirmFlag(FILTER_SIDE_PANEL_FLAG);

  // Re-seed the draft from the URL every time the popover is (re)opened, so a
  // filter changed elsewhere (Clear, back button) isn't clobbered by a stale draft.
  function toggle() {
    if (!open) {
      setDraft(asBuilder(decodeAdvancedFilter(sp.get(ADVANCED_FILTER_PARAM)) ?? EMPTY_ADVANCED_FILTER));
      // Right-aligned to the button, but always inside the content pane: the
      // sidebar covers anything that runs past the pane's left edge.
      const r = panelRef.current?.getBoundingClientRect();
      if (r) {
        const pane = panelRef.current?.closest(".dashboard-content")?.getBoundingClientRect();
        const min = Math.max(0, pane?.left ?? 0) + 8;
        const max = Math.min(window.innerWidth, pane?.right ?? window.innerWidth) - 8;
        const width = Math.min(PANEL_W, max - min);
        setPos({ width, left: Math.min(Math.max(r.right - width, min), max - width) - r.left });
      }
    }
    setOpen((o) => !o);
  }

  useEffect(() => {
    if (!open || sidePanel) return; // the side panel closes itself
    function onDown(e: MouseEvent) {
      const t = e.target as Element | null;
      // A field / operator / date menu renders in a portal ([data-floating-popup]),
      // outside the panel — picking from it is not an outside click.
      if (t?.closest?.("[data-floating-popup]")) return;
      if (panelRef.current && !panelRef.current.contains(t as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open, sidePanel]);

  function apply() {
    setBusy(true);
    const params = new URLSearchParams(sp.toString());
    // Only finished conditions: a row added but never given a value is dropped.
    const group = completeGroup(asAst(draft));
    if (group) params.set(ADVANCED_FILTER_PARAM, encodeAdvancedFilter(group));
    else params.delete(ADVANCED_FILTER_PARAM);
    params.delete("page");
    router.push(`${pathname}?${params.toString()}`);
    setOpen(false);
    setTimeout(() => setBusy(false), 600);
  }

  function clearAll() {
    setDraft(asBuilder(EMPTY_ADVANCED_FILTER));
    if (!sp.get(ADVANCED_FILTER_PARAM)) return;
    setBusy(true);
    const params = new URLSearchParams(sp.toString());
    params.delete(ADVANCED_FILTER_PARAM);
    params.delete("page");
    router.push(`${pathname}?${params.toString()}`);
    setOpen(false);
    setTimeout(() => setBusy(false), 600);
  }

  const footer = (
    <div className="flex items-center justify-between border-t border-border pt-2.5">
      <button
        type="button"
        onClick={clearAll}
        className="text-xs text-destructive hover:underline font-medium disabled:opacity-40 disabled:no-underline"
        disabled={countPredicates(asAst(draft)) === 0 && activeCount === 0}
      >
        Clear all
      </button>
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => setOpen(false)} className="btn-ghost h-8 px-3 text-xs">
          Cancel
        </button>
        <button type="button" onClick={apply} className="btn-primary h-8 px-3 text-xs">
          Apply filter{countPredicates(asAst(draft)) === 1 ? "" : "s"}
        </button>
      </div>
    </div>
  );

  return (
    <div className="relative" ref={panelRef}>
      <button
        type="button"
        onClick={toggle}
        title={label}
        aria-label={label}
        className={`relative inline-flex items-center gap-1.5 rounded-lg border h-8 px-2.5 text-xs font-medium transition ${
          activeCount > 0
            ? "bg-brand-cyan-light/40 border-brand-cyan/40 text-brand-cyan-deep"
            : "bg-card border-border hover:bg-brand-cyan-light/40"
        }`}
      >
        <ListFilter className="size-3.5" />
        <span className="hidden sm:inline">{label}</span>
        {activeCount > 0 && (
          <span className="bg-brand-cyan text-white rounded-full min-w-[15px] h-[15px] px-1 text-2xs font-bold tabular-nums flex items-center justify-center">
            {activeCount}
          </span>
        )}
        {busy && <Loader2 className="size-3 animate-spin" />}
      </button>

      {sidePanel && (
        <FilterSidePanel open={open} onOpenChange={setOpen} title={label} footer={footer}>
          <FilterBuilder subject={subject} value={draft} onChange={setDraft} fieldOptions={fieldOptions} />
        </FilterSidePanel>
      )}

      {open && !sidePanel && (
        <div
          ref={scrollPanelIntoView}
          className="absolute top-full mt-1 z-50 card-elevated bg-card p-3 space-y-3"
          style={pos}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold">Advanced filter</span>
            <span className="text-2xs text-muted-foreground">
              Combine any number of conditions — add a group to mix AND / OR.
            </span>
          </div>

          <div className="max-h-[55vh] overflow-y-auto scrollbar-thin pr-0.5">
            <FilterBuilder subject={subject} value={draft} onChange={setDraft} fieldOptions={fieldOptions} />
          </div>

          {footer}
        </div>
      )}
    </div>
  );
}

/**
 * The filter as a panel down the right edge: full height, so any number of
 * conditions fit, the buttons stay in view, and the names on the list's left
 * stay readable. Not modal, because the field and value menus render on <body>
 * and a modal dialog would take the focus away from their search boxes; the
 * backdrop still stops a stray click from opening a row.
 */
function FilterSidePanel({
  open,
  onOpenChange,
  title,
  footer,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  footer: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange} modal={false}>
      <DialogPrimitive.Portal>
        <div className="fixed inset-0 z-[90] bg-foreground/20 animate-fade-in" aria-hidden />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className="fixed inset-y-0 right-0 z-[91] flex h-dvh flex-col border-l border-border bg-card shadow-xl animate-fade-in"
          style={{ width: `min(100vw, ${SIDE_PANEL_W}px)` }}
          onInteractOutside={(e) => {
            if ((e.target as Element | null)?.closest?.("[data-floating-popup]")) e.preventDefault();
          }}
          onEscapeKeyDown={(e) => {
            // Escape first closes an open field / value menu, then the panel.
            if (document.querySelector("[data-floating-popup]")) e.preventDefault();
          }}
        >
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <DialogPrimitive.Title className="text-sm font-semibold">{title}</DialogPrimitive.Title>
            <DialogPrimitive.Close className="btn-icon" aria-label="Close filter">
              <X className="size-4" />
            </DialogPrimitive.Close>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto scrollbar-thin p-4">{children}</div>
          <div className="px-4 pb-4">{footer}</div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
