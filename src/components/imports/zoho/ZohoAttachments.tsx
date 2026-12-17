"use client";

/**
 * Zoho attachments → Aina. Preview finds where every file goes (copies
 * nothing); Start copies them in the background, inside a daily Zoho call
 * budget. Logic: lib/imports/zoho/attachments/.
 */

import { useCallback, useEffect, useState } from "react";
import { Loader2, Paperclip } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { confirmDialog } from "@/components/ui/ConfirmProvider";
import type { AttachmentStatus } from "@/lib/imports/zoho/attachments/engine";

const TARGET: Record<string, string> = { investor: "Client documents", lead: "Lead documents", task: "Task attachments" };
const STATE: Record<string, { label: string; tone: "info" | "success" | "warning" | "neutral" }> = {
  preview: { label: "Previewing", tone: "info" },
  running: { label: "Copying", tone: "info" },
  paused: { label: "Paused", tone: "warning" },
  done: { label: "Done", tone: "success" },
  idle: { label: "Preview ready", tone: "neutral" },
};

const n = (v: number) => v.toLocaleString("en-IN");
const gb = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.round(b / 1e6)} MB`);

export function ZohoAttachments() {
  const [s, setS] = useState<AttachmentStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await fetch("/api/imports/zoho/attachments", { cache: "no-store" });
    if (r.ok) setS(await r.json());
  }, []);

  useEffect(() => {
    void load();
  }, [load]);
  const active = s?.job?.state === "running" || s?.job?.state === "preview";
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => void load(), 10_000);
    return () => clearInterval(t);
  }, [active, load]);

  const act = async (action: "preview" | "start" | "pause" | "rescan" | "retry") => {
    if (action === "start") {
      const ok = await confirmDialog({
        title: "Copy the Zoho files into Aina?",
        message: `${n(s?.ready ?? 0)} files go to the clients', leads' and tasks' records. It runs in the background and can be paused.`,
        confirmLabel: "Start copying",
      });
      if (!ok) return;
    }
    setBusy(true);
    setError(null);
    const r = await fetch("/api/imports/zoho/attachments", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) setError(j.error ?? "Could not do that");
    else setS(j);
    setBusy(false);
  };

  const state = s?.job?.state ?? null;
  const st = state ? STATE[state] : null;
  const previewed = !!s?.job?.cataloguedAt && (s?.total ?? 0) > 0;

  return (
    <Card>
      <CardHeader
        title="Attachments"
        icon={<Paperclip className="h-4 w-4" aria-hidden />}
        action={st ? <Badge tone={st.tone}>{active && <Loader2 className="h-3 w-3 animate-spin" aria-hidden />} {st.label}</Badge> : null}
      />
      <CardBody className="space-y-3">
        {s && s.total > 0 && (
          <div className="flex flex-wrap gap-2">
            <Stat label="In Zoho" value={n(s.total)} />
            <Stat label="Copied" value={`${n(s.done)}${s.bytesDone ? ` · ${gb(s.bytesDone)}` : ""}`} />
            <Stat label="To copy" value={n(s.ready)} />
            <Stat label="Still checking" value={n(Math.max(0, s.waiting - s.ready))} />
            <Stat label="Skipped" value={n(s.skipped)} />
            {s.failed > 0 && <Stat label="Failed" value={n(s.failed)} />}
          </div>
        )}

        {s && s.byTarget.length > 0 && (
          <ul className="text-sm space-y-0.5">
            {s.byTarget.map((t) => (
              <li key={t.target} className="flex justify-between gap-4">
                <span>{TARGET[t.target] ?? t.target}</span>
                <span className="tabular-nums text-muted-foreground">
                  {n(t.files)} copied{t.ready ? ` · ${n(t.ready)} to copy` : ""}
                </span>
              </li>
            ))}
          </ul>
        )}

        {s && s.reasons.length > 0 && (
          <details className="text-sm">
            <summary className="cursor-pointer text-muted-foreground">Not copied — why</summary>
            <ul className="mt-1 space-y-0.5">
              {s.reasons.map((r) => (
                <li key={`${r.status}-${r.reason}`} className="flex justify-between gap-4">
                  <span>{r.reason || r.status}</span>
                  <span className="tabular-nums text-muted-foreground">{n(r.files)}</span>
                </li>
              ))}
            </ul>
          </details>
        )}

        {s?.job?.lastError && <p className="text-sm text-warning">{s.job.lastError}</p>}
        {error && <p className="text-sm text-destructive">{error}</p>}
        {s?.job && (
          <p className="text-xs text-muted-foreground">
            Zoho calls today {n(s.callsToday)} of {n(s.job.dailyLimit)}
          </p>
        )}

        <div className="flex flex-wrap gap-2">
          {!active && !previewed && (
            <Button variant="primary" onClick={() => act("preview")} disabled={busy}>
              Preview
            </Button>
          )}
          {!active && previewed && state !== "done" && (
            <Button variant="primary" onClick={() => act("start")} disabled={busy || !s?.ready}>
              {state === "paused" ? "Resume copying" : "Start copying"}
            </Button>
          )}
          {active && (
            <Button variant="secondary" onClick={() => act("pause")} disabled={busy}>
              Pause
            </Button>
          )}
          {!active && previewed && (
            <Button variant="ghost" onClick={() => act("rescan")} disabled={busy}>
              Look for new files
            </Button>
          )}
          {!active && (s?.failed ?? 0) > 0 && (
            <Button variant="ghost" onClick={() => act("retry")} disabled={busy}>
              Retry failed
            </Button>
          )}
        </div>
      </CardBody>
    </Card>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-secondary/70 px-3 py-2 min-w-28">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="font-semibold tabular-nums">{value}</div>
    </div>
  );
}
