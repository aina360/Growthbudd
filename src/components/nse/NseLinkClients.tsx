"use client";

/**
 * Link existing NSE client codes (lib/nse/ucc-scan.ts). The scan reads NSE's
 * client list a few weeks at a time while this page is open — leaving pauses
 * it, and it resumes where it stopped. Codes are matched to clients by PAN;
 * "Link all" takes only the codes with exactly one matching client.
 */

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link2, Pause, Play, RefreshCw } from "lucide-react";
import { Card, CardHeader, CardBody } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { DataTable, type Column } from "@/components/ui/DataTable";
import { DateField } from "@/components/ui/DateField";
import { InlineEmpty } from "@/components/common/EmptyState";
import { useToast } from "@/components/ui/Toast";
import { confirmDialog } from "@/components/ui/ConfirmProvider";
import { formatRelative } from "@/lib/utils";
import { formatDate } from "@/lib/format";

type Kind = "exact" | "ambiguous" | "other_code" | "none" | "linked";
type Group = Kind | "dismissed";
type PanClient = { id: string; name: string; code: string | null };
type Match =
  | { kind: "linked" | "exact"; investorId: string; name: string }
  | { kind: "other_code"; investorId: string; name: string; otherCode: string }
  | { kind: "ambiguous"; clients: PanClient[] }
  | { kind: "none" };
type Row = {
  id: string;
  clientCode: string;
  pan: string | null;
  name: string | null;
  taxStatus: string | null;
  holding: string | null;
  status: "pending" | "linked" | "dismissed";
  match: Match;
  matchLabel: string;
};
type Progress = { from: string | null; next: string | null; doneAt: string | null; running: boolean; percent: number };
type Data = { progress: Progress; counts: Record<Group, number>; total: number; rows: Row[]; truncated: boolean };

const GROUPS: Array<[Group, string]> = [
  ["exact", "Ready to link"],
  ["ambiguous", "Pick the client"],
  ["other_code", "Client has another code"],
  ["none", "No client with this PAN"],
  ["linked", "Linked"],
  ["dismissed", "Dismissed"],
];

const yearsAgo = (n: number) => `${Math.max(2010, new Date().getFullYear() - n)}-01-01`;
/** NSE serves its list a week at a time: about a minute for each year read. */
const minutesFrom = (iso: string) => Math.max(1, Math.round((Date.now() - Date.parse(iso)) / (365 * 86_400_000)));

