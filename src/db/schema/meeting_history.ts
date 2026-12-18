import { index, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { id, tenantId } from "./_shared";
import { tenants } from "./tenants";
import { reviewMeetings } from "./review_meetings";

/**
 * One row per creation or edit of a meeting, written by the
 * `review_meetings_record_history` trigger (migration 0380) — never by application
 * code. `changes` maps each tracked column that changed to its old and new value;
 * attendees, action items and attachments hold short normalised lists. Read with
 * `loadMeetingTimeline` (lib/review-meetings/history.ts).
 */
export const meetingHistory = pgTable(
  "meeting_history",
  {
    id,
    tenantId: tenantId.references(() => tenants.id),
    meetingId: uuid("meeting_id")
      .notNull()
      .references(() => reviewMeetings.id, { onDelete: "cascade" }),
    /** Null = a system change. */
    actorUserId: uuid("actor_user_id"),
    event: text("event", { enum: ["created", "updated"] }).notNull(),
    changes: jsonb("changes").$type<Record<string, { from: unknown; to: unknown }>>().notNull().default({}),
    at: timestamp("at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    meetingIdx: index("meeting_history_meeting_idx").on(t.tenantId, t.meetingId, t.at),
  })
);
