"use client";

/** "Import report" on the Equity desk: IIFL's brokerage report, checked day by day before anything is saved. */
import { useEffect, useRef, useState } from "react";
import { FileSpreadsheet, Trash2, Upload } from "lucide-react";
import { useCanDelete } from "@/components/common/CanDelete";
import { Button } from "@/components/ui/Button";
import { confirmDialog } from "@/components/ui/ConfirmProvider";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { FileDrop } from "@/components/ui/FileDrop";
import { notify } from "@/components/ui/Toast";
import { formatDate, formatMoneyFull as rupees } from "@/lib/format";
import { monthLabel } from "@/lib/reports/board/periods";
import type { ImportRow, Preview, TypedDays } from "@/lib/equity/brokerage-import";

const differs = (a: number, b: number) => Math.abs(a - b) >= 1;

export function BrokerageImport({ onDone }: { onDone: () => void }) {
  const canDelete = useCanDelete();
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [typed, setTyped] = useState<TypedDays>("keep");
  const [past, setPast] = useState<ImportRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadPast = () => fetch("/api/equity/brokerage-import", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((j) => setPast(j?.imports ?? [])).catch(() => {});
  useEffect(() => { if (open) loadPast(); }, [open]);

  function reset() {
    setFile(null); setPreview(null); setTyped("keep"); setError(null);
    if (input.current) input.current.value = "";
  }

  async function send(f: File, save: boolean) {
    const form = new FormData();
    form.set("file", f);
    form.set("typed", typed);
    if (save) form.set("save", "1");
    const res = await fetch("/api/equity/brokerage-import", { method: "POST", body: form });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error ?? "The report could not be read.");
    return j;
  }

  async function pick(f: File | undefined) {
    if (!f) return;
    reset();
    setFile(f); setBusy(true);
    try {
      setPreview((await send(f, false)).preview);
    } catch (e) {
      setFile(null);
      setError(e instanceof Error ? e.message : "The report could not be read.");
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!file || busy) return;
    setBusy(true); setError(null);
    try {
      const { done } = await send(file, true);
      notify.success(`${done.clients} clients' brokerage saved, ${rupees(done.brokerage)}.${done.kept ? ` ${done.kept} trading day${done.kept === 1 ? "" : "s"} kept as typed.` : ""}`);
      setOpen(false); reset(); onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The report could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(r: ImportRow) {
    const ok = await confirmDialog({
      title: "Remove this report?", confirmLabel: "Remove", tone: "danger",
      message: `Client-wise brokerage from ${r.fileName} and the trading days it added are deleted. Days typed by hand stay.`,
    });
    if (!ok) return;
    const res = await fetch(`/api/equity/brokerage-import/${r.id}`, { method: "DELETE" });
    if (!res.ok) { notify.error((await res.json().catch(() => ({}))).error ?? "The report could not be removed."); return; }
    notify.success("Report removed.");
    loadPast(); onDone();
  }

  const clash = preview?.days.filter((d) => d.typed != null && differs(d.typed, d.brokerage)) ?? [];

  return (
    <>
      <Button variant="secondary" icon={<Upload className="size-4" />} onClick={() => setOpen(true)}>Import report</Button>
      <Dialog open={open} onOpenChange={(o) => { if (busy) return; setOpen(o); if (!o) reset(); }}>
        <DialogContent className="max-w-2xl" aria-describedby={undefined}>
          <DialogHeader><DialogTitle>Import IIFL brokerage</DialogTitle></DialogHeader>
          <div className="mt-4 space-y-4 text-sm">
            <FileDrop>
              <label className="flex cursor-pointer items-center gap-3 rounded-lg border border-dashed border-border p-4 hover:bg-secondary/40">
                <FileSpreadsheet className="size-5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 truncate">{busy && !preview ? "Reading the report…" : file?.name ?? "Choose the Performance Report - Detailed file"}</span>
                <input ref={input} type="file" accept=".xlsx,.xls,.csv" className="sr-only" disabled={busy} onChange={(e) => pick(e.target.files?.[0])} />
              </label>
            </FileDrop>
            {error && <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-destructive">{error}</p>}

            {preview && (
              <>
                <p>
                  <strong>{rupees(preview.brokerage)}</strong> from {preview.clients} clients, {formatDate(preview.from)}{preview.to !== preview.from && ` to ${formatDate(preview.to)}`}
                </p>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead><tr><th className="px-2 py-1.5 text-left">Date</th><th className="px-2 py-1.5 text-right">Report</th><th className="px-2 py-1.5 text-right">On the desk</th><th className="px-2 py-1.5 text-right">Clients</th></tr></thead>
                    <tbody>
                      {preview.days.map((d) => (
                        <tr key={d.date}>
                          <td className="px-2 py-1.5 whitespace-nowrap">{formatDate(d.date)}</td>
                          <td className="px-2 py-1.5 text-right tabular-nums">{rupees(d.brokerage)}</td>
                          <td className={`px-2 py-1.5 text-right tabular-nums ${d.typed != null && differs(d.typed, d.brokerage) ? "font-semibold text-warning" : ""}`}>
                            {d.typed != null ? rupees(d.typed) : d.reported != null ? `${rupees(d.reported)} (earlier report)` : "—"}
                          </td>
                          <td className="px-2 py-1.5 text-right tabular-nums">{d.clients}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {clash.length > 0 && (
                  <fieldset className="space-y-2 rounded-lg border border-warning/50 bg-warning/5 p-3">
                    <legend className="sr-only">Trading days typed by hand</legend>
                    <p>{clash.length} trading day{clash.length === 1 ? " was" : "s were"} typed with a different amount.</p>
                    {([["keep", "Keep the typed amounts"], ["replace", "Use the report's amounts"]] as const).map(([k, label]) => (
                      <label key={k} className="flex items-center gap-2">
                        <input type="radio" name="typed" checked={typed === k} onChange={() => setTyped(k)} /> {label}
                      </label>
                    ))}
                    {typed === "replace" && clash.some((d) => d.typedTwice) && <p className="text-muted-foreground">A day entered twice stays as typed.</p>}
                  </fieldset>
                )}
                {preview.typedMonths.map((m) => (
                  <p key={m.period} className="rounded-lg border border-warning/50 bg-warning/5 p-3">
                    {monthLabel(m.period)} has only a month total, {rupees(m.amount)}. After this import it becomes the total of its trading days.
                  </p>
                ))}
                {preview.unlinked.length > 0 && (
                  <p className="text-muted-foreground">
                    {preview.unlinked.length} client code{preview.unlinked.length === 1 ? " is" : "s are"} not linked to a client yet ({rupees(preview.unlinked.reduce((s, u) => s + u.brokerage, 0))}). Link them in Client-wise after the import.
                  </p>
                )}
              </>
            )}

            {!preview && past.length > 0 && (
              <div>
                <div className="mb-1 font-semibold">Imported reports</div>
                <ul className="divide-y divide-border">
                  {past.map((r) => (
                    <li key={r.id} className="flex items-center gap-3 py-2">
                      <span className="min-w-0 flex-1">
                        <span className="block">{formatDate(r.from)}{r.to !== r.from && ` to ${formatDate(r.to)}`} · {rupees(r.brokerage)}</span>
                        <span className="block truncate text-xs text-muted-foreground">{r.fileName} · {r.byName ?? "—"}, {formatDate(r.at)}</span>
                      </span>
                      {canDelete && (
                        <button type="button" className="btn-icon hover:text-destructive" aria-label={`Remove ${r.fileName}`} onClick={() => remove(r)}><Trash2 className="size-4" /></button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          {preview && (
            <DialogFooter className="mt-5">
              <Button variant="secondary" disabled={busy} onClick={reset}>Choose another file</Button>
              <Button variant="primary" loading={busy} onClick={save}>Import</Button>
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
