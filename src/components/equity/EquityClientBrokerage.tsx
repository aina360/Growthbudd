"use client";

/** Equity desk → Client-wise: brokerage by client or by RM for a period, from the broker's reports. */
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";
import { TableSkeleton } from "@/components/common/Skeleton";
import { FamilyHeadPicker, type HeadCandidate } from "@/components/families/FamilyHeadPicker";
import { Button } from "@/components/ui/Button";
import { DateField } from "@/components/ui/DateField";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { Field } from "@/components/ui/Field";
import { notify } from "@/components/ui/Toast";
import { formatDate, formatMoneyFull as rupees } from "@/lib/format";
import { addMonths, fyBounds, monthBounds, thisFy } from "@/lib/reports/board/periods";
import type { ClientBrokerage } from "@/lib/equity/brokerage-import";
import { BrokerageImport } from "./BrokerageImport";

type Data = { rows: ClientBrokerage[]; typedTotal: number; reportTotal: number };
type PeriodKey = "month" | "last" | "fy" | "custom";
const PERIODS: [PeriodKey, string][] = [["month", "This month"], ["last", "Last month"], ["fy", "This FY"], ["custom", "Dates"]];
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const lastDay = (endExclusive: string) => new Date(Date.parse(endExclusive) - 86_400_000).toISOString().slice(0, 10);

function rangeOf(p: PeriodKey, custom: { from: string; to: string }) {
  if (p === "custom") return custom;
  const t = today(), b = p === "fy" ? fyBounds(thisFy(t)) : monthBounds(p === "last" ? addMonths(t.slice(0, 7), -1) : t.slice(0, 7));
  return { from: b.start, to: lastDay(b.end) };
}

/** Rows added up by RM, highest first. */
function byRm(rows: ClientBrokerage[]) {
  const m = new Map<string, { name: string; clients: number; brokerage: number; turnover: number }>();
  for (const r of rows) {
    const name = r.rmName ?? "No RM", x = m.get(name) ?? { name, clients: 0, brokerage: 0, turnover: 0 };
    x.clients++; x.brokerage += r.brokerage; x.turnover += r.turnover;
    m.set(name, x);
  }
  return [...m.values()].sort((a, b) => b.brokerage - a.brokerage);
}

