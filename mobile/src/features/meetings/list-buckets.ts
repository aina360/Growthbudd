/**
 * The Meetings list's count chips — Upcoming · Overdue · Completed · Cancelled —
 * counted over the rows the list loaded (search and filters applied), so a
 * chip's number is always the number of rows it shows when tapped. Pure.
 *
 * Upcoming and Overdue are the CRM's own stats ribbon rules: a meeting still
 * to happen (Scheduled / Confirmed / In progress) dated in the future, or in
 * the past. Rescheduled and No-show sit only under All.
 */

import { parseDate } from "../../lib/format";

export type MeetingBucket = "upcoming" | "overdue" | "completed" | "cancelled";
export const MEETING_BUCKETS: MeetingBucket[] = ["upcoming", "overdue", "completed", "cancelled"];
export const MEETING_BUCKET_LABEL: Record<MeetingBucket, string> = { upcoming: "Upcoming", overdue: "Overdue", completed: "Completed", cancelled: "Cancelled" };

const ACTIVE = new Set(["scheduled", "confirmed", "in_progress"]);

type Row = { status?: string | null; meeting_date?: string | null };

/** The chip a meeting counts under, or null (All only). */
export function meetingBucketOf(m: Row, now: number = Date.now()): MeetingBucket | null {
  const status = m.status ?? "scheduled";
  if (status === "completed") return "completed";
  if (status === "cancelled") return "cancelled";
  if (!ACTIVE.has(status)) return null;
  const at = parseDate(m.meeting_date)?.getTime();
  if (at == null) return null;
  return at < now ? "overdue" : "upcoming";
}

export const isOverdueMeeting = (m: Row, now: number = Date.now()) => meetingBucketOf(m, now) === "overdue";

export function meetingBucketCounts(rows: Row[], now: number = Date.now()): Record<MeetingBucket, number> {
  const out: Record<MeetingBucket, number> = { upcoming: 0, overdue: 0, completed: 0, cancelled: 0 };
  for (const r of rows) {
    const b = meetingBucketOf(r, now);
    if (b) out[b]++;
  }
  return out;
}

/** The rows a chip shows ("" = All). */
export function inMeetingBucket<T extends Row>(rows: T[], bucket: MeetingBucket | "", now: number = Date.now()): T[] {
  return bucket ? rows.filter((r) => meetingBucketOf(r, now) === bucket) : rows;
}
