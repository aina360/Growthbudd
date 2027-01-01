/**
 * What the viewer picked on a custom report's page, as one narrowing of the saved
 * report: the quick filters, and the "Filter by" bar's date range, Branch / desk
 * and Clients pickers. The screen (…/run) and the file (…/export) both use it, so
 * what is downloaded is what is on screen. It can only narrow.
 */
import { and, type FilterAST } from "@/lib/filter/ast";
import { CATALOGS, branchField, clientPickFields, deskField } from "@/lib/filter/catalog";
import { resolvePeriod } from "@/lib/dashboards/system/period";
import { withDateRange } from "./range";

/** The bar's part of the page's address (components/reports/ReportFilterBar `reportFilterQuery`). */
export type BarPick = { dateField: string | null; from: string | null; to: string | null; branch: string | null; client: string | null };

export function barPick(params: URLSearchParams): BarPick {
  return {
    dateField: params.get("dateField"),
    from: params.get("from"),
    to: params.get("to"),
    branch: params.get("branch")?.trim().slice(0, 120) || null,
    client: params.get("client"),
  };
}

/** The bar's "Clients" picker: family heads / members / individuals, or clients with no A/B/C/D category. */
function clientPickAst(subject: string, pick: string | null): FilterAST | null {
  if (!pick) return null;
  const { family, category } = clientPickFields(subject);
  if (pick === "nocat") return category ? ({ type: "predicate", field: { kind: "attr", path: category.key }, op: "is_null", value: null } as FilterAST) : null;
  if (family && ["head", "member", "individual"].includes(pick)) return { type: "predicate", field: { kind: "attr", path: family.key }, op: "eq", value: pick } as FilterAST;
  return null;
}

export function viewNarrowing(subject: string, filter: FilterAST | null | undefined, bar: BarPick): FilterAST | null {
  const dated = withDateRange(subject, filter ?? null, { field: bar.dateField, from: bar.from, to: bar.to });
  // The Branch picker narrows to one branch — or, for "desk:<name>", one desk
  // inside a branch (Anand 1 …) — through the subject's branch / desk field.
  const isDesk = !!bar.branch?.startsWith("desk:");
  const field = bar.branch ? (isDesk ? deskField(subject) : branchField(subject)) : null;
  const pick = isDesk ? bar.branch!.slice(5) : bar.branch;
  const branchAst = field && pick ? ({ type: "predicate", field: { kind: "attr", path: field.key }, op: "eq", value: pick } as FilterAST) : null;
  const parts = [dated, branchAst, clientPickAst(subject, bar.client)].filter((x): x is FilterAST => !!x);
  return parts.length > 1 ? and(...parts) : (parts[0] ?? null);
}

/** The periods a report may be set to open on (the bar's own list, without All time and Custom). */
export const OPEN_PERIODS = ["today", "week", "month", "last_month", "quarter", "fy", "last_fy"] as const;

/**
 * The saved filter narrowed to the report's opening period, on the same date
 * field the bar starts on: what its scheduled email sends, so the email shows
 * what the page shows when it opens.
 */
export function openingFilter(subject: string, ast: FilterAST | null, openPeriod: string | null | undefined): FilterAST | null {
  const field = CATALOGS[subject]?.fields.find((f) => !f.retired && (f.type === "date" || f.type === "datetime"))?.key;
  if (!openPeriod || !field || !(OPEN_PERIODS as readonly string[]).includes(openPeriod)) return ast;
  const { from, to } = resolvePeriod(openPeriod);
  return withDateRange(subject, ast, { field, from, to });
}
