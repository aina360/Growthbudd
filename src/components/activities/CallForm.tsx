"use client";

/**
 * Log a call / Edit call — the full-page form (2026-12-16, every firm), laid
 * out like New task and Schedule meeting.
 *
 *   - Completed call or visit → POST /api/activities (or PATCH when editing).
 *   - Scheduled call → an open task of type "call" due at that time
 *     (POST /api/tasks), so it never counts as contact before it happens.
 *   - Follow-up task → POST /api/tasks after the call is saved; the task
 *     route notifies the assignee as usual.
 *   - Logging a scheduled call (?task=) completes that task.
 *
 * The vocabulary is lib/activities/call-fields.
 */

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Save, Phone, Mail } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { buttonClass } from "@/components/ui/button-class";
import { Field } from "@/components/ui/Field";
import { SelectField } from "@/components/ui/SelectField";
import { DateTimeField } from "@/components/ui/DateTimeField";
import { FormActions } from "@/components/ui/FormActions";
import { notify } from "@/components/ui/Toast";
import {
  CALL_TYPES,
  CALL_OUTCOMES,
  VISIT_OUTCOMES,
  CALL_PURPOSES,
  CALL_RESULTS,
  storedCall,
  type CallType,
} from "@/lib/activities/call-fields";

export type CallSubject = { type: "investor" | "lead"; id: string; name: string; phone?: string | null; email?: string | null };
export type CallFormValues = {
  type: CallType;
  outcome: string;
  at: string; // YYYY-MM-DDTHH:MM, India time
  durationMin: string;
  ownerId: string;
  subject: string;
  purpose: string;
  result: string;
  notes: string;
};

