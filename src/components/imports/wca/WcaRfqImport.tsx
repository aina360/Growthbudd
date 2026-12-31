"use client";

/** WCA CRM's RFQs: choose the file → preview (nothing saved) → import → its papers, one by one. */

import { useState } from "react";
import { Check, FileText, Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button, buttonClass } from "@/components/ui/Button";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { confirmDialog } from "@/components/ui/ConfirmProvider";
import { FileDrop } from "@/components/ui/FileDrop";
import type { WcaRow } from "@/lib/imports/wca/map";
import { wcaRfqFiles, withoutFiles } from "@/lib/imports/wca/rfq-map";
import type { WcaRfqResult } from "@/lib/imports/wca/rfq-run";

const n = (v: number) => v.toLocaleString("en-IN");

export function WcaRfqImport() {
  const [rows, setRows] = useState<WcaRow[] | null>(null);
  const [name, setName] = useState("");
  const [createClients, setCreateClients] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<WcaRfqResult | null>(null);
  const [papers, setPapers] = useState<{ done: number; total: number; failed: string[] } | null>(null);

  async function send(from: WcaRow[], dryRun: boolean, create: boolean): Promise<WcaRfqResult | null> {
    setBusy(dryRun ? "preview" : "import");
    setError(null);
    try {
      const res = await fetch("/api/imports/wca/rfqs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ rfqs: from.map(withoutFiles), dryRun, createClients: create }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { setError(j.error ?? "Could not read the file"); return null; }
      setResult(j);
      return j;
    } catch {
      setError("The connection dropped. Try again: nothing is imported twice.");
      return null;
    } finally {
      setBusy(null);
    }
  }

  async function sendPapers(from: WcaRow[], left: Set<string>) {
    const all = from.filter((w) => !left.has(String(w.rfq_no))).flatMap((w) => wcaRfqFiles(w).map((f) => ({ ...f, wcaId: String(w.id), rfqNo: String(w.rfq_no) })));
    const failed: string[] = [];
    setBusy("papers");
    for (let i = 0; i < all.length; i++) {
      setPapers({ done: i, total: all.length, failed: [...failed] });
      const f = all[i], form = new FormData();
      const blob = decode(f.data);
      if (blob) {
        form.set("file", blob, f.name);
        form.set("wcaId", f.wcaId);
        if ("slot" in f) form.set("slot", f.slot); else form.set("insurer", f.insurer);
      }
      const res = blob ? await fetch("/api/imports/wca/rfqs/files", { method: "POST", body: form }).catch(() => null) : null;
      if (!res?.ok) failed.push(`${f.rfqNo}: ${f.name}`);
    }
    setPapers({ done: all.length, total: all.length, failed });
    setBusy(null);
  }

  async function start() {
    if (!rows || !result) return;
    const ok = await confirmDialog({
      title: "Import the RFQs from WCA CRM?",
      message: `${n(result.created)} RFQs are added${result.clients.created.length ? `, with ${n(result.clients.created.length)} new clients` : ""}, and then their files.${result.clients.restored.length ? ` ${n(result.clients.restored.length)} clients come back from the Trash.` : ""} No message is sent to anyone.`,
      confirmLabel: "Import",
    });
    if (!ok) return;
    const done = await send(rows, false, createClients);
    if (done) await sendPapers(rows, new Set(done.left.map((x) => x.rfqNo)));
  }

  const done = !!result && !result.dryRun;
  return (
    <Card>
      <CardHeader title="RFQs" icon={<FileText className="h-4 w-4" aria-hidden />} action={result ? <Badge tone={done ? "success" : "neutral"}>{done ? "Imported" : "Preview, nothing saved"}</Badge> : null} />
      <CardBody className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <FileDrop className="inline-block" label="Drop the file">
            <label className="inline-flex">
              <span className={buttonClass("secondary", "md", "cursor-pointer")}>{busy === "preview" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <FileText className="size-4" aria-hidden />} {name || "Choose the WCA RFQ file (.json)"}</span>
              <input type="file" accept=".json" className="sr-only" disabled={!!busy} onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (!f) return;
                setResult(null); setPapers(null); setRows(null); setName(f.name);
                let data: { source?: string; rfqs?: WcaRow[] } | null = null;
                try { data = JSON.parse(await f.text()); } catch { /* said below */ }
                if (data?.source !== "wca-rfqs" || !Array.isArray(data.rfqs)) return setError("That is not a WCA CRM RFQ file (.json).");
                setRows(data.rfqs);
                void send(data.rfqs, true, createClients);
              }} />
            </label>
          </FileDrop>
          <label className="inline-flex items-center gap-2 text-sm">
            <input type="checkbox" checked={createClients} disabled={!!busy || done} onChange={(e) => { setCreateClients(e.target.checked); if (rows) void send(rows, true, e.target.checked); }} /> Add clients who are not in Aina
          </label>
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {result && (
          <div className="space-y-4 text-sm">
            <p className="tabular-nums">{n(result.total)} in WCA · {n(result.created)} new · {n(result.already)} already here · {n(result.left.length)} left out · {n(result.quotes)} quotes{result.linked ? ` · ${n(result.linked)} linked to their policy` : ""}</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <Counts title="Where they stand" rows={result.byColumn.map((x) => [x.label, x.count])} />
              <Counts title="Category" rows={result.byType.map((x) => [x.label, x.count])} />
              <Counts title="Assigned to" rows={result.owners.map((x) => [x.user ?? `${x.name} (no login in Aina: the client's RM)`, x.count])} />
              <Counts title="Clients" rows={[["Found in Aina", result.clients.matched], ["Back from the Trash", result.clients.restored.length], ["New", result.clients.created.length]]} />
            </div>
            <Names title="Back from the Trash" names={result.clients.restored} />
            <Names title="New clients" names={result.clients.created} />
            <Names title="Left out" names={result.left.map((x) => `${x.rfqNo}, ${x.client || "no name"}: ${x.why}`)} />
          </div>
        )}
        {papers && <p role="status" className="text-sm tabular-nums">Files: {n(papers.done)} of {n(papers.total)}{papers.failed.length ? `, ${n(papers.failed.length)} did not come` : ""}</p>}
        {papers && <Names title="Files that did not come" names={papers.failed} />}
        {result && !done && <Button variant="primary" onClick={start} disabled={!!busy || result.created + result.linked + result.already === 0} loading={busy === "import"} icon={<Check className="size-4" />}>Import</Button>}
        {done && rows && !!papers?.failed.length && <Button onClick={() => sendPapers(rows, new Set(result.left.map((x) => x.rfqNo)))} disabled={!!busy}>Send the files again</Button>}
      </CardBody>
    </Card>
  );
}

function decode(data: string): Blob | null {
  const at = data.indexOf(","), type = /^data:([^;,]+)/.exec(data)?.[1];
  try {
    const raw = atob(data.slice(at + 1)), bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return new Blob([bytes], { type });
  } catch {
    return null;
  }
}

function Counts({ title, rows }: { title: string; rows: Array<[string, number]> }) {
  return (
    <div>
      <div className="mb-1 text-xs font-medium">{title}</div>
      <table className="w-full"><tbody>{rows.map(([label, count]) => <tr key={label}><td>{label}</td><td className="text-right tabular-nums">{n(count)}</td></tr>)}</tbody></table>
    </div>
  );
}

function Names({ title, names }: { title: string; names: string[] }) {
  if (!names.length) return null;
  return <details><summary className="cursor-pointer text-sm font-medium">{title} ({n(names.length)})</summary><ul className="mt-2 list-disc space-y-1 pl-5 text-sm">{names.map((x, i) => <li key={i}>{x}</li>)}</ul></details>;
}
