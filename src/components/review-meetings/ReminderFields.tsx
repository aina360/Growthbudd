"use client";

/** When a meeting reminds, and whom (flag "meetingReminders"; lib/review-meetings/reminders). */

import { useId } from "react";
import { MultiSelectField } from "@/components/ui/MultiSelectField";
import { REMINDER_CHOICES, remindersOf } from "@/lib/review-meetings/reminders";

const OPTIONS = REMINDER_CHOICES.map(([m, label]) => ({ value: String(m), label }));

export function ReminderFields({ minutes, attendees, onChange, labelClass = "text-xs font-medium mb-1" }: {
  /** Null: nobody set it, so 15 minutes before. */
  minutes: number[] | null; attendees: boolean;
  onChange: (v: { minutes: number[] | null; attendees: boolean }) => void;
  labelClass?: string;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className={`block ${labelClass}`}>Reminders</label>
      <MultiSelectField
        id={id}
        values={remindersOf(minutes).map(String)}
        onChange={(v) => onChange({ minutes: v.map(Number).sort((a, b) => a - b), attendees })}
        options={OPTIONS}
        placeholder="No reminder"
        searchable={false}
        className="w-full"
      />
      <label className="mt-2 flex w-fit cursor-pointer items-center gap-2 text-xs">
        <input type="checkbox" checked={attendees} onChange={(e) => onChange({ minutes, attendees: e.target.checked })} className="size-4 accent-brand-cyan" />
        Remind team members attending too
      </label>
    </div>
  );
}
