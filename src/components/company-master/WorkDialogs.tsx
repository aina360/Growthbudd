"use client";

/**
 * A meeting, a task, a follow-up or a note for one company employee. Meetings
 * and tasks are the CRM's own: they are created through the Meetings and Tasks
 * APIs, so they also show in those modules. A follow-up is a task with a date.
 */

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { confirmDialog } from "@/components/ui/ConfirmProvider";
import { DateTimeField } from "@/components/ui/DateTimeField";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { Field } from "@/components/ui/Field";
import { SelectField } from "@/components/ui/SelectField";
import { useToast } from "@/components/ui/Toast";
import { fromIstInput, istDayInput } from "@/lib/dates/ist-input";
import { LIMITS } from "@/lib/company-master/entry";

type Member = { id: string; name: string };
type Values = Record<string, string>;

export type ForPerson = { personId: string; label: string; team: Member[]; currentUserId: string };

const json = { "content-type": "application/json" };

function WorkDialog({
  button, title, submitLabel, initial, onSubmit, children,
}: {
  button: string;
  title: string;
  submitLabel: string;
  initial: () => Values;
  /** Saves; throws with the message to show. Returns false when the person backed out. */
  onSubmit: (v: Values) => Promise<boolean>;
  children: (v: Values, set: (k: string, value: string) => void) => React.ReactNode;
}) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<Values>({});
  const [saving, setSaving] = useState(false);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      if (await onSubmit(values)) {
        setOpen(false);
        router.refresh();
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Button variant="secondary" size="sm" icon={<Plus className="size-4" aria-hidden />} onClick={() => { setValues(initial()); setOpen(true); }}>
        {button}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-xl" aria-describedby={undefined}>
          <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
          <form onSubmit={save} noValidate className="mt-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {children(values, (k, value) => setValues((v) => ({ ...v, [k]: value })))}
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="submit" variant="primary" loading={saving}>{submitLabel}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

const who = (team: Member[], v: Values, set: (k: string, value: string) => void, key: string, label: string) => (
  <Field label={label}>
    {(id) => (
      <SelectField id={id} value={v[key] ?? ""} onChange={(e) => set(key, e.target.value)}>
        {team.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
      </SelectField>
    )}
  </Field>
);

const line = (v: Values, set: (k: string, value: string) => void, key: string, label: string, required = false) => (
  <Field label={label} required={required} className="sm:col-span-2">
    {(id) => (
      <input id={id} value={v[key] ?? ""} onChange={(e) => set(key, e.target.value)} maxLength={LIMITS.line} required={required} className="input-base w-full" />
    )}
  </Field>
);

const area = (v: Values, set: (k: string, value: string) => void, key: string, label: string) => (
  <Field label={label} className="sm:col-span-2">
    {(id) => (
      <textarea id={id} rows={3} value={v[key] ?? ""} onChange={(e) => set(key, e.target.value)} maxLength={LIMITS.text} className="input-base w-full h-auto py-2" />
    )}
  </Field>
);

const moment = (v: Values, set: (k: string, value: string) => void, key: string, label: string, required = false) => (
  <Field label={label} required={required} className="sm:col-span-2">
    {(id) => <DateTimeField id={id} value={v[key] ?? ""} onChange={(e) => set(key, e.target.value)} className="w-full" />}
  </Field>
);

/** `followUp` asks for the date first and saves a follow-up task; otherwise an ordinary task. */
export function AddTaskButton({ personId, label, team, currentUserId, followUp = false }: ForPerson & { followUp?: boolean }) {
  const toast = useToast();
  return (
    <WorkDialog
      button={followUp ? "Add follow-up" : "Add task"}
      title={followUp ? `Follow up with ${label}` : `New task about ${label}`}
      submitLabel={followUp ? "Save follow-up" : "Save task"}
      initial={() => ({
        title: followUp ? `Follow up with ${label}` : "",
        dueAt: followUp ? istDayInput(2) : "",
        assigneeId: currentUserId,
        priority: "normal",
        description: "",
      })}
      onSubmit={async (v) => {
        if ((v.title ?? "").trim().length < 2) throw new Error(followUp ? "Say what the follow-up is about." : "Give the task a title.");
        if (followUp && !v.dueAt) throw new Error("Choose the follow-up date.");
        const res = await fetch("/api/tasks", {
          method: "POST",
          headers: json,
          body: JSON.stringify({
            title: v.title.trim(),
            type: followUp ? "follow_up" : "custom",
            priority: v.priority,
            assigneeId: v.assigneeId || undefined,
            dueAt: fromIstInput(v.dueAt) ?? undefined,
            description: v.description.trim() || undefined,
            companyContactId: personId,
          }),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error ?? "Could not save the task.");
        toast.success(followUp ? "Follow-up saved." : "Task saved.");
        return true;
      }}
    >
      {(v, set) => (
        <>
          {line(v, set, "title", followUp ? "What to follow up" : "Task", true)}
          {moment(v, set, "dueAt", followUp ? "Follow up on" : "Due", followUp)}
          {who(team, v, set, "assigneeId", "Assigned to")}
          <Field label="Priority">
            {(id) => (
              <SelectField id={id} value={v.priority ?? "normal"} onChange={(e) => set("priority", e.target.value)}>
                <option value="low">Low</option>
                <option value="normal">Normal</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </SelectField>
            )}
          </Field>
          {area(v, set, "description", "Details")}
        </>
      )}
    </WorkDialog>
  );
}

const MEETING_KINDS = [
  ["other", "Meeting"],
  ["follow_up_visit", "Follow-up visit"],
  ["follow_up_call", "Follow-up call"],
  ["product_demo", "Product discussion"],
  ["service_discussion", "Service discussion"],
] as const;

export function AddMeetingButton({ personId, label, team, currentUserId }: ForPerson) {
  const toast = useToast();
  return (
    <WorkDialog
      button="Add meeting"
      title={`Meeting with ${label}`}
      submitLabel="Save meeting"
      initial={() => ({ subject: "", meetingDate: istDayInput(1), meetingType: "other", meetingMode: "office", locationOrLink: "", rmId: currentUserId, status: "scheduled", discussionPoints: "" })}
      onSubmit={async (v) => {
        const meetingDate = fromIstInput(v.meetingDate);
        if (!meetingDate) throw new Error("Choose the date and time.");
        const payload = {
          withName: label,
          companyContactId: personId,
          category: "new",
          meetingType: v.meetingType,
          meetingDate,
          meetingMode: v.meetingMode,
          subject: v.subject.trim() || undefined,
          locationOrLink: v.locationOrLink.trim() || undefined,
          discussionPoints: v.discussionPoints.trim() || undefined,
          rmId: v.rmId || undefined,
          status: v.status,
        };
        const send = (force: boolean) => fetch("/api/review-meetings", { method: "POST", headers: json, body: JSON.stringify({ ...payload, force }) });
        let res = await send(false);
        let body = await res.json().catch(() => ({}));
        if (res.status === 409 && body.error === "rm_conflict") {
          const anyway = await confirmDialog({
            title: "There is already a meeting at this time",
            message: "Save this one as well?",
            confirmLabel: "Save anyway",
          });
          if (!anyway) return false;
          res = await send(true);
          body = await res.json().catch(() => ({}));
        }
        if (!res.ok) throw new Error(body.error ?? "Could not save the meeting.");
        toast.success("Meeting saved.");
        return true;
      }}
    >
      {(v, set) => (
        <>
          {line(v, set, "subject", "Subject")}
          {moment(v, set, "meetingDate", "Date and time", true)}
          <Field label="Type">
            {(id) => (
              <SelectField id={id} value={v.meetingType ?? "other"} onChange={(e) => set("meetingType", e.target.value)}>
                {MEETING_KINDS.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
              </SelectField>
            )}
          </Field>
          <Field label="Mode">
            {(id) => (
              <SelectField id={id} value={v.meetingMode ?? "office"} onChange={(e) => set("meetingMode", e.target.value)}>
                <option value="office">Our office</option>
                <option value="client_place">Their office</option>
                <option value="online">Online</option>
                <option value="phone">Phone</option>
              </SelectField>
            )}
          </Field>
          {who(team, v, set, "rmId", "Who is meeting")}
          <Field label="Status">
            {(id) => (
              <SelectField id={id} value={v.status ?? "scheduled"} onChange={(e) => set("status", e.target.value)}>
                <option value="scheduled">Scheduled</option>
                <option value="completed">Completed</option>
              </SelectField>
            )}
          </Field>
          {line(v, set, "locationOrLink", "Location or link")}
          {area(v, set, "discussionPoints", "Agenda / discussion points")}
        </>
      )}
    </WorkDialog>
  );
}

export function NoteForm({ personId }: { personId: string }) {
  const router = useRouter();
  const toast = useToast();
  const [body, setBody] = useState("");
  const [saving, setSaving] = useState(false);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!body.trim()) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/company-contacts/${personId}/notes`, { method: "POST", headers: json, body: JSON.stringify({ body }) });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "Could not save the note.");
      setBody("");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save the note.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={save} className="space-y-2">
      <textarea
        aria-label="Note"
        rows={2}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        maxLength={LIMITS.note}
        className="input-base w-full h-auto py-2"
        placeholder="Write a note…"
      />
      <div className="flex justify-end">
        <Button type="submit" variant="secondary" size="sm" loading={saving} disabled={!body.trim()}>Add note</Button>
      </div>
    </form>
  );
}
