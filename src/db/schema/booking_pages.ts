/**
 * Booking pages — one public booking link per team member (migration 0404).
 *
 * The settings behind /book/<token>. A booking itself is an ordinary
 * review_meetings row; see src/lib/booking.
 */

import { boolean, integer, jsonb, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { id, tenantId, timestamps } from "./_shared";
import { REVIEW_MEETING_MODES } from "./review_meetings";

export const bookingPages = pgTable(
  "booking_pages",
  {
    id,
    tenantId,
    /** Whose page it is — the meeting lands on their calendar. */
    userId: uuid("user_id").notNull(),
    /** The link's only credential. Unique across firms. */
    token: text("token").notNull(),
    isActive: boolean("is_active").notNull().default(false),
    title: text("title"),
    /** 15 / 30 / 45 / 60. */
    durationMinutes: integer("duration_minutes").notNull().default(30),
    /** India time, by weekday; a missing day is off. */
    weeklyHours: jsonb("weekly_hours").$type<Record<string, Array<{ from: string; to: string }>>>().notNull().default({}),
    bufferMinutes: integer("buffer_minutes").notNull().default(0),
    minNoticeHours: integer("min_notice_hours").notNull().default(4),
    maxDaysAhead: integer("max_days_ahead").notNull().default(30),
    mode: text("mode", { enum: REVIEW_MEETING_MODES }).notNull().default("office"),
    /** The office address, or the video link for an online meeting. */
    location: text("location"),
    ...timestamps,
  },
  (t) => ({
    tokenUq: uniqueIndex("booking_pages_token_uq").on(t.token),
    userUq: uniqueIndex("booking_pages_user_uq").on(t.tenantId, t.userId),
  }),
);

export type BookingPage = typeof bookingPages.$inferSelect;
