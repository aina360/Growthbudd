"use client";

/**
 * BulkTable — a generic selectable table with a bulk-action toolbar.
 *
 * A client island used by list views that need row selection + bulk operations
 * (delete / set status / reassign). The owning module supplies the column
 * renderers, the POST endpoint, and which bulk actions to expose; this component
 * owns selection state, the toolbar, the confirm dialog and the fetch.
 *
 * The bulk endpoint contract matches the other /bulk routes:
 *   POST <endpoint>  body { ids: string[], action: string, value?: string|null }
 */

import { useCanDelete } from "@/components/common/CanDelete";
import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Trash2, X } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/Toast";
import { plural } from "@/lib/plural";
import { Select } from "@/components/ui/Select";

export type BulkColumn<T> = {
  key: string;
  header: ReactNode;
  render: (row: T) => ReactNode;
  thClass?: string;
  tdClass?: string;
  /** Emitted as `data-col` on the <th>/<td> so a <ColumnManager> can show/hide it. */
  colKey?: string;
  /** With `expandRow`: one cell for all the row's lines (rowSpan), not one per line. */
  span?: boolean;
};

export type BulkAction =
  | {
      kind: "delete";
      label?: string;
      /**
       * Offer a second, gentler way out in the Delete dialog: runs `action` on the
       * endpoint (e.g. "cancel") instead of removing the records. Business entries
       * use it for "Mark cancelled" — the record stays, it just stops counting.
       */
      alternative?: { action: string; label: string; message: string; done: string };
    }
  | { kind: "status"; label: string; options: [value: string, label: string][] }
  | { kind: "assign"; label: string; options: { value: string; label: string }[] };

