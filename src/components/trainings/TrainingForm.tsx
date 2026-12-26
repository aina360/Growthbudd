"use client";

/** Add or edit a team training. Checked here with the same rules the API applies. */

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, buttonClass } from "@/components/ui/Button";
import { DateTimeField } from "@/components/ui/DateTimeField";
import { Field, FieldSection } from "@/components/ui/Field";
import { FormActions } from "@/components/ui/FormActions";
import { MultiSelectField } from "@/components/ui/MultiSelectField";
import { SelectField } from "@/components/ui/SelectField";
import { useToast } from "@/components/ui/Toast";
import { fromIstInput } from "@/lib/dates/ist-input";
import { LIMITS, NewTrainingBody, REPEATS, TRAINING_CATEGORIES, TRAINING_MODES } from "@/lib/trainings/entry";
import type { TeamOption } from "@/lib/trainings/service";

export type TrainingFormValues = {
  title: string; category: string; mode: string; startsAt: string; durationHours: string;
  trainer: string; organisation: string; venue: string; isMandatory: boolean; repeatMonths: string;
  notes: string; attendeeIds: string[]; previousId: string; allAttended: boolean;
};

type Name = keyof TrainingFormValues;

export function TrainingForm({ id, initial, team, cancelHref }: {
  id?: string; initial: TrainingFormValues; team: TeamOption[]; cancelHref: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<Partial<Record<Name, string>>>({});
  const [saving, setSaving] = useState(false);

  const set = <K extends Name>(field: K, value: TrainingFormValues[K]) => {
    setValues((v) => ({ ...v, [field]: value }));
    setErrors((e) => ({ ...e, [field]: undefined }));
  };

  const branches = useMemo(() => [...new Set(team.map((t) => t.branch).filter((b): b is string => !!b))].sort(), [team]);
  const startsIso = fromIstInput(values.startsAt);
  const past = !!startsIso && new Date(startsIso).getTime() <= Date.now();
  // Two people with one name are told apart by their branch.
  const options = useMemo(() => {
    const seen = new Map<string, number>();
    for (const t of team) seen.set(t.name, (seen.get(t.name) ?? 0) + 1);
    return team.map((t) => ({ value: t.id, label: (seen.get(t.name) ?? 0) > 1 && t.branch ? `${t.name} (${t.branch})` : t.name }));
  }, [team]);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    const payload = { ...values, allAttended: !id && past && values.allAttended };
    const parsed = NewTrainingBody.safeParse(payload);
    if (!parsed.success) {
      const found: Partial<Record<Name, string>> = {};
      for (const issue of parsed.error.issues) found[issue.path[0] as Name] ??= issue.message;
      setErrors(found);
      toast.error(parsed.error.issues[0]?.message ?? "Check the form.");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(id ? `/api/trainings/${id}` : "/api/trainings", {
        method: id ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Could not save the training.");
      toast.success(id ? "Training updated." : payload.allAttended ? "Training recorded." : "Training saved.");
      router.push(`/dashboard/trainings/${body.id}`);
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save the training.");
      setSaving(false);
    }
  };

  const text = (field: "title" | "trainer" | "organisation" | "venue" | "durationHours", label: string,
    opts: { required?: boolean; maxLength?: number; placeholder?: string; numeric?: boolean; className?: string } = {}) => (
    <Field label={label} required={opts.required} error={errors[field]} className={opts.className}>
      {(inputId, describedBy, invalid) => (
        <input
          id={inputId}
          value={values[field]}
          onChange={(e) => set(field, e.target.value)}
          maxLength={opts.maxLength ?? LIMITS.line}
          inputMode={opts.numeric ? "decimal" : undefined}
          required={opts.required}
          placeholder={opts.placeholder}
          aria-describedby={describedBy}
          aria-invalid={invalid}
          className="input-base w-full"
        />
      )}
    </Field>
  );

  const select = (field: "category" | "mode" | "repeatMonths", label: string, list: readonly { value: string; label: string }[], blank?: string) => (
    <Field label={label} error={errors[field]}>
      {(inputId) => (
        <SelectField id={inputId} className="w-full" value={values[field]} onChange={(e) => set(field, e.target.value)}>
          {blank !== undefined && <option value="">{blank}</option>}
          {list.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </SelectField>
      )}
    </Field>
  );

  const add = (ids: string[]) => set("attendeeIds", [...new Set([...values.attendeeIds, ...ids])]);

  return (
    <form onSubmit={save} noValidate className="space-y-4">
      <FieldSection title="Training">
        {text("title", "Topic", { required: true, className: "sm:col-span-2", placeholder: "SEBI circular update, new fund launch, CRM refresher…" })}
        {select("category", "Type", TRAINING_CATEGORIES)}
        {select("mode", "Held", TRAINING_MODES)}
        <Field label="Date and time" required error={errors.startsAt}>
          {(inputId) => <DateTimeField id={inputId} className="w-full" value={values.startsAt} onChange={(e) => set("startsAt", e.target.value)} />}
        </Field>
        {text("durationHours", "Duration (hours)", { numeric: true, maxLength: 7, placeholder: "1.5" })}
        {text("trainer", "Trainer", { placeholder: "Who gives the training" })}
        {text("organisation", "Organisation", { placeholder: "AMC, AMFI, NISM, in-house…" })}
        {text("venue", "Place or link", { maxLength: 500, className: "sm:col-span-2" })}
      </FieldSection>

      <FieldSection title="People">
        <Field label="Who is it for" required error={errors.attendeeIds} className="sm:col-span-2">
          {(inputId) => (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" variant="secondary" size="sm" onClick={() => add(team.map((t) => t.id))}>Whole team ({team.length})</Button>
                {branches.length > 1 && branches.map((b) => (
                  <Button key={b} type="button" variant="secondary" size="sm" onClick={() => add(team.filter((t) => t.branch === b).map((t) => t.id))}>{b}</Button>
                ))}
                {values.attendeeIds.length > 0 && (
                  <Button type="button" variant="ghost" size="sm" onClick={() => set("attendeeIds", [])}>Clear</Button>
                )}
              </div>
              <MultiSelectField id={inputId} values={values.attendeeIds} onChange={(ids) => set("attendeeIds", ids)} options={options} placeholder="Choose people" />
            </div>
          )}
        </Field>
        {!id && past && (
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input type="checkbox" checked={values.allAttended} onChange={(e) => set("allAttended", e.target.checked)} />
            Everyone chosen here attended
          </label>
        )}
      </FieldSection>

      <FieldSection title="More">
        {select("repeatMonths", "Repeats", REPEATS, "Does not repeat")}
        <label className="flex items-center gap-2 self-end pb-2 text-sm">
          <input type="checkbox" checked={values.isMandatory} onChange={(e) => set("isMandatory", e.target.checked)} />
          Compulsory
        </label>
        <Field label="Notes" error={errors.notes} className="sm:col-span-2">
          {(inputId, describedBy, invalid) => (
            <textarea
              id={inputId} rows={3} value={values.notes} maxLength={LIMITS.text} onChange={(e) => set("notes", e.target.value)}
              aria-describedby={describedBy} aria-invalid={invalid} className="input-base h-auto w-full py-2"
            />
          )}
        </Field>
      </FieldSection>

      <FormActions>
        <Link href={cancelHref} className={buttonClass("ghost")}>Cancel</Link>
        <Button type="submit" variant="primary" loading={saving}>{id ? "Save changes" : "Save training"}</Button>
      </FormActions>
    </form>
  );
}
