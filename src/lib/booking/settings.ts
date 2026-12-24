/**
 * A booking page's settings — defaults, the check on what is saved, and the
 * words for each choice. Plain module: the settings card, the public page and
 * the APIs all read it.
 */

import { z } from "zod";
import type { REVIEW_MEETING_MODES } from "@/db/schema/review_meetings";
import { WEEKDAYS, minutesOf, type HourRange, type WeeklyHours } from "./slots";

/** The meetings module's own modes; the type import keeps the table out of the browser bundle. */
export type BookingMode = (typeof REVIEW_MEETING_MODES)[number];
export const BOOKING_MODES = ["office", "phone", "online", "client_place"] as const satisfies readonly BookingMode[];

export const BOOKING_DURATIONS = [15, 30, 45, 60] as const;
export const BUFFER_CHOICES = [0, 5, 10, 15, 30, 45, 60] as const;
export const NOTICE_CHOICES = [0, 1, 2, 4, 12, 24, 48, 72] as const;
export const DAYS_AHEAD_CHOICES = [7, 14, 30, 60, 90] as const;
export const MAX_RANGES_PER_DAY = 4;

/** What the visitor and the settings card call each meeting mode. */
export const BOOKING_MODE_LABEL: Record<BookingMode, string> = {
  office: "At our office",
  phone: "Phone call",
  online: "Online",
  client_place: "At your place",
};

export type BookingSettings = {
  title: string | null;
  durationMinutes: number;
  weeklyHours: WeeklyHours;
  bufferMinutes: number;
  minNoticeHours: number;
  maxDaysAhead: number;
  mode: BookingMode;
  location: string | null;
};

const OFFICE_DAY: HourRange[] = [{ from: "10:00", to: "18:00" }];

export const DEFAULT_BOOKING_SETTINGS: BookingSettings = {
  title: null,
  durationMinutes: 30,
  weeklyHours: { mon: OFFICE_DAY, tue: OFFICE_DAY, wed: OFFICE_DAY, thu: OFFICE_DAY, fri: OFFICE_DAY },
  bufferMinutes: 0,
  minNoticeHours: 4,
  maxDaysAhead: 30,
  mode: "office",
  location: null,
};

/** Why these hours cannot be saved, or null. */
export function weeklyHoursError(hours: WeeklyHours): string | null {
  for (const day of WEEKDAYS) {
    const ranges = (hours[day] ?? [])
      .map((r) => ({ from: minutesOf(r.from), to: minutesOf(r.to) }))
      .sort((a, b) => (a.from ?? 0) - (b.from ?? 0));
    let last = -1;
    for (const r of ranges) {
      if (r.from == null || r.to == null) return "Hours must be times of day.";
      if (r.to <= r.from) return "Each day's hours must end after they start.";
      if (r.from < last) return "Hours on the same day overlap.";
      last = r.to;
    }
  }
  return null;
}

const Ranges = z.array(z.object({ from: z.string(), to: z.string() })).max(MAX_RANGES_PER_DAY).optional();
const text = (max: number) =>
  z.string().trim().max(max).nullable().transform((v) => v || null);

export const BookingSettingsPatch = z
  .object({
    isActive: z.boolean(),
    /** Replace the link; the old one stops working. */
    newLink: z.literal(true),
    title: text(120),
    durationMinutes: z.number().int().refine((n) => (BOOKING_DURATIONS as readonly number[]).includes(n), "Choose 15, 30, 45 or 60 minutes."),
    weeklyHours: z
      .object({ sun: Ranges, mon: Ranges, tue: Ranges, wed: Ranges, thu: Ranges, fri: Ranges, sat: Ranges })
      .strict()
      .superRefine((h, ctx) => {
        const error = weeklyHoursError(h);
        if (error) ctx.addIssue({ code: z.ZodIssueCode.custom, message: error });
      }),
    bufferMinutes: z.number().int().min(0).max(120),
    minNoticeHours: z.number().int().min(0).max(168),
    maxDaysAhead: z.number().int().min(1).max(90),
    mode: z.enum(BOOKING_MODES),
    location: text(500),
  })
  .partial()
  .strict();