export function BulkTable<T extends { id: string }>({
  rows,
  columns,
  endpoint,
  actions,
  itemLabel = "item",
  tableKey,
  scrollBody = false,
  onRowClick,
  rowHref,
  expandRow,
}: {
  rows: T[];
  columns: BulkColumn<T>[];
  endpoint: string;
  actions: BulkAction[];
  itemLabel?: string;
  /** Emitted as `data-table` on the <table> so a <ColumnManager> can target it. */
  tableKey?: string;
  /** Fixed-height scroll body (hidden scrollbar + sticky header) for long tables. */
  scrollBody?: boolean;
  /** Make rows clickable — runs this callback (e.g. open a preview modal). */
  onRowClick?: (row: T) => void;
  /** Make rows clickable — navigates to this href (e.g. a detail page). */
  rowHref?: (row: T) => string;
  /** Show a record as several table rows (its lines). It is still one record to select and act on. */
  expandRow?: (row: T) => T[];
}) {
  const router = useRouter();
  const toast = useToast();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [picker, setPicker] = useState<null | "status" | "assign">(null);
  const [pickVal, setPickVal] = useState("");

  const statusAction = actions.find((a) => a.kind === "status") as Extract<BulkAction, { kind: "status" }> | undefined;
  const assignAction = actions.find((a) => a.kind === "assign") as Extract<BulkAction, { kind: "assign" }> | undefined;
  const deleteAction = actions.find((a) => a.kind === "delete") as Extract<BulkAction, { kind: "delete" }> | undefined;
  // Without the "Delete records" permission: no Delete, but its gentler alternative (e.g. "Mark cancelled")
  // and an action under another name (e.g. "Archive") stay.
  const canDelete = useCanDelete();
  const offerDelete = !!deleteAction && (canDelete || (deleteAction.label ?? "Delete") !== "Delete");
  const altOnly = offerDelete ? undefined : deleteAction?.alternative;
  // No tick boxes when ticking a row would offer nothing.
  const selectable = !deleteAction || offerDelete || !!altOnly || !!statusAction || !!assignAction;

  const allSel = rows.length > 0 && selected.size === rows.length;
  const toggleAll = () => setSelected(allSel ? new Set() : new Set(rows.map((r) => r.id)));
  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });

  async function apply(action: string, value?: string | null, done?: string) {
    setBusy(true);
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ids: [...selected], action, value: value ?? null }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(j.error ?? `Request failed (HTTP ${res.status})`, "Bulk action failed");
        return;
      }
      toast.success(`${done ?? "Updated"} ${selected.size} ${plural(itemLabel, selected.size)}`);
      setSelected(new Set());
      setPicker(null);
      setPickVal("");
      setConfirmDelete(false);
      router.refresh();
    } catch (e: any) {
      toast.error(e?.message ?? "Network error", "Bulk action failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      {selected.size > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-b border-border bg-secondary/40 px-4 py-2 text-sm">
          <span className="font-semibold">{selected.size} selected</span>
          {statusAction && (
            <button
              type="button"
              onClick={() => { setPicker((p) => (p === "status" ? null : "status")); setPickVal(""); }}
              className="btn-ghost text-xs"
            >
              {statusAction.label}
            </button>
          )}
          {assignAction && (
            <button
              type="button"
              onClick={() => { setPicker((p) => (p === "assign" ? null : "assign")); setPickVal(""); }}
              className="btn-ghost text-xs"
            >
              {assignAction.label}
            </button>
          )}
          {offerDelete && (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="btn-ghost text-xs text-destructive inline-flex items-center gap-1"
            >
              <Trash2 className="size-3.5" /> {deleteAction?.label ?? "Delete"}
            </button>
          )}
          {altOnly && (
            <button type="button" onClick={() => setConfirmDelete(true)} className="btn-ghost text-xs">
              {altOnly.label}
            </button>
          )}
          <button type="button" onClick={() => setSelected(new Set())} className="ml-auto text-muted-foreground hover:text-foreground" aria-label="Clear selection">
            <X className="size-4" />
          </button>
        </div>
      )}

      {picker && selected.size > 0 && (
        <div className="flex items-center gap-2 border-b border-border bg-secondary/20 px-4 py-2">
          <Select
            size="sm"
            className="w-56"
            ariaLabel={picker === "assign" ? assignAction!.label : statusAction!.label}
            value={pickVal}
            onChange={setPickVal}
            placeholder="— choose —"
            options={picker === "assign" ? assignAction!.options : statusAction!.options.map(([value, label]) => ({ value, label }))}
          />
          <button
            type="button"
            disabled={!pickVal || busy}
            onClick={() => apply(picker, pickVal)}
            className="btn-primary text-xs inline-flex items-center gap-1 disabled:opacity-50"
          >
            {busy && <Loader2 className="size-3 animate-spin" />} Apply to {selected.size}
          </button>
        </div>
      )}

      <div className="table-scroll">
        <table className="w-full text-sm" data-table={tableKey}>
          <thead className="text-xs text-muted-foreground border-b sticky top-0 z-10 bg-card">
            <tr>
              {selectable && (
                <th className="w-8 px-4 py-2">
                  <input type="checkbox" checked={allSel} onChange={toggleAll} className="size-4 rounded" aria-label="Select all" />
                </th>
              )}
              {columns.map((c) => (
                <th key={c.key} data-col={c.colKey} className={c.thClass ?? "text-left py-2 font-medium"}>{c.header}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.flatMap((row) => {
              const sel = selected.has(row.id);
              const clickable = !!(onRowClick || rowHref);
              // Ignore clicks that land on an interactive element (checkbox, the
              // row's own links/buttons/menus) so row-navigation never hijacks them.
              const handleRowClick = (e: React.MouseEvent) => {
                if (!clickable) return;
                if ((e.target as HTMLElement).closest("a, button, input, select, [role='menu'], [data-no-row-nav]")) return;
                if (onRowClick) onRowClick(row);
                else if (rowHref) router.push(rowHref(row));
              };
              const parts = expandRow?.(row) ?? [row];
              return parts.map((part, i) => (
                <tr
                  key={i ? `${row.id}-${i}` : row.id}
                  onClick={handleRowClick}
                  className={`border-b last:border-0 transition-colors ${sel ? "bg-brand-cyan-light/30" : "hover:bg-brand-cyan-light/20"} ${clickable ? "cursor-pointer" : ""}`}
                >
                  {selectable && i === 0 && (
                    <td className={`px-4 py-2.5 ${parts.length > 1 ? "align-top" : ""}`} rowSpan={parts.length}>
                      <input type="checkbox" checked={sel} onChange={() => toggle(row.id)} className="size-3.5 rounded" aria-label="Select row" />
                    </td>
                  )}
                  {columns.map((c) => (c.span && i > 0 ? null : (
                    <td
                      key={c.key}
                      data-col={c.colKey}
                      rowSpan={c.span ? parts.length : undefined}
                      className={`${c.tdClass ?? "py-2.5"} ${parts.length > 1 ? "align-top" : ""}`}
                    >
                      {c.render(part)}
                    </td>
                  )))}
                </tr>
              ));
            })}
          </tbody>
        </table>
      </div>

      <ConfirmDialog
        open={confirmDelete}
        title={altOnly
          ? `${altOnly.label}: ${selected.size} ${plural(itemLabel, selected.size)}?`
          : `Delete ${selected.size} ${plural(itemLabel, selected.size)}?`}
        message={
          altOnly
            ? altOnly.message
            : deleteAction?.alternative
            ? `${deleteAction.alternative.message} Delete removes the selected records for good and cannot be undone.`
            : "This removes the selected records. This cannot be undone."
        }
        confirmLabel={altOnly ? altOnly.label : "Delete"}
        tone="danger"
        busy={busy}
        secondary={
          !altOnly && deleteAction?.alternative
            ? { label: deleteAction.alternative.label, onClick: () => apply(deleteAction.alternative!.action, null, deleteAction.alternative!.done) }
            : undefined
        }
        onConfirm={() => (altOnly ? apply(altOnly.action, null, altOnly.done) : apply("delete", null, "Deleted"))}
        onCancel={() => setConfirmDelete(false)}
      />
    </div>
  );
}
