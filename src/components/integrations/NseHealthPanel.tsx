"use client";

/**
 * The NSE health check on the Settings card (lib/nse/health.ts): one button
 * that tries every call the CRM makes and lists what answered. On UAT keys the
 * owner may add a test client code and scheme to place and cancel a test
 * purchase; on Live that step never runs.
 */

import { useState } from "react";
import { Activity, CheckCircle2, CircleSlash, TriangleAlert, XCircle } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { useToast } from "@/components/ui/Toast";
import { formatRelative } from "@/lib/utils";

export type HealthStep = { key: string; label: string; status: "pass" | "warn" | "fail" | "skip"; detail: string };
export type HealthSummary = { at: string; env: "live" | "uat"; steps: HealthStep[] };

const ICON = {
  pass: <CheckCircle2 className="size-4 text-success" aria-label="Passed" />,
  warn: <TriangleAlert className="size-4 text-warning" aria-label="Check" />,
  fail: <XCircle className="size-4 text-destructive" aria-label="Failed" />,
  skip: <CircleSlash className="size-4 text-muted-foreground" aria-label="Not run" />,
} as const;

export function NseHealthPanel({ env, last, onDone }: { env: "live" | "uat" | null; last: HealthSummary | null; onDone: () => Promise<void> | void }) {
  const toast = useToast();
  const [running, setRunning] = useState(false);
  const [code, setCode] = useState("");
  const [scheme, setScheme] = useState("");

  async function run() {
    setRunning(true);
    try {
      const res = await fetch("/api/integrations/nse-mf/health", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(env === "uat" && code.trim() && scheme.trim() ? { testClientCode: code.trim(), testSchemeCode: scheme.trim() } : {}),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) toast.error(j.error ?? "The health check could not run");
      else if (j.healthy) toast.success("Everything NSE answered is working");
      else toast.info("Done — see the steps marked for attention");
      await onDone();
    } finally {
      setRunning(false);
    }
  }

  const counts = last ? last.steps.reduce((m, s) => ({ ...m, [s.status]: (m[s.status] ?? 0) + 1 }), {} as Record<string, number>) : null;

  return (
    <div className="space-y-3 border-t pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-medium">Health check</div>
        {last && (
          <div className="text-xs text-muted-foreground">
            {formatRelative(last.at)} · {last.env === "uat" ? "UAT" : "Live"} · {counts?.pass ?? 0} passed
            {counts?.warn ? `, ${counts.warn} to check` : ""}
            {counts?.fail ? `, ${counts.fail} failed` : ""}
          </div>
        )}
      </div>

      {env === "uat" && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="UAT test client code" hint="Optional — places a test purchase and cancels it">
            {(id, d) => <input id={id} aria-describedby={d} className="input-base w-full font-mono" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" />}
          </Field>
          <Field label="Scheme code">
            {(id, d) => <input id={id} aria-describedby={d} className="input-base w-full font-mono" value={scheme} onChange={(e) => setScheme(e.target.value)} autoComplete="off" />}
          </Field>
        </div>
      )}

      {last && (
        <ul className="divide-y rounded-md border">
          {last.steps.map((s) => (
            <li key={s.key} className="flex items-start gap-2 px-3 py-2">
              <span className="mt-0.5 shrink-0">{ICON[s.status]}</span>
              <div className="min-w-0">
                <div className="font-medium">{s.label}</div>
                <div className="break-words text-xs text-muted-foreground">{s.detail}</div>
              </div>
            </li>
          ))}
        </ul>
      )}

      <Button loading={running} icon={<Activity className="size-3.5" aria-hidden />} onClick={run}>
        {last ? "Run again" : "Run health check"}
      </Button>
    </div>
  );
}
