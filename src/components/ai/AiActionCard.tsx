"use client";

/**
 * A proposal the assistant prepared — a task, a task per client, or a meeting —
 * shown under its answer. The user checks and edits every field, then
 * approves; only then does the CRM create anything (POST /api/ai/actions/[id],
 * which runs the normal create APIs as this user). Cancel drops it.
 */

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { CalendarClock, CheckCircle2, ListTodo, Users, XCircle } from "lucide-react";
import { Card, CardHeader } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { SelectField } from "@/components/ui/SelectField";
import { DateTimeField } from "@/components/ui/DateTimeField";
import { humanise } from "@/lib/format";
import type { ActionKind, ActionResult, ActionStatus } from "@/lib/ai/assistant/action-types";

type Loaded = {
  id: string;
  kind: ActionKind;
  status: ActionStatus;
  payload: any;
  result: ActionResult | null;
  error: string | null;
  team: Array<{ id: string; name: string }>;
  me: string;
};

const PRIORITIES = [
  { value: "low", label: "Low" },
  { value: "normal", label: "Normal" },
  { value: "high", label: "High" },
  { value: "urgent", label: "Urgent" },
];
const MEETING_TYPES = ["portfolio_review", "goal_review", "family_review", "service_discussion", "complaint_discussion", "new_investment_discussion", "follow_up_call", "follow_up_visit", "discovery_call", "other"];
const MODES = [
  { value: "office", label: "Office" },
  { value: "client_place", label: "Client's place" },
  { value: "online", label: "Online" },
  { value: "phone", label: "Phone" },
];

const TITLES: Record<ActionKind, { title: string; icon: React.ReactNode; approve: string }> = {
  create_task: { title: "New task", icon: <ListTodo className="size-4" />, approve: "Create task" },
  create_tasks: { title: "New tasks", icon: <Users className="size-4" />, approve: "Create tasks" },
  schedule_meeting: { title: "New meeting", icon: <CalendarClock className="size-4" />, approve: "Book meeting" },
};

