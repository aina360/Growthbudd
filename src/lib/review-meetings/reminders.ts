/**
 * When a meeting reminds its people (firm flag "meetingReminders"). Pure; tested.
 *
 * `review_meetings.reminder_minutes` is the minutes before the start, as many as chosen.
 * Null is a meeting nobody set: one reminder 15 minutes before, as always. An empty list
 * is "no reminder". A reminder is a notification (and a push on the phone), never a task.
 */

import { z } from "zod";

export const MEETING_REMINDERS_FLAG = "meetingReminders";
export const DEFAULT_REMINDER = 15;
/** A reminder whose moment passed longer ago than this is not sent late. */
export const REMINDER_LATE_MINUTES = 30;
/** "At start time" still goes out this long after the start: the scan runs every five minutes. */
export const START_LATE_MINUTES = 10;

export const REMINDER_CHOICES: ReadonlyArray<readonly [number, string]> = [
  [0, "At start time"], [5, "5 minutes before"], [15, "15 minutes before"], [30, "30 minutes before"],
  [60, "1 hour before"], [120, "2 hours before"], [1440, "1 day before"], [2880, "2 days before"], [10080, "1 week before"],
];
const ALLOWED = new Set(REMINDER_CHOICES.map(([m]) => m));

/** Each time once, nearest the meeting first. */
export const ReminderMinutes = z.array(z.number().int().refine((n) => ALLOWED.has(n), "Choose a reminder time from the list")).max(REMINDER_CHOICES.length)
  .transform((v) => [...new Set(v)].sort((a, b) => a - b)).nullable();

export const remindersOf = (stored: number[] | null | undefined): number[] => stored ?? [DEFAULT_REMINDER];

export function reminderText(minutes: number, when: string): { title: string; body: string } {
  if (minutes === DEFAULT_REMINDER) return { title: "Your meeting starts soon", body: "A scheduled meeting begins within 15 minutes. Open Aina CRM for details." };
  const label = REMINDER_CHOICES.find(([m]) => m === minutes)?.[1].replace(/ before$/, "") ?? `${minutes} minutes`;
  return { title: minutes === 0 ? "Your meeting starts now" : `Meeting in ${label}`, body: `Starts ${when}. Open Aina CRM for details.` };
}
