"use client";

/** Match an insurer's commission statement: choose the file, check what matches, then mark those payins received. */
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { FileCheck2, Loader2, Upload } from "lucide-react";
import { InlineEmpty } from "@/components/common/EmptyState";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/Dialog";
import { Field } from "@/components/ui/Field";
import { FileDrop } from "@/components/ui/FileDrop";
import { Select } from "@/components/ui/Select";
import { useToast } from "@/components/ui/Toast";
import { formatCount, formatDate } from "@/lib/format";
import { rupees } from "@/lib/insurance/commission/core";
import type { Matched, StatementColumns, Unmatched } from "@/lib/insurance/commission/statement";
import { API, messageOf, send } from "./api";

type Result = { headers: string[]; columns: StatementColumns; rows: number; applied: boolean; matched: Matched[]; unmatched: Unmatched[] };
const COLUMN_LABEL: Record<keyof StatementColumns, string> = { policy: "Policy number column", amount: "Amount column", date: "Date column", reference: "Reference column" };
const SHOWN = 200;

export function StatementDialog() {
  const router = useRouter();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const latest = useRef(0);
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [reference, setReference] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState<"check" | "apply" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async (f: File, columns: StatementColumns | null, apply: boolean) => {
    const mine = ++latest.current;
    setBusy(apply ? "apply" : "check");
    setError(null);
    const body = new FormData();
    body.set("file", f);
    if (columns) body.set("columns", JSON.stringify(columns));
    if (apply) { body.set("apply", "1"); body.set("reference", reference); }
    try {
      const r = await send<Result>(`${API}/statement`, "POST", body);
      if (mine !== latest.current) return;
      if (!apply) { setResult(r); return; }
      toast.success(`${formatCount(r.matched.length)} commission${r.matched.length === 1 ? "" : "s"} marked received.`);
      setOpen(false);
      router.refresh();
    } catch (e) {
      if (mine === latest.current) { setError(messageOf(e)); if (!apply) setResult(null); }
    } finally {
      if (mine === latest.current) setBusy(null);
    }
  };
  const choose = (f: File | null | undefined) => {
    if (!f) return;
    setFile(f);
    setResult(null);
    void run(f, null, false);
  };
  const onOpenChange = (next: boolean) => {
    if (next) { latest.current++; setFile(null); setReference(""); setResult(null); setError(null); setBusy(null); }
    setOpen(next);
  };
  const total = (k: "expected" | "received" | "difference") => result?.matched.reduce((a, m) => a + m[k], 0) ?? 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild><Button icon={<FileCheck2 className="size-4" aria-hidden />}>Match statement</Button></DialogTrigger>
      <DialogContent className="max-w-4xl">
        <DialogHeader>
          <DialogTitle>Match an insurer&apos;s statement</DialogTitle>
          <DialogDescription>Nothing is saved until you mark the matches as received.</DialogDescription>
        </DialogHeader>
        <div className="mt-4 space-y-4">
          <FileDrop target={input} label="Drop the statement here">
            <button type="button" onClick={() => input.current?.click()} className="flex w-full items-center justify-center gap-2 rounded-lg border border-dashed px-4 py-5 text-sm hover:bg-secondary">
              <Upload className="size-4 text-muted-foreground" aria-hidden /> {file ? file.name : "Choose the Excel or CSV statement"}
            </button>
            <input ref={input} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => { choose(e.target.files?.[0]); e.target.value = ""; }} />
          </FileDrop>
          {busy === "check" && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" aria-hidden /> Reading the statement…</p>}
          {result && file && (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {(Object.keys(COLUMN_LABEL) as Array<keyof StatementColumns>).map((k) => (
                  <Field key={k} label={COLUMN_LABEL[k]} required={k === "policy" || k === "amount"}>
                    {(id) => <Select
                      id={id} value={result.columns[k]} disabled={!!busy}
                      onChange={(v) => { const columns = { ...result.columns, [k]: v }; setResult({ ...result, columns }); void run(file, columns, false); }}
                      options={[{ value: "", label: "None" }, ...result.headers.map((h) => ({ value: h, label: h }))]}
                    />}
                  </Field>
                ))}
              </div>
              <section>
                <h3 className="section-title mb-2">Matched ({formatCount(result.matched.length)})</h3>
                {result.matched.length === 0 ? <InlineEmpty message="No line matches a pending payin." /> : (
                  <div className="max-h-72 overflow-auto rounded-lg border">
                    <table className="w-full text-sm">
                      <thead><tr>
                        <th className="px-3 py-2 text-left">Policy</th><th className="px-3 py-2 text-left">Date</th><th className="px-3 py-2 text-left">Reference</th>
                        <th className="px-3 py-2 text-right">Expected</th><th className="px-3 py-2 text-right">Received</th><th className="px-3 py-2 text-right">Difference</th>
                      </tr></thead>
                      <tbody>
                        {result.matched.slice(0, SHOWN).map((m) => (
                          <tr key={m.id}>
                            <td className="px-3 py-2"><div className="font-medium">{m.holder ?? "—"}</div><div className="text-xs text-muted-foreground">{m.line.policyNumber}</div></td>
                            <td className="whitespace-nowrap px-3 py-2">{m.line.date ? formatDate(m.line.date) : "Today"}</td>
                            <td className="px-3 py-2">{m.line.reference || "—"}</td>
                            <td className="px-3 py-2 text-right tabular-nums">{rupees(m.expected)}</td>
                            <td className="px-3 py-2 text-right tabular-nums">{rupees(m.received)}</td>
                            <td className={`px-3 py-2 text-right tabular-nums ${m.difference < 0 ? "text-destructive" : ""}`}>{m.difference ? rupees(m.difference) : "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot><tr className="font-medium">
                        <td className="px-3 py-2" colSpan={3}>{result.matched.length > SHOWN ? `Total of all ${formatCount(result.matched.length)}` : "Total"}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{rupees(total("expected"))}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{rupees(total("received"))}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{rupees(total("difference"))}</td>
                      </tr></tfoot>
                    </table>
                  </div>
                )}
              </section>
              {result.unmatched.length > 0 && (
                <section>
                  <h3 className="section-title mb-2">Not matched ({formatCount(result.unmatched.length)})</h3>
                  <div className="max-h-56 overflow-auto rounded-lg border">
                    <table className="w-full text-sm">
                      <thead><tr><th className="px-3 py-2 text-left">Row</th><th className="px-3 py-2 text-left">Policy</th><th className="px-3 py-2 text-right">Amount</th><th className="px-3 py-2 text-left">Why</th></tr></thead>
                      <tbody>
                        {result.unmatched.slice(0, SHOWN).map((u) => (
                          <tr key={u.line.row}>
                            <td className="px-3 py-2 tabular-nums">{u.line.row}</td><td className="px-3 py-2">{u.line.policyNumber || "—"}</td>
                            <td className="px-3 py-2 text-right tabular-nums">{u.line.amount ? rupees(u.line.amount) : "—"}</td><td className="px-3 py-2">{u.why}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}
              <Field label="Statement reference">
                {(id) => <input id={id} className="input-base" maxLength={120} value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Statement with today's date" />}
              </Field>
            </>
          )}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button variant="primary" disabled={!file || !result?.matched.length || !!busy} loading={busy === "apply"} onClick={() => file && result && run(file, result.columns, true)}>
              {result?.matched.length ? `Mark ${formatCount(result.matched.length)} received` : "Mark received"}
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}