export function AiActionCard({ id }: { id: string }) {
  const [data, setData] = useState<Loaded | null>(null);
  const [missing, setMissing] = useState(false);
  const [draft, setDraft] = useState<any>(null);
  const [busy, setBusy] = useState<"approve" | "cancel" | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    fetch(`/api/ai/actions/${id}`)
      .then(async (r) => (r.ok ? r.json() : Promise.reject()))
      .then((j: Loaded) => {
        if (!live) return;
        setData(j);
        setDraft(j.payload);
        setError(j.status === "failed" ? j.error : null);
      })
      .catch(() => live && setMissing(true));
    return () => {
      live = false;
    };
  }, [id]);

  async function decide(decision: "approve" | "cancel", payload?: any) {
    setBusy(decision);
    setError(null);
    try {
      const r = await fetch(`/api/ai/actions/${id}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(decision === "approve" ? { decision, payload: payload ?? draft } : { decision }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        setError(j.error ?? "Couldn't do that.");
        return;
      }
      setData((d) => (d ? { ...d, status: j.status, result: j.result ?? d.result, payload: payload ?? draft } : d));
      if (j.status === "failed") setError(j.error ?? "Nothing was created.");
    } catch {
      setError("Network error — try again.");
    } finally {
      setBusy(null);
    }
  }

  if (missing) return <p className="my-2 text-xs text-muted-foreground">This proposal is no longer available.</p>;
  if (!data || !draft) return <div className="my-2 h-24 animate-pulse rounded-xl bg-muted" aria-label="Loading proposal" />;

  const meta = TITLES[data.kind];
  const editable = data.status === "proposed" || data.status === "failed";
  const set = (patch: Record<string, unknown>) => setDraft((d: any) => ({ ...d, ...patch }));

  return (
    <Card className="my-3">
      <CardHeader
        icon={meta.icon}
        title={meta.title}
        action={<StatusBadge status={data.status} />}
      />
      <div className="space-y-3 px-5 pb-4">
        {editable ? (
          <>
            {data.kind === "create_task" && <TaskFields draft={draft} set={set} team={data.team} />}
            {data.kind === "create_tasks" && <TasksFields draft={draft} set={set} team={data.team} proposed={data.payload} />}
            {data.kind === "schedule_meeting" && <MeetingFields draft={draft} set={set} />}

            {data.result?.conflicts?.length ? (
              <div className="rounded-lg border border-warning/50 bg-warning/5 p-3 text-sm">
                <p className="font-medium">The RM already has a meeting then:</p>
                <ul className="mt-1 list-disc pl-5 text-muted-foreground">
                  {data.result.conflicts.map((c, i) => (
                    <li key={i}>
                      {c.subject || c.name || "Meeting"} ·{" "}
                      {new Date(c.meeting_date).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "numeric", minute: "2-digit" })}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {error && !data.result?.conflicts?.length && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button variant="primary" loading={busy === "approve"} disabled={!!busy} onClick={() => decide("approve")}>
                {meta.approve}
                {data.kind === "create_tasks" ? ` (${draft.clients.length})` : ""}
              </Button>
              {data.result?.conflicts?.length ? (
                <Button disabled={!!busy} onClick={() => decide("approve", { ...draft, force: true })}>
                  Book anyway
                </Button>
              ) : null}
              <Button variant="ghost" loading={busy === "cancel"} disabled={!!busy} onClick={() => decide("cancel")}>
                Cancel
              </Button>
            </div>
          </>
        ) : data.status === "running" ? (
          <p className="text-sm text-muted-foreground">Working on it…</p>
        ) : data.status === "cancelled" ? (
          <p className="text-sm text-muted-foreground">Cancelled — nothing was created.</p>
        ) : (
          <Outcomes result={data.result} />
        )}
      </div>
    </Card>
  );
}

function StatusBadge({ status }: { status: ActionStatus }) {
  if (status === "done") return <Badge tone="success" raw>Done</Badge>;
  if (status === "cancelled") return <Badge raw>Cancelled</Badge>;
  if (status === "failed") return <Badge tone="danger" raw>Not done</Badge>;
  if (status === "running") return <Badge tone="info" raw>Working</Badge>;
  return <Badge tone="warning" raw>Needs your approval</Badge>;
}

function Outcomes({ result }: { result: ActionResult | null }) {
  const outcomes = result?.outcomes ?? [];
  const ok = outcomes.filter((o) => o.ok);
  const bad = outcomes.filter((o) => !o.ok);
  return (
    <div className="space-y-2 text-sm">
      {ok.length > 1 && <p className="font-medium">{ok.length} created</p>}
      <ul className="space-y-1">
        {ok.map((o, i) => (
          <li key={`ok-${i}`} className="flex items-center gap-2">
            <CheckCircle2 className="size-4 shrink-0 text-success" aria-hidden />
            {o.href ? (
              <Link href={o.href} className="text-primary hover:underline">
                {o.label || "Open"}
              </Link>
            ) : (
              <span>{o.label}</span>
            )}
          </li>
        ))}
        {bad.map((o, i) => (
          <li key={`bad-${i}`} className="flex items-start gap-2">
            <XCircle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
            <span>
              {o.label && <span className="font-medium">{o.label}: </span>}
              <span className="text-muted-foreground">{o.error}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function TeamSelect({ value, onChange, team, extra }: { value: string; onChange: (v: string) => void; team: Loaded["team"]; extra?: { value: string; label: string } }) {
  const options = [...(extra ? [extra] : []), ...team.map((u) => ({ value: u.id, label: u.name }))];
  return (
    <Field label="Assign to">
      {(fid) => <SelectField id={fid} value={value} onChange={(e) => onChange(e.target.value)} options={options} searchable={options.length > 8} />}
    </Field>
  );
}

/** Keep a task's title about the client the user picked. */
function retitle(title: string, from: string | null, to: string | null): string {
  if (from && title.includes(from)) return to ? title.replace(from, to) : title.replace(` — ${from}`, "").replace(` with ${from}`, "").replace(` ${from}`, "");
  if (!to) return title;
  if (title === "Call") return `Call ${to}`;
  if (title === "Follow up") return `Follow up with ${to}`;
  return title.includes(" — ") ? title : `${title} — ${to}`;
}

function ClientPick({ draft, set, allowNone }: { draft: any; set: (p: any) => void; allowNone: boolean }) {
  const options = useMemo(() => {
    const list: Array<{ id: string; name: string }> = draft.candidates?.length ? draft.candidates : draft.investorId ? [{ id: draft.investorId, name: draft.investorName }] : [];
    return [...(allowNone ? [{ value: "", label: "No client" }] : []), ...list.map((c) => ({ value: c.id, label: c.name }))];
  }, [draft.candidates, draft.investorId, draft.investorName, allowNone]);
  // A meeting shows the client as text unless there is a choice to make.
  if (!allowNone && !(draft.candidates?.length > 1)) return null;
  return (
    <Field label="Client" hint={draft.candidates?.length > 1 ? "More than one client matched — pick the right one." : undefined}>
      {(fid) => (
        <SelectField
          id={fid}
          value={draft.investorId ?? ""}
          onChange={(e) => {
            const v = e.target.value || null;
            const name = v ? (options.find((o) => o.value === v)?.label ?? null) : null;
            set({ investorId: v, investorName: name, ...(draft.title != null ? { title: retitle(draft.title, draft.investorName, name) } : {}) });
          }}
          options={options}
        />
      )}
    </Field>
  );
}

function TaskFields({ draft, set, team }: { draft: any; set: (p: any) => void; team: Loaded["team"] }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="sm:col-span-2">
        <Field label="Title">
          {(fid) => <input id={fid} className="input-base" value={draft.title} onChange={(e) => set({ title: e.target.value })} maxLength={300} />}
        </Field>
      </div>
      <ClientPick draft={draft} set={set} allowNone />
      <Field label="Due">
        {(fid) => <DateTimeField id={fid} value={draft.dueLocal} onChange={(e) => set({ dueLocal: e.target.value })} />}
      </Field>
      <Field label="Priority">
        {(fid) => <SelectField id={fid} value={draft.priority} onChange={(e) => set({ priority: e.target.value })} options={PRIORITIES} />}
      </Field>
      <TeamSelect value={draft.assigneeId} onChange={(v) => set({ assigneeId: v })} team={team} />
    </div>
  );
}

function TasksFields({ draft, set, team, proposed }: { draft: any; set: (p: any) => void; team: Loaded["team"]; proposed: any }) {
  const all: Array<{ id: string; name: string; rmId: string | null }> = proposed.clients;
  const chosen = new Set<string>(draft.clients.map((c: any) => c.id));
  const toggle = (id: string) => {
    const next = chosen.has(id) ? draft.clients.filter((c: any) => c.id !== id) : all.filter((c) => chosen.has(c.id) || c.id === id);
    set({ clients: next });
  };
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <Field label="Title" hint="{client} becomes each client's name.">
            {(fid) => <input id={fid} className="input-base" value={draft.title} onChange={(e) => set({ title: e.target.value })} maxLength={300} />}
          </Field>
        </div>
        <Field label="Due">
          {(fid) => <DateTimeField id={fid} value={draft.dueLocal} onChange={(e) => set({ dueLocal: e.target.value })} />}
        </Field>
        <Field label="Priority">
          {(fid) => <SelectField id={fid} value={draft.priority} onChange={(e) => set({ priority: e.target.value })} options={PRIORITIES} />}
        </Field>
        <TeamSelect
          value={draft.assign === "rm" ? "__rm" : draft.assigneeId}
          onChange={(v) => (v === "__rm" ? set({ assign: "rm" }) : set({ assign: "user", assigneeId: v }))}
          team={team}
          extra={{ value: "__rm", label: "Each client's RM" }}
        />
      </div>
      <div>
        <div className="mb-1 flex items-center justify-between text-sm">
          <span className="font-medium">
            {chosen.size} of {all.length} {proposed.label}
            {proposed.matched > all.length ? ` (${proposed.matched} match; first ${all.length} shown)` : ""}
          </span>
          <button
            type="button"
            className="text-primary hover:underline"
            onClick={() => set({ clients: chosen.size === all.length ? [] : all })}
          >
            {chosen.size === all.length ? "Clear all" : "Select all"}
          </button>
        </div>
        <ul className="max-h-60 overflow-y-auto rounded-lg bg-secondary/70 p-2 text-sm">
          {all.map((c) => (
            <li key={c.id}>
              <label className="flex min-h-7 cursor-pointer items-center gap-2 rounded px-1 hover:bg-background/60">
                <input type="checkbox" checked={chosen.has(c.id)} onChange={() => toggle(c.id)} />
                <span className="truncate">{c.name}</span>
              </label>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function MeetingFields({ draft, set }: { draft: any; set: (p: any) => void }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <ClientPick draft={draft} set={set} allowNone={false} />
      {!(draft.candidates?.length > 1) && (
        <p className="text-sm sm:col-span-2">
          <span className="text-muted-foreground">With </span>
          <span className="font-medium">{draft.investorName}</span>
        </p>
      )}
      <Field label="Type">
        {(fid) => (
          <SelectField id={fid} value={draft.meetingType} onChange={(e) => set({ meetingType: e.target.value })} options={MEETING_TYPES.map((t) => ({ value: t, label: humanise(t) }))} />
        )}
      </Field>
      <Field label="When">
        {(fid) => <DateTimeField id={fid} value={draft.startLocal} onChange={(e) => set({ startLocal: e.target.value })} />}
      </Field>
      <Field label="Duration (minutes)">
        {(fid) => (
          <input
            id={fid}
            type="number"
            min={10}
            max={480}
            step={5}
            className="input-base"
            value={draft.durationMinutes}
            onChange={(e) => set({ durationMinutes: Math.max(10, Math.min(480, Number(e.target.value) || 30)) })}
          />
        )}
      </Field>
      <Field label="Mode">
        {(fid) => <SelectField id={fid} value={draft.meetingMode} onChange={(e) => set({ meetingMode: e.target.value })} options={MODES} />}
      </Field>
      <Field label="Subject" optional>
        {(fid) => <input id={fid} className="input-base" value={draft.subject ?? ""} onChange={(e) => set({ subject: e.target.value || undefined })} maxLength={300} />}
      </Field>
    </div>
  );
}