/** "now" as the picker's value, on the quarter hour (the picker's steps). */
export function nowForPicker(): string {
  const d = new Date();
  d.setMinutes(Math.floor(d.getMinutes() / 15) * 15, 0, 0);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function inDays(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T10:00`;
}

const SEG = "inline-flex flex-wrap gap-0.5 rounded-lg border border-border bg-card p-0.5";
const segItem = (on: boolean) =>
  `rounded-md px-3 py-1 text-xs font-medium transition ${on ? "bg-primary text-primary-foreground" : "hover:bg-secondary"}`;

export function CallForm({
  mode,
  callId,
  subject,
  team,
  initial,
  backHref,
  fromTaskId,
}: {
  mode: "new" | "edit";
  callId?: string;
  subject: CallSubject;
  team: { id: string; name: string }[];
  initial: CallFormValues;
  backHref: string;
  /** Logging a call that was scheduled as this task — the task is completed on save. */
  fromTaskId?: string | null;
}) {
  const router = useRouter();
  const [v, setV] = useState<CallFormValues>(initial);
  const [scheduled, setScheduled] = useState(false);
  const [followUp, setFollowUp] = useState(false);
  const [followAt, setFollowAt] = useState(inDays(2));
  const [followTo, setFollowTo] = useState(initial.ownerId);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [subjectErr, setSubjectErr] = useState<string | null>(null);

  const set = <K extends keyof CallFormValues>(k: K, val: CallFormValues[K]) => setV((x) => ({ ...x, [k]: val }));
  const isVisit = v.type === "visit";
  const isMissed = v.type === "missed";
  const canSchedule = mode === "new" && !isMissed && !fromTaskId;
  const isScheduled = canSchedule && scheduled;
  const outcomes = isVisit ? VISIT_OUTCOMES : CALL_OUTCOMES;
  const reached = isVisit ? v.outcome !== "no_show" : !isMissed && (v.outcome === "" || v.outcome === "answered");
  const noun = isVisit ? "visit" : "call";

  const subjectText = () => v.subject.trim() || (isMissed ? "Missed call" : "");

  function setType(t: CallType) {
    setV((x) => ({
      ...x,
      type: t,
      // An outcome means different things for a call and a visit.
      outcome: t === "visit" ? (x.type === "visit" ? x.outcome : "completed") : x.type === "visit" ? "answered" : x.outcome,
    }));
    if (t === "missed") setScheduled(false);
  }

  async function post(url: string, method: string, body: unknown) {
    const res = await fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error || `Could not save (${res.status})`);
    return j;
  }

  const rel = subject.type === "investor" ? { relatedInvestorId: subject.id } : { relatedLeadId: subject.id };

  async function save(again: boolean) {
    const title = subjectText();
    if (!title) {
      setSubjectErr("Enter what the call is about");
      return;
    }
    if (!v.at) {
      setErr(isScheduled ? "Pick when to call." : `Pick when the ${noun} happened.`);
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const at = new Date(v.at).toISOString();
      if (isScheduled) {
        await post("/api/tasks", "POST", {
          title: `Call: ${title}`,
          type: "call",
          subjectType: subject.type,
          subjectId: subject.id,
          ...rel,
          assigneeId: v.ownerId,
          dueAt: at,
          description: [v.purpose ? `Purpose: ${CALL_PURPOSES.find((p) => p.key === v.purpose)?.label}` : "", v.notes.trim()]
            .filter(Boolean)
            .join("\n") || undefined,
        });
        notify.success("Call scheduled");
      } else {
        const stored = storedCall(v.type, v.outcome || null);
        const body = {
          kind: stored.kind,
          direction: stored.direction,
          status: stored.status,
          subject: title,
          notes: v.notes.trim() || (mode === "edit" ? null : undefined),
          occurredAt: at,
          durationSec: !isVisit && !isMissed && v.durationMin ? Math.round(Number(v.durationMin) * 60) : mode === "edit" ? null : undefined,
          purpose: v.purpose || (mode === "edit" ? null : undefined),
          result: reached && v.result ? v.result : mode === "edit" ? null : undefined,
          ownerUserId: v.ownerId || undefined,
        };
        let id = callId;
        if (mode === "edit" && callId) {
          await post(`/api/activities/${callId}`, "PATCH", body);
        } else {
          const j = await post("/api/activities", "POST", {
            ...body,
            subjectType: subject.type,
            subjectId: subject.id,
            nextFollowupAt: followUp && followAt ? new Date(followAt).toISOString() : undefined,
          });
          id = j.id;
          if (followUp && followAt) {
            await post("/api/tasks", "POST", {
              title: `Follow up: ${title}`,
              type: "follow_up",
              subjectType: subject.type,
              subjectId: subject.id,
              ...rel,
              assigneeId: followTo || v.ownerId,
              dueAt: new Date(followAt).toISOString(),
            });
          }
          if (fromTaskId) await post(`/api/tasks/${fromTaskId}`, "PATCH", { status: "completed" });
        }
        notify.success(mode === "edit" ? "Call saved" : isVisit ? "Visit logged" : "Call logged");
        if (!again && mode === "edit" && id) {
          router.push(`/dashboard/calls/${id}`);
          router.refresh();
          return;
        }
      }
      if (again) {
        setV({ ...initial, at: nowForPicker() });
        setScheduled(false);
        setFollowUp(false);
        setBusy(false);
        window.scrollTo({ top: 0 });
        return;
      }
      router.push(backHref);
      router.refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not save");
      setBusy(false);
    }
  }

  return (
    <div
      className="card-surface space-y-5 p-5"
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !busy) {
          e.preventDefault();
          void save(false);
        }
      }}
    >
      <div>
        <div className="mb-1 text-xs font-medium">For {subject.type === "lead" ? "lead" : "client"}</div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-border px-3 py-2 text-sm">
          <Link href={subject.type === "lead" ? `/dashboard/leads/${subject.id}` : `/dashboard/investors/${subject.id}`} className="font-medium text-primary hover:underline">
            {subject.name}
          </Link>
          {subject.phone && (
            <a href={`tel:${subject.phone}`} className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground">
              <Phone className="size-3.5" aria-hidden /> {subject.phone}
            </a>
          )}
          {subject.email && (
            <span className="inline-flex items-center gap-1 text-muted-foreground">
              <Mail className="size-3.5" aria-hidden /> {subject.email}
            </span>
          )}
        </div>
      </div>

      <div className="flex flex-wrap gap-x-8 gap-y-4">
        <div>
          <div className="mb-1 text-xs font-medium">Type</div>
          <div className={SEG} role="radiogroup" aria-label="Type">
            {CALL_TYPES.map((t) => (
              <button key={t.key} type="button" role="radio" aria-checked={v.type === t.key} onClick={() => setType(t.key)} className={segItem(v.type === t.key)}>
                {t.label}
              </button>
            ))}
          </div>
        </div>
        {canSchedule && (
          <div>
            <div className="mb-1 text-xs font-medium">Status</div>
            <div className={SEG} role="radiogroup" aria-label="Status">
              <button type="button" role="radio" aria-checked={!scheduled} onClick={() => setScheduled(false)} className={segItem(!scheduled)}>
                Completed
              </button>
              <button type="button" role="radio" aria-checked={scheduled} onClick={() => setScheduled(true)} className={segItem(scheduled)}>
                Scheduled
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Field label={isScheduled ? `When to ${isVisit ? "visit" : "call"}` : "When"} required>
          {(id) => <DateTimeField id={id} value={v.at} onChange={(e) => set("at", e.target.value)} className="input-base w-full" />}
        </Field>
        {!isVisit && !isMissed && !isScheduled ? (
          <Field label="Duration (min)" optional>
            {(id) => (
              <input id={id} type="number" min={0} max={600} inputMode="numeric" value={v.durationMin} onChange={(e) => set("durationMin", e.target.value)} className="input-base w-full" placeholder="5" />
            )}
          </Field>
        ) : (
          <div className="hidden sm:block" />
        )}
        <Field label={isVisit ? "Visit owner" : "Call owner"}>
          {(id) => (
            <SelectField id={id} value={v.ownerId} onChange={(e) => set("ownerId", e.target.value)} options={team.map((u) => ({ value: u.id, label: u.name }))} searchable className="w-full" />
          )}
        </Field>
      </div>

      <Field label="Subject" required={!isMissed} error={subjectErr}>
        {(id, describedBy, invalid) => (
          <input
            id={id}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            value={v.subject}
            maxLength={200}
            onChange={(e) => {
              set("subject", e.target.value);
              setSubjectErr(null);
            }}
            className="input-base w-full"
            placeholder={isMissed ? "Missed call" : "SIP top-up discussion"}
          />
        )}
      </Field>

      <div className="grid gap-4 sm:grid-cols-3">
        {!isMissed && !isScheduled && (
          <Field label={isVisit ? "Outcome" : "Call outcome"}>
            {(id) => (
              <SelectField id={id} value={v.outcome || outcomes[0].key} onChange={(e) => set("outcome", e.target.value)} options={outcomes.map((o) => ({ value: o.key, label: o.label }))} className="w-full" />
            )}
          </Field>
        )}
        <Field label="Purpose" optional>
          {(id) => (
            <SelectField id={id} value={v.purpose} onChange={(e) => set("purpose", e.target.value)} options={[{ value: "", label: "Not set" }, ...CALL_PURPOSES.map((o) => ({ value: o.key, label: o.label }))]} className="w-full" />
          )}
        </Field>
        {!isScheduled && reached && (
          <Field label="Client's response" optional>
            {(id) => (
              <SelectField id={id} value={v.result} onChange={(e) => set("result", e.target.value)} options={[{ value: "", label: "Not set" }, ...CALL_RESULTS.map((o) => ({ value: o.key, label: o.label }))]} className="w-full" />
            )}
          </Field>
        )}
      </div>

      <Field label={isScheduled ? "Agenda" : "What was discussed"} optional>
        {(id) => (
          <textarea id={id} rows={4} maxLength={4000} value={v.notes} onChange={(e) => set("notes", e.target.value)} className="input-base w-full" placeholder={isScheduled ? "Points to cover" : "What was discussed and agreed"} />
        )}
      </Field>

      {mode === "new" && !isScheduled && (
        <div className="space-y-3 border-t border-border pt-4">
          <label className="inline-flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" checked={followUp} onChange={(e) => setFollowUp(e.target.checked)} /> Follow-up task
          </label>
          {followUp && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Due" required>
                {(id) => <DateTimeField id={id} value={followAt} onChange={(e) => setFollowAt(e.target.value)} className="input-base w-full" />}
              </Field>
              <Field label="Assign to">
                {(id) => (
                  <SelectField id={id} value={followTo} onChange={(e) => setFollowTo(e.target.value)} options={team.map((u) => ({ value: u.id, label: u.name }))} searchable className="w-full" />
                )}
              </Field>
            </div>
          )}
        </div>
      )}

      {err && <p className="text-sm text-destructive" role="alert">{err}</p>}

      <FormActions>
        <Link href={mode === "edit" && callId ? `/dashboard/calls/${callId}` : backHref} className={buttonClass("ghost")}>
          Cancel
        </Link>
        {mode === "new" && (
          <Button type="button" variant="secondary" loading={busy} onClick={() => void save(true)}>
            Save and new
          </Button>
        )}
        <Button type="button" variant="primary" loading={busy} onClick={() => void save(false)} icon={<Save className="size-4" aria-hidden />}>
          {isScheduled ? "Schedule call" : mode === "edit" ? "Save" : `Save ${noun}`}
        </Button>
      </FormActions>
    </div>
  );
}
