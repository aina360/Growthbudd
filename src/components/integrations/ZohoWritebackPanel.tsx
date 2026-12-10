"use client";

/**
 * "Send Aina entries to Zoho" — the write-back switch inside the Zoho card, for
 * a firm moving from Zoho to Aina (feature flag zohoWriteBack). The switch, the
 * areas sent with their counts, what did not go across and why, and a preview
 * whose rows can be sent one at a time before the switch is turned on.
 */
import { useCallback, useEffect, useState } from "react";
import { Eye, Pause, Play, RefreshCw, Send } from "lucide-react";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { DataTable } from "@/components/ui/DataTable";
import { confirmDialog } from "@/components/ui/ConfirmProvider";
import { useToast } from "@/components/ui/Toast";
import { formatDate } from "@/lib/format";

type ModuleRow = { key: string; label: string; zoho: string; on: boolean; synced: number; failed: number; waiting: number; notSent: number };
type Problem = { module: string; entity_id: string; status: string; last_error: string | null; label: string | null; updated_at: string };
type State = {
  enabled: boolean;
  since: string | null;
  lastRunAt: string | null;
  lastRun: { error?: string } | null;
  modules: ModuleRow[];
  problems: Problem[];
};
type Outcome = { module: string; entityId: string; label: string; action: string; zohoId?: string; fields?: Record<string, unknown>; reason?: string };

const ACTION: Record<string, { label: string; tone: BadgeTone }> = {
  create: { label: "New in Zoho", tone: "info" },
  update: { label: "Update", tone: "info" },
  unchanged: { label: "Already the same", tone: "neutral" },
  skip: { label: "Not sent", tone: "neutral" },
  wait: { label: "Waiting", tone: "warning" },
  error: { label: "Failed", tone: "danger" },
};
const STATUS: Record<string, { label: string; tone: BadgeTone }> = {
  error: ACTION.error,
  pending: ACTION.wait,
  skipped: ACTION.skip,
};

/** One sent field, in words: a lookup shows its id, a table its rows. */
function show(v: unknown): string {
  if (Array.isArray(v)) return v.map((x) => (x && typeof x === "object" ? `{ ${Object.entries(x).map(([k, y]) => `${k}: ${show(y)}`).join(", ")} }` : String(x))).join("  ");
  if (v && typeof v === "object") return String((v as { id?: string }).id ?? JSON.stringify(v));
  return String(v);
}

