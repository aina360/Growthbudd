"use client";

/**
 * "Correct request" on a task — fix a wrongly picked scheme (IDCW for Growth),
 * amount, units or folio, even after the task is completed. Firm flag
 * `taskRequestEdit`; the task's creator or a manager. Rows are corrected in
 * place, never added or removed (lib/tasks/request-edit).
 */

import { useEffect, useState } from "react";
import { Pencil } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { SchemeAutocomplete } from "@/components/mf/SchemeAutocomplete";
import { TASK_REQUEST_EDIT_FLAG, type RequestRowEdit } from "@/lib/tasks/request-edit";

type Row = Record<string, unknown>;

function storedRows(meta: unknown): Row[] {
  const m = (meta && typeof meta === "object" ? meta : {}) as Row;
  const r = (m.request && typeof m.request === "object" ? m.request : {}) as Row;
  if (Array.isArray(r.lines) && r.lines.length) return r.lines as Row[];
  if (Array.isArray(r.rows) && r.rows.length) return r.rows as Row[];
  return [];
}

const str = (v: unknown) => (v == null ? "" : String(v));

export function TaskRequestEditor({
  taskId,
  meta,
  mayEdit,
  onSaved,
}: {
  taskId: string;
  meta: unknown;
  /** The task's creator or a manager. */
  mayEdit: boolean;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [flagOn, setFlagOn] = useState(false);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const rows = storedRows(meta);
  const [draft, setDraft] = useState<Row[]>(rows);

  useEffect(() => {
    if (!mayEdit || !rows.length) return;
    fetch("/api/me")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setFlagOn(j?.license?.featureFlags?.[TASK_REQUEST_EDIT_FLAG] === true))
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mayEdit]);

  if (!mayEdit || !flagOn || !rows.length) return null;

  const has = (k: string) => rows.some((r) => r[k] != null && r[k] !== "");
  const set = (i: number, patch: Row) => setDraft((d) => d.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  async function save() {
    setBusy(true);
    try {
      const edits: RequestRowEdit[] = draft.map((r) => {
        const num = (v: unknown) => (str(v).trim() === "" ? null : Number(str(v).replace(/,/g, "")));
        const e: RequestRowEdit = {
          schemeName: str(r.schemeName).trim(),
          schemeCode: str(r.schemeCode).trim() || undefined,
          folio: str(r.folio).trim(),
        };
        if (r.amcName !== undefined) e.amcName = str(r.amcName);
        if (r.assetCategory !== undefined) e.assetCategory = str(r.assetCategory);
        if (has("fromSchemeName")) {
          e.fromSchemeName = str(r.fromSchemeName).trim();
          e.fromSchemeCode = str(r.fromSchemeCode).trim() || undefined;
        }
        if (has("amount") || str(r.amount)) e.amount = num(r.amount);
        if (has("units") || str(r.units)) e.units = num(r.units);
        if (has("sipDay")) e.sipDay = str(r.sipDay).trim();
        return e;
      });
      if (edits.some((e) => (e.amount != null && !Number.isFinite(e.amount)) || (e.units != null && !Number.isFinite(e.units)))) {
        throw new Error("Amount and units must be numbers.");
      }
      const res = await fetch(`/api/tasks/${taskId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestEdit: { rows: edits } }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j?.error ?? "Couldn't save the request");
      toast.success("Request corrected");
      setOpen(false);
      onSaved();
    } catch (e) {
      toast.error((e as Error).message, "Not saved");
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <Button size="sm" variant="ghost" icon={<Pencil className="size-3.5" aria-hidden />} onClick={() => { setDraft(rows); setOpen(true); }}>
        Correct request
      </Button>
    );
  }

  return (
    <div className="space-y-3 rounded-lg border border-border p-3">
      <div className="text-sm font-semibold">Correct the request</div>
      {draft.map((r, i) => (
        <div key={i} className="grid gap-2 sm:grid-cols-2 border-b border-border pb-3 last:border-0 last:pb-0">
          {has("fromSchemeName") && (
            <div className="sm:col-span-2">
              <div className="text-2xs text-muted-foreground mb-0.5">From scheme</div>
              <SchemeAutocomplete
                size="sm"
                floating
                defaultValue={str(r.fromSchemeName)}
                allowFreeText
                onQueryChange={(q) => set(i, { fromSchemeName: q, fromSchemeCode: "" })}
                onSelect={(s) => set(i, { fromSchemeName: s.schemeName, fromSchemeCode: s.schemeCode })}
              />
            </div>
          )}
          <div className="sm:col-span-2">
            <div className="text-2xs text-muted-foreground mb-0.5">{has("fromSchemeName") ? "To scheme" : "Scheme"}</div>
            <SchemeAutocomplete
              size="sm"
              floating
              defaultValue={str(r.schemeName)}
              allowFreeText
              onQueryChange={(q) => set(i, { schemeName: q, schemeCode: "" })}
              onSelect={(s) => set(i, { schemeName: s.schemeName, schemeCode: s.schemeCode, amcName: s.amc ?? "", assetCategory: s.category ?? "" })}
            />
          </div>
          <input
            aria-label={`Row ${i + 1} amount`}
            placeholder="Amount (₹)"
            inputMode="decimal"
            value={str(r.amount)}
            onChange={(e) => set(i, { amount: e.target.value })}
            className="input-base text-sm"
          />
          {has("units") && (
            <input
              aria-label={`Row ${i + 1} units`}
              placeholder="Units"
              inputMode="decimal"
              value={str(r.units)}
              onChange={(e) => set(i, { units: e.target.value })}
              className="input-base text-sm"
            />
          )}
          <input
            aria-label={`Row ${i + 1} folio`}
            placeholder="Folio"
            value={str(r.folio)}
            onChange={(e) => set(i, { folio: e.target.value })}
            className="input-base text-sm"
          />
          {has("sipDay") && (
            <input
              aria-label={`Row ${i + 1} day`}
              placeholder="Day (1–28)"
              value={str(r.sipDay)}
              onChange={(e) => set(i, { sipDay: e.target.value })}
              className="input-base text-sm"
            />
          )}
        </div>
      ))}
      <div className="flex gap-2 justify-end">
        <Button size="sm" variant="ghost" onClick={() => setOpen(false)} disabled={busy}>Cancel</Button>
        <Button size="sm" variant="primary" onClick={save} loading={busy}>Save</Button>
      </div>
      <p className="text-2xs text-muted-foreground">A Business entry this task booked is not changed — correct it from Business Entries.</p>
    </div>
  );
}
