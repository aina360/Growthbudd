"use client";

/**
 * The "Manage columns" pop-up: every column and field of the module in one
 * searchable list, ticked and unticked together and applied on Save. The
 * columns on screen sit on top, where dragging or the arrows set their order;
 * everything else follows under its group. Mounted only while open, so each
 * opening starts from what the table shows now.
 */

import { useMemo, useState, type ReactNode } from "react";
import { closestCenter, DndContext, KeyboardSensor, MouseSensor, TouchSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { ArrowDown, ArrowUp, GripVertical, RotateCcw, Search } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/Dialog";
import { EXTRA_PREFIX, MAX_EXTRA_COLUMNS, moveKey, moveKeyTo } from "@/lib/list-columns/prefs";

export type ColumnChoiceItem = {
  /** Column key; an added field's is `x:<field>`. */
  key: string;
  label: string;
  group: string;
  required?: boolean;
  /** Never moves (the name). */
  pinned?: boolean;
};

export type ColumnDraft = {
  /** The columns visible at opening, in the order they are now listed. */
  shown: string[];
  ticked: string[];
  moved: boolean;
  reset: boolean;
};

/** A column that can be dragged: the whole row by mouse or a long press, the grip by keyboard. */
function DragRow({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id });
  return (
    <li
      ref={setNodeRef}
      {...listeners}
      style={{ transform: transform ? `translate3d(0, ${Math.round(transform.y)}px, 0)` : undefined, transition }}
      className={`flex select-none items-center gap-1 rounded-md ${isDragging ? "relative z-10 bg-accent shadow-md" : "hover:bg-accent/60"}`}
    >
      <button
        type="button"
        ref={setActivatorNodeRef}
        {...attributes}
        aria-label={`Drag ${label} to reorder`}
        title="Drag to reorder"
        className="grid size-6 shrink-0 cursor-grab place-items-center rounded text-muted-foreground hover:bg-secondary active:cursor-grabbing"
      >
        <GripVertical className="size-3.5" />
      </button>
      {children}
    </li>
  );
}

