/**
 * Correcting a task's request after it was saved — even once completed
 * (Investment Options, 2026-12-07: "I assigned Mahindra Manulife Multi Cap –
 * IDCW instead of Growth and cannot undo it"). Firm flag `taskRequestEdit`.
 *
 * Only what each row already holds is corrected — the scheme, from-scheme,
 * amount, units, folio, day and frequency. Rows are never added or removed
 * here (that changes what the task IS), so an edit carries exactly one entry
 * per stored row. Pure; tested.
 */
import { z } from "zod";

export const TASK_REQUEST_EDIT_FLAG = "taskRequestEdit";

export const RequestRowEdit = z
  .object({
    schemeName: z.string().trim().max(250).optional(),
    schemeCode: z.string().trim().max(40).optional(),
    amcName: z.string().trim().max(160).optional(),
    assetCategory: z.string().trim().max(120).optional(),
    fromSchemeName: z.string().trim().max(250).optional(),
    fromSchemeCode: z.string().trim().max(40).optional(),
    amount: z.number().min(0).max(1e12).nullable().optional(),
    units: z.number().min(0).max(1e12).nullable().optional(),
    folio: z.string().trim().max(60).optional(),
    sipDay: z.string().trim().max(4).optional(),
    frequency: z.string().trim().max(20).optional(),
  })
  .strict();
export type RequestRowEdit = z.infer<typeof RequestRowEdit>;
export const RequestEdit = z.object({ rows: z.array(RequestRowEdit).min(1).max(60) });

type Obj = Record<string, unknown>;

/**
 * The task's meta with the request corrected, or an error. Edits apply to
 * `request.lines` (the request table) when present, else `request.rows`.
 * `boValue` follows the new amounts when any row carries one.
 */
export function applyRequestEdit(meta: unknown, edit: { rows: RequestRowEdit[] }): { meta: Obj } | { error: string } {
  const m: Obj = meta && typeof meta === "object" ? { ...(meta as Obj) } : {};
  const req: Obj = m.request && typeof m.request === "object" ? { ...(m.request as Obj) } : {};
  const key = Array.isArray(req.lines) && (req.lines as unknown[]).length ? "lines" : Array.isArray(req.rows) && (req.rows as unknown[]).length ? "rows" : null;
  if (!key) return { error: "This task has no scheme rows to correct." };
  const stored = req[key] as Obj[];
  if (edit.rows.length !== stored.length) return { error: "The request changed meanwhile — reopen the task and try again." };

  const next = stored.map((row, i) => {
    const out: Obj = { ...row };
    for (const [k, v] of Object.entries(edit.rows[i])) {
      if (v === undefined) continue;
      if (v === null || v === "") delete out[k];
      else out[k] = v;
    }
    // A free-typed scheme name drops the code of the scheme it replaced.
    if (edit.rows[i].schemeName !== undefined && edit.rows[i].schemeCode === undefined && edit.rows[i].schemeName !== row.schemeName) delete out.schemeCode;
    if (edit.rows[i].fromSchemeName !== undefined && edit.rows[i].fromSchemeCode === undefined && edit.rows[i].fromSchemeName !== row.fromSchemeName) delete out.fromSchemeCode;
    return out;
  });
  if (next.some((r) => key === "rows" && !String(r.schemeName ?? "").trim())) return { error: "Every row needs a scheme." };

  req[key] = next;
  m.request = req;
  const amounts = next.map((r) => Number(r.amount)).filter((n) => Number.isFinite(n) && n > 0);
  if (amounts.length) m.boValue = amounts.reduce((a, b) => a + b, 0);
  return { meta: m };
}
