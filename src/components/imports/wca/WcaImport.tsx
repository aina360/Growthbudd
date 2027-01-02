"use client";

/** Choose the WCA CRM file → preview (nothing saved) with its totals beside Aina's → import. */

import { useState } from "react";
import { Check, FileText, Loader2 } from "lucide-react";
import { Button, buttonClass } from "@/components/ui/Button";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { FileDrop } from "@/components/ui/FileDrop";
import { confirmDialog } from "@/components/ui/ConfirmProvider";
import type { WcaResult } from "@/lib/imports/wca/run";

const n = (v: number) => v.toLocaleString("en-IN");
const rs = (v: number) => `₹${n(Math.round(v))}`;
const words = (s: string) => s.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

export function WcaImport() {
  const [file, setFile] = useState<File | null>(null);
  const [createClients, setCreateClients] = useState(true);
  const [busy, setBusy] = useState<"preview" | "import" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<WcaResult | null>(null);

  const send = async (f: File, dryRun: boolean, create: boolean) => {
    setBusy(dryRun ? "preview" : "import");
    setError(null);
    const body = new FormData();
    body.set("file", f);
    body.set("dryRun", dryRun ? "1" : "0");
    body.set("createClients", create ? "1" : "0");
    try {
      const r = await fetch("/api/imports/wca", { method: "POST", body });
      const j = await r.json().catch(() => ({}));
      if (r.ok) setResult(j);
      else setError(j.error ?? "Could not read the file");
    } catch {
      setError("The connection dropped. Try again: nothing is imported twice.");
    }
    setBusy(null);
  };

  const start = async () => {
    if (!file || !result) return;
    const ok = await confirmDialog({
      title: "Import from WCA CRM?",
      message: `${n(result.policies.created)} policies and ${n(result.claims.created)} claims are added${result.clients.created ? `, with ${n(result.clients.created)} new clients` : ""}.${result.clients.restored ? ` ${n(result.clients.restored)} clients come back from the Trash.` : ""} No message is sent to anyone.`,
      confirmLabel: "Import",
    });
    if (ok) await send(file, false, createClients);
  };

  const done = !!result && !result.dryRun;
  return (
    <Card>
      <CardHeader title="Policies, claims and clients" icon={<FileText className="h-4 w-4" aria-hidden />} action={result ? <Badge tone={done ? "success" : "neutral"}>{done ? "Imported" : "Preview, nothing saved"}</Badge> : null} />
      <CardBody className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <FileDrop className="inline-block" label="Drop the file">
            <label className="inline-flex">
              <span className={buttonClass("secondary", "md", "cursor-pointer")}>
                {busy === "preview" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <FileText className="size-4" aria-hidden />}
                {file ? "Choose another file" : "Choose the WCA CRM file (.json)"}
              </span>
              <input
                type="file"
                accept=".json"
                className="sr-only"
                disabled={!!busy}
                onChange={(e) => {
                  const f = e.target.files?.[0] ?? null;
                  e.target.value = "";
                  setResult(null);
                  setFile(f);
                  if (f) void send(f, true, createClients);
                }}
              />
            </label>
          </FileDrop>
          <label className="inline-flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={createClients}
              disabled={!!busy || done}
              onChange={(e) => {
                setCreateClients(e.target.checked);
                if (file) void send(file, true, e.target.checked);
              }}
            />
            Add clients who are not in Aina
          </label>
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {result && <Report r={result} />}
        {result && !done && (
          <Button variant="primary" onClick={start} disabled={!!busy}>
            {busy === "import" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" aria-hidden />} Import
          </Button>
        )}
      </CardBody>
    </Card>
  );
}

function Report({ r }: { r: WcaResult }) {
  const p = r.policies, c = r.claims;
  const rows: Array<[string, string, string, string]> = [
    ["Clients", n(r.clients.total), `${n(r.clients.matched)} found${r.clients.restored ? ` · ${n(r.clients.restored)} from Trash` : ""} · ${n(r.clients.created)} new`, n(r.clients.left)],
    ["Policies", n(p.total), `${n(p.created)} new${p.already + p.updated + p.keptAsEdited ? ` · ${n(p.already + p.updated + p.keptAsEdited)} already here` : ""}${p.moved ? ` · ${n(p.moved)} to their own client` : ""}`, n(p.skipped)],
    ["Premium", rs(p.premium.wca), rs(p.premium.aina), rs(p.premium.skipped)],
    ["Claims", n(c.total), `${n(c.created)} new${c.already + c.updated + c.keptAsEdited ? ` · ${n(c.already + c.updated + c.keptAsEdited)} already here` : ""}${c.moved ? ` · ${n(c.moved)} to their own client` : ""}`, n(c.skipped)],
    ["Claimed", rs(c.claimed.wca), rs(c.claimed.aina), rs(c.claimed.skipped)],
    ["Settled", rs(c.settled.wca), rs(c.settled.aina), rs(c.settled.skipped)],
  ];
  const waiting = r.unmatched.filter((u) => !u.created && u.policies + u.claims > 0);
  const added = r.unmatched.filter((u) => u.created);
  return (
    <div className="space-y-4">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr><th className="text-left"><span className="sr-only">What</span></th><th className="text-right">In WCA</th><th className="text-right">In Aina</th><th className="text-right">Left out</th></tr>
          </thead>
          <tbody>
            {rows.map(([label, a, b, x]) => (
              <tr key={label}><td>{label}</td><td className="text-right tabular-nums">{a}</td><td className="text-right tabular-nums">{b}</td><td className="text-right tabular-nums">{x}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
      {r.lines.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr><th className="text-left">Line</th><th className="text-right">Policies</th><th className="text-right">Premium</th><th className="text-right">Claims</th><th className="text-right">Claimed</th></tr>
            </thead>
            <tbody>
              {r.lines.map((l) => (
                <tr key={l.label}><td>{l.label}</td><td className="text-right tabular-nums">{n(l.policies)}</td><td className="text-right tabular-nums">{rs(l.premium)}</td><td className="text-right tabular-nums">{n(l.claims)}</td><td className="text-right tabular-nums">{rs(l.claimed)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {r.notes.length > 0 && <ul className="list-disc pl-5 text-sm space-y-1">{r.notes.map((t) => <li key={t}>{t}</li>)}</ul>}
      <div className="grid gap-4 sm:grid-cols-2">
        <Counts title="Policies by status" items={p.byStatus} />
        <Counts title="Claims by status" items={c.byStatus} />
      </div>
      <Rows title="Policies left out" head={["Policy", "Insured", "Why"]} rows={r.skipped.map((s) => [s.ref, s.who || "—", s.why])} />
      <Rows title="Clients to check" head={["Client", "Policies", "Why"]} rows={waiting.map((u) => [u.name, n(u.policies), u.why])} />
      <Rows title="Back from the Trash" head={["Client", "Policies", "Claims", "Recognised by"]} rows={r.restored.map((c) => [c.name, n(c.policies), n(c.claims), c.how])} />
      <Rows title="Given their own record" head={["Client", "Policies", "Claims", "Until now under"]} rows={r.separated.map((c) => [c.name, n(c.policies), n(c.claims), c.from])} />
      <Rows title="Clients without insurance" head={["Client", "In Aina", "RM"]} rows={r.brought.map((c) => [c.name, c.state === "here" ? `Already here as ${c.as}` : c.state === "trash" ? "Back from the Trash" : "New", c.rm ?? "—"])} />
      <Rows title="New clients" head={["Client", "Policies", "Claims"]} rows={added.map((u) => [u.name, n(u.policies), n(u.claims)])} />
      <Rows title="Whose policies" head={["In WCA", "Aina user", "Policies"]} rows={r.owners.map((o) => [o.name, o.user ?? "Client's RM until they log in", n(o.policies)])} />
    </div>
  );
}

function Counts({ title, items }: { title: string; items: Array<{ label: string; count: number }> }) {
  if (!items.length) return null;
  return (
    <div>
      <div className="text-xs font-medium mb-1">{title}</div>
      <table className="w-full text-sm">
        <tbody>{items.map((i) => <tr key={i.label}><td>{words(i.label)}</td><td className="text-right tabular-nums">{n(i.count)}</td></tr>)}</tbody>
      </table>
    </div>
  );
}

function Rows({ title, head, rows }: { title: string; head: string[]; rows: string[][] }) {
  if (!rows.length) return null;
  return (
    <details className="text-sm">
      <summary className="cursor-pointer font-medium">{title} ({n(rows.length)})</summary>
      <div className="mt-2 max-h-80 overflow-auto">
        <table className="w-full text-sm">
          <thead><tr>{head.map((h) => <th key={h} className="text-left">{h}</th>)}</tr></thead>
          <tbody>{rows.map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j}>{v}</td>)}</tr>)}</tbody>
        </table>
      </div>
    </details>
  );
}
