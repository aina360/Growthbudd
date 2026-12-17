"use client";

/** Add or edit a day. Checked here with the same rules the API applies. */

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus, Trash2 } from "lucide-react";
import { Button, buttonClass } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { DateField } from "@/components/ui/DateField";
import { Field, FieldSection } from "@/components/ui/Field";
import { FormActions } from "@/components/ui/FormActions";
import { SelectField } from "@/components/ui/SelectField";
import { useToast } from "@/components/ui/Toast";
import {
  ACTIVITY_LABELS, ACTIVITY_LIMITS, ACTIVITY_STATUSES, ACTIVITY_STATUS_LABELS, ActivityCreateBody,
  type ActivityLine, type ActivityStatus,
} from "@/lib/daily-activities/entry";

export type DailyActivityValues = { userId: string; activityDate: string; tasks: ActivityLine[] };

type Errors = Partial<Record<keyof DailyActivityValues, string>>;

export function DailyActivityForm({
  id,
  initial,
  members,
  cancelHref,
}: {
  /** The entry being edited; absent when adding one. */
  id?: string;
  initial: DailyActivityValues;
  members: { id: string; name: string }[];
  cancelHref: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const [userId, setUserId] = useState(initial.userId);
  const [activityDate, setActivityDate] = useState(initial.activityDate);
  // Each line keeps its own key, so removing one does not move another's text.
  const nextKey = useRef(0);
  const withKey = (line: ActivityLine) => ({ ...line, key: nextKey.current++ });
  const [lines, setLines] = useState(() => (initial.tasks.length ? initial.tasks : [{ task: "", status: "completed" as const }]).map(withKey));
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);

  const setLine = (key: number, patch: Partial<ActivityLine>) => {
    setLines((all) => all.map((l) => (l.key === key ? { ...l, ...patch } : l)));
    setErrors((e) => ({ ...e, tasks: undefined }));
  };
  const addLine = () => setLines((all) => [...all, withKey({ task: "", status: "completed" })]);
  const removeLine = (key: number) => setLines((all) => all.filter((l) => l.key !== key));

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    const parsed = ActivityCreateBody.safeParse({ userId, activityDate, tasks: lines.map(({ task, status }) => ({ task, status })) });
    if (!parsed.success) {
      const found: Errors = {};
      for (const issue of parsed.error.issues) found[issue.path[0] as keyof DailyActivityValues] ??= issue.message;
      setErrors(found);
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      const res = await fetch(id ? `/api/daily-activities/${id}` : "/api/daily-activities", {
        method: id ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Could not save the activities.");
      toast.success(id ? "Activities updated." : "Activities saved.");
      router.push(`/dashboard/daily-activities/${body.activity.id}`);
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save the activities.");
      setSaving(false);
    }
  };

  return (
    <form onSubmit={save} noValidate className="space-y-4">
      <FieldSection title="Day">
        <Field label={ACTIVITY_LABELS.userId} required error={errors.userId}>
          {(inputId) => (
            <SelectField id={inputId} value={userId} onChange={(e) => setUserId(e.target.value)} searchable searchPlaceholder="Search team members">
              <option value="">Choose a team member</option>
              {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </SelectField>
          )}
        </Field>
        <Field label={ACTIVITY_LABELS.activityDate} required error={errors.activityDate}>
          {(inputId) => <DateField id={inputId} value={activityDate} onChange={(e) => setActivityDate(e.target.value)} className="w-full" />}
        </Field>
      </FieldSection>

      <Card className="space-y-3 p-4 sm:p-5">
        <h2 className="text-sm font-semibold">{ACTIVITY_LABELS.tasks}</h2>
        {lines.map((l, i) => (
          <div key={l.key} className="flex flex-col gap-2 sm:flex-row sm:items-start">
            <input
              value={l.task}
              onChange={(e) => setLine(l.key, { task: e.target.value })}
              maxLength={ACTIVITY_LIMITS.task}
              placeholder="What was done"
              aria-label={`Task ${i + 1}`}
              className="input-base w-full sm:flex-1"
            />
            <div className="flex items-center gap-2">
              <SelectField
                value={l.status}
                onChange={(e) => setLine(l.key, { status: e.target.value as ActivityStatus })}
                aria-label={`Status of task ${i + 1}`}
                className="w-full sm:w-40"
              >
                {ACTIVITY_STATUSES.map((s) => <option key={s} value={s}>{ACTIVITY_STATUS_LABELS[s]}</option>)}
              </SelectField>
              <button
                type="button"
                className="btn-icon shrink-0"
                onClick={() => removeLine(l.key)}
                disabled={lines.length === 1}
                aria-label={`Remove task ${i + 1}`}
              >
                <Trash2 className="size-4" aria-hidden />
              </button>
            </div>
          </div>
        ))}
        {errors.tasks && <p role="alert" className="text-xs text-destructive">{errors.tasks}</p>}
        <Button type="button" variant="ghost" icon={<Plus className="size-4" aria-hidden />} onClick={addLine} disabled={lines.length >= ACTIVITY_LIMITS.lines}>
          Add line
        </Button>
      </Card>

      <FormActions>
        <Link href={cancelHref} className={buttonClass("ghost")}>Cancel</Link>
        <Button type="submit" variant="primary" loading={saving}>{id ? "Save changes" : "Save activities"}</Button>
      </FormActions>
    </form>
  );
}
