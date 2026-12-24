/**
 * Which times a booking page offers — PURE, so it is tested
 * (tests/booking-slots.test.ts). load.ts reads the calendar, this decides.
 *
 * Everything here is India time (+05:30, no daylight saving) worked out by
 * arithmetic, never by the server's clock zone: production runs UTC.
 */

/** Sunday first, as Date#getUTCDay counts. */
export const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

/** "HH:MM" to "HH:MM", India time. */
export type HourRange = { from: string; to: string };
export type WeeklyHours = Partial<Record<Weekday, HourRange[]>>;

export type SlotSettings = {
  durationMinutes: number;
  weeklyHours: WeeklyHours;
  bufferMinutes: number;
  minNoticeHours: number;
  maxDaysAhead: number;
};

export type Calendar = {
  /** Meetings already on the person's calendar, epoch ms. */
  busy: Array<{ start: number; end: number }>;
  /** Approved leave, yyyy-mm-dd inclusive. */
  leave: Array<{ from: string; to: string }>;
  /** Firm holidays, yyyy-mm-dd. */
  holidays: string[];
};

/** One day with at least one free time. `slots` are start times, ISO (UTC). */
export type BookingDay = { date: string; slots: string[] };

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const IST = 330 * MIN;

/** The India calendar date of a moment. */
export function istDateOf(ms: number): string {
  return new Date(ms + IST).toISOString().slice(0, 10);
}

/** The moment an India date starts, plus `minutes`. */
export function istMoment(date: string, minutes = 0): number {
  return Date.parse(`${date}T00:00:00Z`) - IST + minutes * MIN;
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
}

export function weekdayOf(date: string): Weekday {
  return WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()];
}

/** "09:30" → 570; null when it is not a time of day. */
export function minutesOf(hhmm: string): number | null {
  const m = /^([01][0-9]|2[0-3]):([0-5][0-9])$/.exec(hhmm);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

export function availableDays(settings: SlotSettings, calendar: Calendar, now: number): BookingDay[] {
  const length = settings.durationMinutes * MIN;
  const buffer = settings.bufferMinutes * MIN;
  if (!(length > 0)) return [];
  const earliest = now + Math.max(0, settings.minNoticeHours) * 60 * MIN;
  const today = istDateOf(now);
  const holidays = new Set(calendar.holidays);

  const days: BookingDay[] = [];
  for (let i = 0; i <= settings.maxDaysAhead; i++) {
    const date = addDays(today, i);
    if (holidays.has(date) || calendar.leave.some((l) => l.from <= date && date <= l.to)) continue;
    const starts = new Set<number>();
    for (const range of settings.weeklyHours[weekdayOf(date)] ?? []) {
      const from = minutesOf(range.from);
      const to = minutesOf(range.to);
      if (from == null || to == null) continue;
      for (let m = from; m + settings.durationMinutes <= to; m += settings.durationMinutes) {
        const start = istMoment(date, m);
        const end = start + length;
        if (start <= now || start < earliest) continue;
        // The gap is kept on both sides of every meeting already there.
        if (calendar.busy.some((b) => start < b.end + buffer && end + buffer > b.start)) continue;
        starts.add(start);
      }
    }
    if (starts.size) days.push({ date, slots: [...starts].sort((a, b) => a - b).map((s) => new Date(s).toISOString()) });
  }
  return days;
}

/** Is exactly this start time still offered? */
export function isOffered(days: BookingDay[], startMs: number): boolean {
  const iso = new Date(startMs).toISOString();
  return days.some((d) => d.slots.includes(iso));
}