export function EquityClientBrokerage() {
  const [period, setPeriod] = useState<PeriodKey>("fy");
  const [custom, setCustom] = useState({ from: today().slice(0, 8) + "01", to: today() });
  const [view, setView] = useState<"client" | "rm">("client");
  const [q, setQ] = useState("");
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [linking, setLinking] = useState<string | null>(null);
  const [client, setClient] = useState<HeadCandidate | null>(null);
  const [busy, setBusy] = useState(false);
  const { from, to } = rangeOf(period, custom);

  const load = useCallback(async (signal?: AbortSignal) => {
    setError(null);
    try {
      const res = await fetch(`/api/equity/client-brokerage?from=${from}&to=${to}`, { cache: "no-store", signal });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error ?? "Could not load brokerage.");
      setData(j);
    } catch (e) {
      if (signal?.aborted) return;
      setData(null);
      setError(e instanceof Error ? e.message : "Could not load brokerage.");
    }
  }, [from, to]);
  useEffect(() => {
    const c = new AbortController();
    setData(null);
    load(c.signal);
    return () => c.abort();
  }, [load]);

  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (data?.rows ?? []).filter((r) => !s || [r.name, r.rmName, ...r.codes].some((x) => x?.toLowerCase().includes(s)));
  }, [data, q]);
  const sum = (k: "brokerage" | "turnover") => rows.reduce((t, r) => t + r[k], 0);
  const hasOther = rows.some((r) => r.other !== 0);
  const loose = (data?.rows ?? []).filter((r) => !r.investorId);

  async function link() {
    if (!linking || !client || busy) return;
    setBusy(true);
    try {
      const res = await fetch("/api/equity/client-brokerage", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: linking, investorId: client.id }) });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "The code could not be linked.");
      notify.success(`${linking} is linked to ${client.name}.`);
      setLinking(null); setClient(null);
      await load();
    } catch (e) {
      notify.error(e instanceof Error ? e.message : "The code could not be linked.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card-surface p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="dash-seg" role="group" aria-label="Period">
            {PERIODS.map(([k, label]) => <button key={k} type="button" aria-pressed={period === k} onClick={() => setPeriod(k)}>{label}</button>)}
          </div>
          <div className="dash-seg" role="group" aria-label="Show by">
            {([["client", "Clients"], ["rm", "RMs"]] as const).map(([k, label]) => <button key={k} type="button" aria-pressed={view === k} onClick={() => setView(k)}>{label}</button>)}
          </div>
        </div>
        <BrokerageImport onDone={() => load()} />
      </div>
      {period === "custom" && (
        <div className="grid max-w-md grid-cols-2 gap-3">
          <Field label="From">{(id) => <DateField id={id} value={custom.from} max={custom.to} onChange={(e) => e.target.value && setCustom((c) => ({ ...c, from: e.target.value }))} className="input-base w-full" />}</Field>
          <Field label="To">{(id) => <DateField id={id} value={custom.to} min={custom.from} max={today()} onChange={(e) => e.target.value && setCustom((c) => ({ ...c, to: e.target.value }))} className="input-base w-full" />}</Field>
        </div>
      )}

      {error ? (
        <p role="alert" className="text-sm text-destructive">{error}</p>
      ) : !data ? (
        <TableSkeleton rows={6} />
      ) : data.rows.length === 0 ? (
        <div className="dash-empty p-6 text-center text-sm text-muted-foreground">No client-wise brokerage for these dates. Import IIFL&apos;s report to see it.</div>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
            <div className="flex flex-wrap gap-4">
              <span><span className="text-muted-foreground">Brokerage </span><strong className="tabular-nums">{rupees(sum("brokerage"))}</strong></span>
              <span><span className="text-muted-foreground">Turnover </span><strong className="tabular-nums">{rupees(sum("turnover"))}</strong></span>
              <span><span className="text-muted-foreground">Clients </span><strong className="tabular-nums">{rows.length}</strong></span>
            </div>
            <label className="relative">
              <span className="sr-only">Search client, code or RM</span>
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Client, code or RM" className="input-base w-56 pl-8" />
            </label>
          </div>
          {!q.trim() && Math.abs(data.typedTotal - data.reportTotal) >= 1 && (
            <p className="text-sm text-muted-foreground">Daily brokerage for the same trading days is {rupees(data.typedTotal)}.</p>
          )}
          {loose.length > 0 && (
            <p className="rounded-lg border border-warning/50 bg-warning/5 p-3 text-sm">
              {loose.length} client code{loose.length === 1 ? " is" : "s are"} not linked to a client ({rupees(loose.reduce((t, r) => t + r.brokerage, 0))}).
            </p>
          )}
          <div className="overflow-x-auto">
            {view === "rm" ? (
              <table className="w-full text-sm">
                <thead><tr><th className="px-3 py-2 text-left">RM</th><th className="px-3 py-2 text-right">Clients</th><th className="px-3 py-2 text-right">Brokerage</th><th className="px-3 py-2 text-right">Turnover</th></tr></thead>
                <tbody>
                  {byRm(rows).map((r) => (
                    <tr key={r.name}><td className="px-3 py-2">{r.name}</td><td className="px-3 py-2 text-right tabular-nums">{r.clients}</td><td className="px-3 py-2 text-right font-medium tabular-nums">{rupees(r.brokerage)}</td><td className="px-3 py-2 text-right tabular-nums">{rupees(r.turnover)}</td></tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr>
                    <th className="px-3 py-2 text-left">Client</th><th className="px-3 py-2 text-left">RM</th><th className="px-3 py-2 text-right">Brokerage</th><th className="px-3 py-2 text-right">Cash</th><th className="px-3 py-2 text-right">F&amp;O</th>
                    {hasOther && <th className="px-3 py-2 text-right">Other</th>}
                    <th className="px-3 py-2 text-right">Turnover</th><th className="px-3 py-2 text-right">Days</th><th className="px-3 py-2 text-left">Last traded</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.key}>
                      <td className="px-3 py-2">
                        {r.investorId ? <Link href={`/dashboard/investors/${r.investorId}`} className="font-medium hover:underline">{r.name}</Link> : r.name && <span className="font-medium">{r.name}</span>}
                        <span className={`text-muted-foreground ${r.name ? "block text-xs" : ""}`}>{r.codes.join(", ")}</span>
                        {!r.investorId && <Button variant="secondary" size="sm" className={r.name ? "mt-1" : "ml-2"} onClick={() => { setClient(null); setLinking(r.codes[0]); }}>Link client</Button>}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap text-muted-foreground">{r.rmName ?? "—"}</td>
                      <td className="px-3 py-2 text-right font-medium tabular-nums">{rupees(r.brokerage)}</td>
                      <td className={`px-3 py-2 text-right tabular-nums ${r.cash ? "" : "text-muted-foreground"}`}>{rupees(r.cash)}</td>
                      <td className={`px-3 py-2 text-right tabular-nums ${r.fno ? "" : "text-muted-foreground"}`}>{rupees(r.fno)}</td>
                      {hasOther && <td className={`px-3 py-2 text-right tabular-nums ${r.other ? "" : "text-muted-foreground"}`}>{rupees(r.other)}</td>}
                      <td className="px-3 py-2 text-right tabular-nums">{rupees(r.turnover)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{r.days}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{formatDate(r.lastTraded)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}

      <Dialog open={!!linking} onOpenChange={(o) => { if (!o && !busy) setLinking(null); }}>
        <DialogContent className="max-w-md" aria-describedby={undefined}>
          <DialogHeader><DialogTitle>Whose code is {linking}?</DialogTitle></DialogHeader>
          <div className="mt-4"><FamilyHeadPicker label="Client" value={client} onPick={setClient} /></div>
          <DialogFooter className="mt-5">
            <Button variant="secondary" disabled={busy} onClick={() => setLinking(null)}>Cancel</Button>
            <Button variant="primary" loading={busy} disabled={!client} onClick={link}>Link client</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