export function NseLinkClients() {
  const toast = useToast();
  const [data, setData] = useState<Data | null>(null);
  const [show, setShow] = useState<Group>("exact");
  const [from, setFrom] = useState(yearsAgo(8));
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [picked, setPicked] = useState<Record<string, string>>({});
  const stop = useRef(false);

  const load = useCallback(async (g: Group) => {
    const res = await fetch(`/api/nse/ucc-candidates?show=${g}`, { cache: "no-store" }).catch(() => null);
    const j = await res?.json().catch(() => null);
    if (res?.ok && j) {
      setData(j as Data);
      setFailed(null);
    } else setFailed(j?.error ?? "Could not load the list");
  }, []);

  useEffect(() => {
    void load(show);
  }, [load, show]);

  useEffect(() => () => {
    stop.current = true;
  }, []);

  async function post(body: unknown) {
    const res = await fetch("/api/nse/ucc-candidates", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await res.json().catch(() => ({}));
    return { ok: res.ok, j };
  }

  async function runScan() {
    stop.current = false;
    setScanning(true);
    try {
      for (;;) {
        if (stop.current) break;
        const { ok, j } = await post({ action: "step" });
        if (!ok) {
          toast.error(j.error ?? "NSE's client list could not be read");
          break;
        }
        setData((d) => (d ? { ...d, progress: j.progress } : d));
        if (!j.progress?.running) {
          toast.success("Finished reading NSE's client list");
          break;
        }
      }
    } finally {
      setScanning(false);
      await load(show);
    }
  }

  async function start() {
    const { ok, j } = await post({ action: "start", from });
    if (!ok) return toast.error(j.error ?? "Could not start");
    await runScan();
  }

  async function rescan() {
    const { ok, j } = await post({ action: "rescan" });
    if (!ok) return toast.error(j.error ?? "Could not start");
    await runScan();
  }

  async function act(id: string, body: Record<string, unknown>, done: string) {
    setBusy(id);
    try {
      const { ok, j } = await post(body);
      if (!ok) toast.error(j.error ?? "Could not save");
      else toast.success(done);
      await load(show);
    } finally {
      setBusy(null);
    }
  }

  async function linkAll() {
    const n = data?.counts.exact ?? 0;
    const yes = await confirmDialog({
      title: `Link ${n} client code${n === 1 ? "" : "s"}?`,
      message: "Each code goes to the one client holding its PAN. A client with two codes on NSE is left for you to pick.",
      confirmLabel: "Link all",
    });
    if (!yes) return;
    setBusy("all");
    try {
      const { ok, j } = await post({ action: "link_all" });
      if (!ok) toast.error(j.error ?? "Could not link");
      else toast.success(`${j.linked} linked${j.skipped ? `, ${j.skipped} left for you to pick` : ""}`);
      await load(show);
    } finally {
      setBusy(null);
    }
  }

  async function switchCode(r: Row, investorId: string, current: string) {
    const yes = await confirmDialog({
      title: `Use ${r.clientCode} instead of ${current}?`,
      message: "The client's NSE orders will go under this code from now on.",
      confirmLabel: "Use this code",
    });
    if (yes) await act(r.id, { action: "link", candidateId: r.id, investorId }, "Linked");
  }

  if (failed)
    return (
      <Card>
        <CardBody>
          <div className="flex flex-wrap items-center justify-between gap-3 text-sm" role="alert">
            <span>{failed}</span>
            <Button size="sm" onClick={() => void load(show)}>
              Try again
            </Button>
          </div>
        </CardBody>
      </Card>
    );
  if (!data) return <div className="h-32 animate-pulse rounded-xl bg-secondary/60" aria-label="Loading" />;
  const p = data.progress;
  const clientLink = (id: string, name: string) => (
    <Link href={`/dashboard/investors/${id}#nse`} className="link">
      {name}
    </Link>
  );

  const columns: Column<Row>[] = [
    { key: "name", header: "Name on NSE", cell: (r) => r.name ?? "—" },
    { key: "code", header: "Client code", cell: (r) => <span className="font-mono">{r.clientCode}</span> },
    { key: "pan", header: "PAN", cell: (r) => (r.pan ? <span className="font-mono">{r.pan}</span> : "—"), hideOnMobile: true },
    { key: "holding", header: "Holding", cell: (r) => [r.holding, r.taxStatus].filter(Boolean).join(" · "), hideWhenEmpty: true, hideOnMobile: true },
    {
      key: "client",
      header: "Client in the CRM",
      cell: (r) => {
        const m = r.match;
        if (m.kind === "exact" || m.kind === "linked") return clientLink(m.investorId, m.name);
        if (m.kind === "other_code") return <span>{clientLink(m.investorId, m.name)} <span className="text-xs text-muted-foreground">uses {m.otherCode}</span></span>;
        if (m.kind === "ambiguous") {
          return (
            <select
              className="input-base w-full"
              aria-label={`Client for ${r.clientCode}`}
              value={picked[r.id] ?? ""}
              onChange={(e) => setPicked((x) => ({ ...x, [r.id]: e.target.value }))}
            >
              <option value="">Pick a client…</option>
              {m.clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.code ? ` (uses ${c.code})` : ""}
                </option>
              ))}
            </select>
          );
        }
        return "—";
      },
    },
    { key: "why", header: "", cell: (r) => (r.matchLabel !== GROUPS.find(([g]) => g === show)?.[1] ? <span className="text-xs text-muted-foreground">{r.matchLabel}</span> : null), hideWhenEmpty: true },
    {
      key: "actions",
      header: <span className="sr-only">Actions</span>,
      align: "right",
      cell: (r) => {
        const m = r.match;
        const b = busy === r.id;
        if (r.status === "dismissed") return <Button size="sm" variant="ghost" loading={b} onClick={() => act(r.id, { action: "dismiss", candidateId: r.id, undo: true }, "Restored")}>Restore</Button>;
        if (m.kind === "linked") return null;
        return (
          <div className="flex justify-end gap-1">
            {m.kind === "exact" && <Button size="sm" loading={b} onClick={() => act(r.id, { action: "link", candidateId: r.id, investorId: m.investorId }, "Linked")}>Link</Button>}
            {m.kind === "ambiguous" && (
              <Button size="sm" loading={b} disabled={!picked[r.id]} onClick={() => act(r.id, { action: "link", candidateId: r.id, investorId: picked[r.id] }, "Linked")}>
                Link
              </Button>
            )}
            {m.kind === "other_code" && <Button size="sm" loading={b} onClick={() => switchCode(r, m.investorId, m.otherCode)}>Use this code</Button>}
            <Button size="sm" variant="ghost" disabled={b} onClick={() => act(r.id, { action: "dismiss", candidateId: r.id }, "Dismissed")}>Dismiss</Button>
          </div>
        );
      },
    },
  ];

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="NSE's client list" icon={<Link2 className="size-4" />} />
        <CardBody>
          <div className="space-y-3 text-sm">
            {!p.from ? (
              <div className="space-y-4">
                <fieldset>
                  <legend className="mb-1.5 text-sm font-medium">Read clients registered since</legend>
                  <div className="grid gap-2 sm:grid-cols-4">
                    {[1, 3, 8, 15].map((n) => (
                      <label key={n} className="nse-choice">
                        <span className="min-w-0 flex-1">
                          <span className="block font-medium">Since {yearsAgo(n).slice(0, 4)}</span>
                          <span className="text-xs text-muted-foreground">About {minutesFrom(yearsAgo(n))} minutes</span>
                        </span>
                        <input type="radio" name="nse-since" className="mt-0.5" checked={from === yearsAgo(n)} onChange={() => setFrom(yearsAgo(n))} />
                      </label>
                    ))}
                  </div>
                </fieldset>
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <Field label="Or from a date">
                    {(id) => <DateField id={id} aria-label="Start date" value={from} max={new Date().toISOString().slice(0, 10)} min="2010-01-01" onChange={(e) => setFrom(e.target.value)} size="sm" />}
                  </Field>
                  <Button variant="primary" icon={<Play className="size-3.5" aria-hidden />} onClick={start}>
                    Read from NSE
                  </Button>
                </div>
              </div>
            ) : p.running || scanning ? (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    Reading registrations from {formatDate(p.from)} — up to {p.next ? formatDate(p.next) : "today"} · {data.total.toLocaleString("en-IN")} code{data.total === 1 ? "" : "s"} so far
                  </span>
                  {scanning ? (
                    <Button size="sm" variant="ghost" icon={<Pause className="size-3.5" aria-hidden />} onClick={() => (stop.current = true)}>
                      Pause
                    </Button>
                  ) : (
                    <Button size="sm" variant="primary" icon={<Play className="size-3.5" aria-hidden />} onClick={runScan}>
                      Continue
                    </Button>
                  )}
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-secondary" role="progressbar" aria-valuenow={p.percent} aria-valuemin={0} aria-valuemax={100}>
                  <div className="h-full bg-primary transition-all" style={{ width: `${p.percent}%` }} />
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  {data.total.toLocaleString("en-IN")} code{data.total === 1 ? "" : "s"} read, registered since {formatDate(p.from)}
                  {p.doneAt ? ` · finished ${formatRelative(p.doneAt)}` : ""}
                </span>
                <Button size="sm" icon={<RefreshCw className="size-3.5" aria-hidden />} onClick={rescan}>
                  Read new registrations
                </Button>
              </div>
            )}
          </div>
        </CardBody>
      </Card>

      {data.total > 0 && (
        <Card>
          <CardBody>
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="dash-seg max-w-full overflow-x-auto" role="group" aria-label="Show">
                  {GROUPS.filter(([g]) => g === show || (data.counts[g] ?? 0) > 0).map(([g, label]) => (
                    <button key={g} type="button" aria-pressed={show === g} onClick={() => setShow(g)}>
                      {label} <span className="tabular-nums text-muted-foreground">{(data.counts[g] ?? 0).toLocaleString("en-IN")}</span>
                    </button>
                  ))}
                </div>
                {show === "exact" && data.counts.exact > 0 && (
                  <Button variant="primary" loading={busy === "all"} onClick={linkAll}>
                    Link all {data.counts.exact.toLocaleString("en-IN")}
                  </Button>
                )}
              </div>
              <DataTable rows={data.rows} columns={columns} rowKey={(r) => r.id} density="compact" empty={<InlineEmpty message="Nothing in this group." />} caption="NSE client codes" />
              {data.truncated && <div className="text-xs text-muted-foreground">Showing the first {data.rows.length}. Link these and the rest move up.</div>}
            </div>
          </CardBody>
        </Card>
      )}
    </div>
  );
}