export function ManageColumnsDialog({
  items,
  visible,
  defaults,
  pinFirst,
  onClose,
  onSave,
  onSaveFirm,
}: {
  /** Every column that can be picked, in its default order. */
  items: ColumnChoiceItem[];
  /** The columns on screen now, in the order drawn. */
  visible: string[];
  /** What Reset goes back to. */
  defaults: string[];
  pinFirst: string[];
  onClose: () => void;
  onSave: (draft: ColumnDraft) => void;
  /** Firm admins: make this choice the default for everyone in the firm. */
  onSaveFirm?: (ticked: string[]) => Promise<void>;
}) {
  const byKey = useMemo(() => new Map(items.map((i) => [i.key, i])), [items]);
  const [shown, setShown] = useState<string[]>(() => visible.filter((k) => byKey.has(k)));
  const [ticked, setTicked] = useState<string[]>(() => visible.filter((k) => byKey.has(k)));
  const [moved, setMoved] = useState(false);
  const [reset, setReset] = useState(false);
  const [query, setQuery] = useState("");
  const [firmSaved, setFirmSaved] = useState(false);
  const [dragging, setDragging] = useState(false);
  // A few pixels of movement (or a long press) starts a drag, so a click still ticks and a swipe still scrolls.
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const on = new Set(ticked);
  const fieldsFull = ticked.filter((k) => k.startsWith(EXTRA_PREFIX)).length >= MAX_EXTRA_COLUMNS;

  function toggle(key: string) {
    setTicked((t) => (t.includes(key) ? t.filter((k) => k !== key) : [...t, key]));
  }
  function move(key: string, dir: -1 | 1) {
    const next = moveKey(shown, key, dir, pinFirst);
    if (next === shown) return;
    setShown(next);
    setMoved(true);
  }
  function drop({ active, over }: DragEndEvent) {
    setDragging(false);
    if (!over) return;
    const next = moveKeyTo(shown, String(active.id), String(over.id), pinFirst);
    if (next === shown) return;
    setShown(next);
    setMoved(true);
  }
  function resetToDefaults() {
    const next = defaults.filter((k) => byKey.has(k));
    setShown(next);
    setTicked(next);
    setMoved(false);
    setReset(true);
  }

  const q = query.trim().toLowerCase();
  const match = (i: ColumnChoiceItem) => !q || i.label.toLowerCase().includes(q) || i.group.toLowerCase().includes(q);
  const top = shown.map((k) => byKey.get(k)!).filter(match);
  const groups = new Map<string, ColumnChoiceItem[]>();
  for (const i of items) {
    if (shown.includes(i.key) || !match(i)) continue;
    groups.set(i.group, [...(groups.get(i.group) ?? []), i]);
  }
  const movable = shown.filter((k) => !pinFirst.includes(k));

  // `ordering` rows are the columns on screen, shown in full: not while searching.
  const row = (i: ColumnChoiceItem, ordering: boolean) => {
    const checked = !!i.required || on.has(i.key);
    const blocked = !checked && fieldsFull && i.key.startsWith(EXTRA_PREFIX);
    const at = movable.indexOf(i.key);
    const drags = ordering && !i.pinned;
    const inner = (
      <>
        <label className={`flex min-w-0 flex-1 items-center gap-2.5 px-2 py-1.5 text-sm ${drags ? "cursor-grab" : i.required || blocked ? "cursor-not-allowed" : "cursor-pointer"}`}>
          <input type="checkbox" checked={checked} disabled={i.required || blocked} onChange={() => toggle(i.key)} className="size-4 rounded" />
          <span className={`truncate ${blocked ? "text-muted-foreground" : ""}`}>
            {i.label}
            {i.required && <span className="text-destructive" title="Always shown">*</span>}
          </span>
        </label>
        {drags && (
          <span className="flex shrink-0 items-center">
            <button type="button" onClick={() => move(i.key, -1)} disabled={at <= 0} aria-label={`Move ${i.label} up`} title="Move up" className="grid size-6 place-items-center rounded hover:bg-secondary disabled:opacity-30">
              <ArrowUp className="size-3.5" />
            </button>
            <button type="button" onClick={() => move(i.key, 1)} disabled={at < 0 || at >= movable.length - 1} aria-label={`Move ${i.label} down`} title="Move down" className="grid size-6 place-items-center rounded hover:bg-secondary disabled:opacity-30">
              <ArrowDown className="size-3.5" />
            </button>
          </span>
        )}
      </>
    );
    return drags ? (
      <DragRow key={i.key} id={i.key} label={i.label}>{inner}</DragRow>
    ) : (
      <li key={i.key} className="flex items-center gap-1 rounded-md hover:bg-accent/60">
        <span aria-hidden className="size-6 shrink-0" />
        {inner}
      </li>
    );
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      {/* Escape during a keyboard drag puts the column back; it does not close the pop-up. */}
      <DialogContent className="flex max-w-md flex-col overflow-hidden" onEscapeKeyDown={(e) => dragging && e.preventDefault()}>
        <div className="pr-8">
          <DialogTitle>Manage columns</DialogTitle>
          <DialogDescription className="text-xs">Tick the fields to show in the list. Drag them, or use the arrows, to set their order.</DialogDescription>
        </div>
        <div className="relative mt-3">
          <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search" aria-label="Search fields" className="input-base w-full pl-8" />
        </div>

        <div className="mt-2 min-h-0 flex-1 overflow-y-auto">
          {top.length > 0 && (
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragStart={() => setDragging(true)} onDragCancel={() => setDragging(false)} onDragEnd={drop}>
              <SortableContext items={movable} strategy={verticalListSortingStrategy}>
                <ul>{top.map((i) => row(i, !q))}</ul>
              </SortableContext>
            </DndContext>
          )}
          {[...groups.entries()].map(([group, list]) => (
            <div key={group} className="mt-1 border-t border-border pt-1">
              <div className="px-2 pt-1.5 pb-0.5 text-2xs font-semibold uppercase tracking-wider text-muted-foreground">{group}</div>
              <ul>{list.map((i) => row(i, false))}</ul>
            </div>
          ))}
          {top.length === 0 && groups.size === 0 && <p className="px-2 py-4 text-sm text-muted-foreground">No field matches.</p>}
        </div>

        {fieldsFull && <p className="mt-2 text-2xs text-muted-foreground">You can add up to {MAX_EXTRA_COLUMNS} extra fields. Untick one to add another.</p>}
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3">
          <button type="button" onClick={resetToDefaults} className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            <RotateCcw className="size-3" /> Reset
          </button>
          {onSaveFirm && (
            <button
              type="button"
              onClick={async () => { await onSaveFirm(ticked); setFirmSaved(true); }}
              className="text-xs text-brand-cyan-deep hover:underline"
              title="Make these columns the default for everyone in your firm"
            >
              {firmSaved ? "✓ Saved" : "Save as firm default"}
            </button>
          )}
          <div className="ml-auto flex gap-2">
            <Button variant="secondary" size="sm" onClick={onClose}>Cancel</Button>
            <Button variant="primary" size="sm" onClick={() => onSave({ shown, ticked, moved, reset })}>Save</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
