"use client";

/**
 * FinFreedom33's move from Zoho CRM (2026-12-23). Three steps, each visible:
 *   1. Pull — the CRM reads Zoho (read-only) into its own copy, inside a daily call budget.
 *   2. Preview — what each module would do, from the copy, nothing saved.
 *   3. Load — the same, saved. Idempotent: running a module again adds only what is new.
 * Logic: lib/imports/zoho/ff33/.
 */

import { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { confirmDialog } from "@/components/ui/ConfirmProvider";
import type { PullStatus } from "@/lib/imports/zoho/ff33/engine";
import type { Ff33LoadModule, Ff33Result } from "@/lib/imports/zoho/ff33/run";
import type { LoadJob } from "@/lib/imports/zoho/ff33/jobs";

const LOAD_ORDER: Ff33LoadModule[] = ["Contacts", "Leads", "Deals", "Tasks", "Events", "Calls", "Notes", "Emails", "Risk_Profiles", "RTA_Folios", "Cases", "Feedbacks"];
const ARCHIVE = new Set(["Products", "Vendors", "Client_Reviews", "Quotes", "Users"]);
const n = (v: number) => v.toLocaleString("en-IN");
const STATE: Record<string, { label: string; tone: "info" | "success" | "warning" | "neutral" }> = {
  running: { label: "Pulling", tone: "info" },
  paused: { label: "Paused", tone: "warning" },
  done: { label: "Pulled", tone: "success" },
  idle: { label: "Not started", tone: "neutral" },
};

export function Ff33ZohoImport() {
  const [s, setS] = useState<PullStatus | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [jobs, setJobs] = useState<LoadJob[]>([]);
  const [shown, setShown] = useState<string | null>(null);
  const [toMe, setToMe] = useState(false);

  const load = useCallback(async () => {
    const r = await fetch("/api/imports/zoho/ff33/pull", { cache: "no-store" });
    if (r.ok) setS(await r.json());
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const loadJobs = useCallback(async () => {
    const r = await fetch("/api/imports/zoho/ff33/load", { cache: "no-store" }).catch(() => null);
    if (r?.ok) setJobs((await r.json()).jobs ?? []);
  }, []);
  useEffect(() => {
    void loadJobs();
  }, [loadJobs]);
  const active = !!s?.modules.some((m) => m.job?.state === "running");
  const working = jobs.find((j) => j.state === "queued" || j.state === "running") ?? null;
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => void load(), 10_000);
    return () => clearInterval(t);
  }, [active, load]);
  // While a preview / load is queued or running the page asks how it is going; the result stays on file, so a refresh shows it again.
  useEffect(() => {
    if (!working) return;
    const t = setInterval(() => void loadJobs(), 3_000);
    return () => clearInterval(t);
  }, [working, loadJobs]);

  const pull = async (action: "start" | "pause", full = false) => {
    if (action === "start") {
      const ok = await confirmDialog({
        title: full ? "Read everything from Zoho again?" : "Read Zoho into Aina?",
        message: "Aina reads Zoho (read-only; nothing in Zoho is ever changed) into its own copy, in the background, inside the daily call budget. It can be paused.",
        confirmLabel: "Start reading",
      });
      if (!ok) return;
    }
    setBusy("pull");
    setError(null);
    const r = await fetch("/api/imports/zoho/ff33/pull", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, full }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) setError(j.error ?? "Could not do that.");
    else setS(j);
    setBusy(null);
  };

  const run = async (module: Ff33LoadModule, dryRun: boolean) => {
    if (!dryRun) {
      const ok = await confirmDialog({
        title: `Load ${module.replace(/_/g, " ")} into Aina?`,
        message: "This saves the records in Aina. Nothing is sent to anyone and nothing in Zoho changes. Running it again adds only what is new.",
        confirmLabel: "Load",
      });
      if (!ok) return;
    }
    setBusy(`${module}:${dryRun ? "preview" : "load"}`);
    setError(null);
    const r = await fetch("/api/imports/zoho/ff33/load", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ module, dryRun, unmatchedToMe: toMe }) }).catch(() => null);
    const j = r ? await r.json().catch(() => ({})) : {};
    if (!r) setError("Could not reach the CRM. Check the connection and try again.");
    else if (!r.ok) setError(j.error ?? `The CRM answered ${r.status} with no message.`);
    else {
      if (j.alreadyActive) setError(`Another job is already running (${j.job.module.replace(/_/g, " ")}, ${j.job.dryRun ? "preview" : "load"}). It is shown below; start this one when it finishes.`);
      setShown(null);
      await loadJobs();
    }
    setBusy(null);
  };

  if (!s) return <Card><CardBody><Loader2 className="h-4 w-4 animate-spin" /></CardBody></Card>;
  const failed = jobs.filter((j) => j.state === "failed");
  const shownJob = jobs.find((j) => j.id === shown) ?? jobs.find((j) => j.state === "done" && j.result) ?? null;
  const held = new Map(s.modules.map((m) => [m.module, m]));
  const rows = [...LOAD_ORDER.map((m) => held.get(m)).filter(Boolean), ...s.modules.filter((m) => !LOAD_ORDER.includes(m.module as Ff33LoadModule))] as PullStatus["modules"];

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="Move from Zoho CRM" subtitle="Read Zoho (read-only) into Aina's copy, preview each module, then load it. Nothing is skipped silently: every row left out is listed with why." />
        <CardBody className="space-y-3">
          {!s.connected && <p className="text-sm text-destructive">Zoho CRM is not connected. Connect it under Settings → Integrations → Zoho CRM first.</p>}
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span>Zoho calls today: {n(s.callsToday)} of {n(s.dailyLimit)}</span>
            <Button variant="primary" disabled={!s.connected || busy !== null} onClick={() => pull("start")}>Read Zoho now</Button>
            <Button variant="secondary" disabled={!s.connected || busy !== null} onClick={() => pull("start", true)}>Read everything again</Button>
            <Button variant="ghost" disabled={busy !== null || !active} onClick={() => pull("pause")}>Pause</Button>
            <label className="ml-auto flex items-center gap-2"><input type="checkbox" checked={toMe} onChange={(e) => setToMe(e.target.checked)} /> Give records of Zoho users with no Aina user to me</label>
          </div>
          {error && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-2 text-sm text-destructive">{error}</p>}
          {working && (
            <p className="flex items-center gap-2 rounded-md bg-secondary/70 p-2 text-sm">
              <Loader2 className="h-4 w-4 animate-spin" />
              {working.dryRun ? "Previewing" : "Loading"} {working.module.replace(/_/g, " ")}: {working.state === "queued" ? "waiting for the worker to pick it up" : working.stage ?? "working"}. You can leave this page; the result stays here.
            </p>
          )}
          {failed.slice(0, 3).map((j) => (
            <p key={j.id} role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-2 text-sm text-destructive">
              <b>{j.dryRun ? "Preview" : "Load"} of {j.module.replace(/_/g, " ")} failed</b> ({j.finishedAt?.slice(0, 16).replace("T", " ") ?? ""}): {j.error ?? "no message was kept"}
            </p>
          ))}
          <table className="w-full text-sm">
            <thead><tr className="text-left"><th>Module</th><th>Held in the copy</th><th>Zoho says</th><th>Reading</th><th /></tr></thead>
            <tbody>
              {rows.map((m) => {
                const st = STATE[m.job?.state ?? "idle"] ?? STATE.idle;
                const loadable = LOAD_ORDER.includes(m.module as Ff33LoadModule);
                return (
                  <tr key={m.module}>
                    <td>{m.label}{ARCHIVE.has(m.module) && <span className="text-muted-foreground"> (kept in the Zoho copy)</span>}</td>
                    <td>{n(m.held)}</td>
                    <td>{m.expected !== null ? n(m.expected) : "—"}</td>
                    <td><Badge tone={st.tone}>{st.label}{m.progress !== null && m.job?.state === "running" ? ` ${Math.round(m.progress * 100)}%` : ""}</Badge>{m.job?.lastError && <div className="text-xs text-destructive">{m.job.lastError}</div>}</td>
                    <td className="text-right whitespace-nowrap">
                      {loadable && (
                        <>
                          <Button variant="secondary" size="sm" disabled={busy !== null || working !== null || m.held === 0} onClick={() => run(m.module as Ff33LoadModule, true)}>
                            {busy === `${m.module}:preview` ? "Previewing…" : "Preview"}
                          </Button>{" "}
                          <Button variant="primary" size="sm" disabled={busy !== null || working !== null || m.held === 0} onClick={() => run(m.module as Ff33LoadModule, false)}>
                            {busy === `${m.module}:load` ? "Loading…" : "Load"}
                          </Button>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </CardBody>
      </Card>

      {jobs.some((j) => j.state === "done" && j.result) && (
        <Card>
          <CardHeader title="Results kept" subtitle="The latest preview and load of each module. They stay here after a refresh." />
          <CardBody className="flex flex-wrap gap-2">
            {jobs.filter((j) => j.state === "done" && j.result).map((j) => (
              <Button key={j.id} size="sm" variant={shownJob?.id === j.id ? "primary" : "secondary"} onClick={() => setShown(j.id)}>
                {j.dryRun ? "Preview" : "Load"} · {j.module.replace(/_/g, " ")} · {(j.finishedAt ?? "").slice(5, 16).replace("T", " ")}
              </Button>
            ))}
          </CardBody>
        </Card>
      )}
      {shownJob?.result && <ResultCard r={shownJob.result} />}
    </div>
  );
}

function ResultCard({ r }: { r: Ff33Result & { truncated?: string[] } }) {
  const skipped = r.skippedByReason.reduce((t, x) => t + x.count, 0);
  return (
    <Card>
      <CardHeader title={`${r.dryRun ? "Preview" : "Loaded"}: ${r.label}`} subtitle={r.dryRun ? "Nothing was saved." : "Saved."} />
      <CardBody className="space-y-3 text-sm">
        <p>
          In the copy: <b>{n(r.mirror.rows)}</b>{r.mirror.expected !== null && <> of about {n(r.mirror.expected)} in Zoho</>}. {r.dryRun ? "Would add" : "Added"} <b>{n(r.created)}</b>, {r.dryRun ? "would update" : "updated"} <b>{n(r.updated)}</b>, already in Aina <b>{n(r.already)}</b>, left out <b>{n(skipped)}</b>.
        </p>
        {r.unmatchedOwners.length > 0 && (
          <div>
            <b>Zoho owners with no Aina user</b> (create the user, or tick "give them to me" above):
            <ul className="list-disc pl-5">{r.unmatchedOwners.map((o) => <li key={o.owner}>{o.owner} — {n(o.rows)} records</li>)}</ul>
          </div>
        )}
        {r.skippedByReason.length > 0 && (
          <div>
            <b>Left out, and why</b>
            <ul className="list-disc pl-5">{r.skippedByReason.map((o) => <li key={o.reason}>{o.reason} — {n(o.count)}</li>)}</ul>
          </div>
        )}
        {(r.skippedRows?.length ?? 0) > 0 && (
          <details>
            <summary className="cursor-pointer font-medium">Every row left out ({n(r.skippedRows?.length ?? 0)}{r.truncated?.some((t) => t.startsWith("skippedRows")) ? `, the first ones; ${r.truncated.find((t) => t.startsWith("skippedRows"))}` : ""})</summary>
            <ul className="mt-1 max-h-72 list-disc overflow-auto pl-5">{r.skippedRows?.map((o, i) => <li key={i}>{o.ref}{o.name ? ` · ${o.name}` : ""} — {o.reason}</li>)}</ul>
          </details>
        )}
        {(r.warningRows?.length ?? 0) > 0 && (
          <details>
            <summary className="cursor-pointer font-medium">Brought in, but worth a look ({n(r.warningRows?.length ?? 0)})</summary>
            <ul className="mt-1 max-h-72 list-disc overflow-auto pl-5">{r.warningRows?.map((o, i) => <li key={i}>{o.ref}{o.name ? ` · ${o.name}` : ""} — {o.reason}</li>)}</ul>
          </details>
        )}
        {r.breakdown.length > 0 && (
          <div>
            <b>What it is made of</b>
            <ul className="list-disc pl-5">{r.breakdown.map((o) => <li key={o.label}>{o.label} — {n(o.count)}</li>)}</ul>
          </div>
        )}
        {r.notes.length > 0 && <ul className="list-disc pl-5 text-muted-foreground">{r.notes.map((t, i) => <li key={i}>{t}</li>)}</ul>}
      </CardBody>
    </Card>
  );
}
