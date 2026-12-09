/**
 * The words a screen or an alert prints for a task's due date and reminder. Pure.
 *
 * A due date picked without a time is stored at midnight UTC, which India reads as 5:30 am. That
 * clock was never chosen by anyone, so it is never printed: the reminder the person set is shown
 * instead, and where there is none, the date alone.
 */

import { formatDate } from "@/lib/format";
import { isDateOnlyDue } from "./due";

type When = Date | string | null | undefined;

function parse(at: When): Date | null {
  if (!at) return null;
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** A due picked as a date only, so it has no time to show. */
export function isDateOnly(due: When): boolean {
  const d = parse(due);
  return d != null && isDateOnlyDue(d);
}

/** "4 Dec, 10:00 AM" in India time; "" when there is no moment. */
export function momentLabel(at: When): string {
  const d = parse(at);
  return d ? `${formatDate(d, "dayMonth")}, ${formatDate(d, "time")}` : "";
}

/** "4 Dec" for a date-only due, "4 Dec, 3:00 PM" for one with its own time. */
export function dueLabel(due: When): string {
  const d = parse(due);
  if (!d) return "";
  return isDateOnlyDue(d) ? formatDate(d, "dayMonth") : momentLabel(d);
}

/** The body of a reminder alert: when it was set for, then when the task is due. */
export function reminderBody(due: When, remindAt: When): string {
  const parts = [
    momentLabel(remindAt) && `Reminder ${momentLabel(remindAt)}`,
    dueLabel(due) && `Due ${dueLabel(due)}`,
  ].filter(Boolean);
  return parts.length ? `${parts.join(" · ")}.` : "You set a reminder for this task.";
}

/** "4 Dec (reminder 4 Dec, 10:00 AM)" — how an overdue alert names the date. */
export function dueWithReminder(due: When, remindAt: When): string {
  const reminder = momentLabel(remindAt);
  return reminder ? `${dueLabel(due)} (reminder ${reminder})` : dueLabel(due);
}