export function ZohoWritebackPanel({ connected }: { connected: boolean }) {
  const toast = useToast();
  const [state, setState] = useState<State | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [preview, setPreview] = useState<Outcome[] | null>(null);

  const load = useCallback(async () => {
    const r = await fetch("/api/integrations/zoho/writeback").catch(() => null);
    if (r?.ok) setState(await r.json());
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  async function post(key: string, body: Record<string, unknown>): Promise<any | null> {
    setBusy(key);
    try {
      const r = await fetch("/api/integrations/zoho/writeback", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        toast.error(j.error || "That did not work. Please try again.", "Zoho");
        return null;
      }
      return j;
    } catch {
      toast.error("No answer from the server. Please try again.", "Zoho");
      return null;
    } finally {
      setBusy(null);
    }
  }

  async function toggle() {
    if (!state) return;
    const on = !state.enabled;
    const ok = await confirmDialog(
      on
        ? {
            title: "Send Aina entries to Zoho?",
            message: "From now on, every new entry and edit in Aina is also saved in Zoho. Stop entering in Zoho from this moment, or the entry will be there twice.",
            confirmLabel: "Start sending",
          }
        : { title: "Stop sending to Zoho?", message: "Entries made meanwhile are sent when you start again.", confirmLabel: "Stop sending", tone: "danger" }
    );
    if (!ok) return;
    if (await post("toggle", { action: on ? "on" : "off" })) {
      toast.success(on ? "Aina entries now go to Zoho too." : "Nothing more is sent to Zoho.", on ? "Started" : "Stopped");
      await load();
    }
  }

  async function setModule(m: ModuleRow, on: boolean) {
    if (await post(m.key, { action: "modules", modules: { [m.key]: on } })) await load();
  }

  async function runPreview() {
    const j = await post("preview", { action: "preview" });
    if (j) setPreview(j.rows);
  }

  async function sendOne(o: Outcome) {
    if (!(await confirmDialog({ title: "Send this record to Zoho now?", message: o.label, confirmLabel: "Send" }))) return;
    const j = await post(`${o.module}:${o.entityId}`, { action: "send", module: o.module, id: o.entityId });
    if (!j) return;
    const mine: Outcome | undefined = j.rows.find((r: Outcome) => r.entityId === o.entityId) ?? j.rows[0];
    if (mine?.action === "error") toast.error(mine.reason ?? "Zoho refused it.", "Not sent");
    else toast.success(ACTION[mine?.action ?? "unchanged"]?.label ?? "Done", "Zoho");
    setPreview((p) => p?.map((x) => (x.entityId === o.entityId && x.module === o.module && mine ? mine : x)) ?? null);
    await load();
  }

  if (!state) return null;
  const name = new Map(state.modules.map((m) => [m.key, m.label]));
  const failing = state.problems.some((p) => p.status !== "skipped");

  return (
    <div className="space-y-4 border-t border-border pt-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h4 className="text-sm font-semibold">Send Aina entries to Zoho</h4>
          <Badge tone={state.enabled ? "success" : "neutral"}>{state.enabled ? "On" : "Off"}</Badge>
          {state.enabled && state.lastRunAt ? <span className="text-xs text-muted-foreground">Last checked {formatDate(state.lastRunAt, "dateTime")}</span> : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" icon={<Eye className="size-4" />} onClick={runPreview} loading={busy === "preview"} disabled={!connected}>
            Preview
          </Button>
          <Button
            size="sm"
            variant={state.enabled ? "secondary" : "primary"}
            icon={state.enabled ? <Pause className="size-4" /> : <Play className="size-4" />}
            onClick={toggle}
            loading={busy === "toggle"}
            disabled={!connected}
          >
            {state.enabled ? "Stop sending" : "Start sending"}
          </Button>
        </div>
      </div>

      {state.enabled && state.lastRun?.error ? (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          Zoho is not answering: {state.lastRun.error}
        </p>
      ) : null}

      <DataTable
        rows={state.modules}
        rowKey={(m) => m.key}
        density="compact"
        columns={[
          {
            key: "label",
            header: "Aina",
            cell: (m) => (
              <label htmlFor={`zoho-wb-${m.key}`} className="flex items-center gap-2">
                <input id={`zoho-wb-${m.key}`} type="checkbox" checked={m.on} disabled={busy !== null} onChange={(e) => void setModule(m, e.target.checked)} />
                {m.label}
              </label>
            ),
          },
          { key: "zoho", header: "Zoho", cell: (m) => m.zoho, hideOnMobile: true },
          { key: "synced", header: "Sent", align: "right", cell: (m) => m.synced },
          { key: "waiting", header: "Waiting", align: "right", cell: (m) => m.waiting },
          { key: "failed", header: "Failed", align: "right", cell: (m) => (m.failed ? <span className="text-destructive font-medium">{m.failed}</span> : 0) },
        ]}
      />

      {state.problems.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-sm font-semibold">Not in Zoho</h4>
            {failing && (
              <Button
                size="sm"
                variant="ghost"
                icon={<RefreshCw className="size-4" />}
                loading={busy === "retry"}
                onClick={async () => {
                  const j = await post("retry", { action: "retry" });
                  if (j) toast.success("They are tried again within a minute.", "Zoho");
                  await load();
                }}
              >
                Try again
              </Button>
            )}
          </div>
          <DataTable
            rows={state.problems}
            rowKey={(p) => `${p.module}:${p.entity_id}`}
            density="compact"
            columns={[
              { key: "what", header: "Entry", cell: (p) => <div className="whitespace-normal"><span className="text-muted-foreground">{name.get(p.module)}</span> · {p.label || "—"}</div> },
              { key: "status", header: "Status", cell: (p) => <Badge tone={STATUS[p.status]?.tone}>{STATUS[p.status]?.label ?? p.status}</Badge> },
              { key: "why", header: "Why", cell: (p) => <div className="whitespace-normal">{p.last_error}</div> },
            ]}
          />
        </div>
      )}

      {preview && (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-sm font-semibold">Preview</h4>
            <Button size="sm" variant="ghost" onClick={() => setPreview(null)}>
              Close
            </Button>
          </div>
          <DataTable
            rows={preview}
            rowKey={(o, i) => `${o.module}:${o.entityId}:${i}`}
            density="compact"
            empty="Nothing to send in the last seven days."
            columns={[
              { key: "what", header: "Entry", cell: (o) => <div className="whitespace-normal"><span className="text-muted-foreground">{name.get(o.module)}</span> · {o.label || "—"}</div> },
              { key: "action", header: "Zoho", cell: (o) => <Badge tone={ACTION[o.action]?.tone}>{ACTION[o.action]?.label ?? o.action}</Badge> },
              {
                key: "fields",
                header: "What is sent",
               
                cell: (o) =>
                  o.fields && (o.action === "create" || o.action === "update" || o.action === "error") ? (
                    <div className="space-y-0.5 text-xs whitespace-normal break-words max-w-md">
                      {o.reason && <div className="text-destructive">{o.reason}</div>}
                      {Object.entries(o.fields)
                        .filter(([k]) => k !== "id" && !k.startsWith("$"))
                        .map(([k, v]) => (
                          <div key={k}>
                            <span className="text-muted-foreground">{k.replace(/_/g, " ").trim()}:</span> {show(v)}
                          </div>
                        ))}
                    </div>
                  ) : (
                    o.reason ? <div className="whitespace-normal">{o.reason}</div> : null
                  ),
              },
              {
                key: "send",
                header: "",
                align: "right",
                cell: (o) =>
                  o.action === "create" || o.action === "update" ? (
                    <Button size="sm" variant="ghost" icon={<Send className="size-4" />} loading={busy === `${o.module}:${o.entityId}`} onClick={() => void sendOne(o)}>
                      Send
                    </Button>
                  ) : null,
              },
            ]}
          />
        </div>
      )}
    </div>
  );
}
