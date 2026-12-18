"use client";

/**
 * The one toolbar every MIS board report uses (Zoho-style, 2026-11-19): the
 * period (quick picks + the full list), the Branch picker where the board's
 * API takes a branch, the board's own extra pickers (product, advisor …),
 * its actions (Save, Pull …) and Export — Excel, CSV, Print.
 *
 * The period grain is the board's own: a month board ('YYYY-MM') gets "This
 * month" / "Last month"; an FY board ('YYYY-YY') "This FY" / "Last FY". Both
 * are worked out in India time (lib/reports/board/periods.ts), so the request
 * params the board sends are exactly the ones its API always took.
 */

import { useId, useMemo, type ReactNode } from "react";
import { Loader2, Printer } from "lucide-react";
import { SelectField } from "@/components/ui/SelectField";
import { Button } from "@/components/ui/Button";
import { ReportExportButtons } from "@/components/reports/ReportExportButtons";
import { quickPicks, recentFys, recentMonths, type BoardGrain, type Option, type QuickPick } from "@/lib/reports/board/periods";

export type ExportSpec = {
  rows: Record<string, unknown>[];
  columns: { key: string; label: string }[];
  filename: string;
};

export function MisBoardToolbar({
  grain,
  value,
  onChange,
  periodLabel,
  options,
  picks,
  branch,
  children,
  actions,
  exportSpec,
  busy = false,
}: {
  grain: BoardGrain;
  /** 'YYYY-MM' or 'YYYY-YY'. */
  value: string;
  onChange: (v: string) => void;
  /** "Month" / "Financial year" unless the board says otherwise ("As of month"). */
  periodLabel?: string;
  /** The full list; defaults to the last 24 months / five FYs. */
  options?: Option[];
  /** Quick picks; defaults to This / Last month or This / Last FY. */
  picks?: QuickPick[];
  /**
   * The Branch picker. `allLabel` adds an "All branches" choice (value "").
   * Hidden when there is only one branch to choose — a branch-locked head's
   * API lists only their own.
   */
  branch?: {
    value: string;
    onChange: (v: string) => void;
    options: { id: string; name: string }[];
    allLabel?: string;
  };
  /** Extra pickers, after the period. */
  children?: ReactNode;
  /** The board's own buttons (Save, Pull …), before Export. */
  actions?: ReactNode;
  /** What Export writes — the table on screen. Without it the bar offers Print only. */
  exportSpec?: ExportSpec | null;
  /** Shows "Updating…" while the board reloads. */
  busy?: boolean;
}) {
  const periodId = useId();
  const branchId = useId();
  const list = useMemo(() => options ?? (grain === "fy" ? recentFys() : recentMonths()), [options, grain]);
  const quick = useMemo(() => picks ?? quickPicks(grain), [picks, grain]);
  // A quick pick older than the list (or a typed value) still shows in the select.
  const all = list.some((o) => o.value === value) ? list : [{ value, label: value }, ...list];
  // One branch (a branch-locked head, or a one-branch firm) leaves nothing to pick.
  const showBranch = !!branch && branch.options.length > 1;

  return (
    <div className="card-surface flex flex-wrap items-end gap-3 p-3 print:hidden">
      <div className="space-y-1">
        <span className="block text-xs text-muted-foreground">{periodLabel ?? (grain === "fy" ? "Financial year" : "Month")}</span>
        <div className="flex flex-wrap items-center gap-2">
          <div className="dash-seg" role="group" aria-label="Quick period">
            {quick.map((q) => (
              <button key={q.key} type="button" aria-pressed={q.value === value} onClick={() => onChange(q.value)}>
                {q.label}
              </button>
            ))}
          </div>
          <label htmlFor={periodId} className="sr-only">
            {periodLabel ?? (grain === "fy" ? "Financial year" : "Month")}
          </label>
          <SelectField id={periodId} className="min-w-40" value={value} onChange={(e) => onChange(e.target.value)}>
            {all.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </SelectField>
        </div>
      </div>

      {showBranch && branch && (
        <div className="space-y-1">
          <label htmlFor={branchId} className="block text-xs text-muted-foreground">
            Branch
          </label>
          <SelectField id={branchId} className="min-w-44" value={branch.value} onChange={(e) => branch.onChange(e.target.value)}>
            {branch.allLabel && <option value="">{branch.allLabel}</option>}
            {branch.options.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </SelectField>
        </div>
      )}

      {children}

      <div className="ml-auto flex flex-wrap items-center gap-2">
        {busy && (
          <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground" aria-live="polite">
            <Loader2 className="size-3.5 animate-spin" /> Updating…
          </span>
        )}
        {actions}
        {exportSpec ? (
          <ReportExportButtons rows={exportSpec.rows} columns={exportSpec.columns} filename={exportSpec.filename} />
        ) : (
          <Button size="sm" icon={<Printer className="size-4" />} onClick={() => window.print()}>
            Print
          </Button>
        )}
      </div>
    </div>
  );
}

/** A labelled extra picker for the toolbar's children slot (Product, Advisor …). */
export function ToolbarSelect({
  label,
  value,
  onChange,
  options,
  className = "min-w-44",
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: Option[];
  className?: string;
}) {
  const id = useId();
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-xs text-muted-foreground">
        {label}
      </label>
      <SelectField id={id} className={className} value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </SelectField>
    </div>
  );
}
