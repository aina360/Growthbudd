/**
 * AINA Academy — each person's training progress and certificates.
 *
 * The lessons are AINA's and live in code (src/lib/academy/content), the same
 * for every firm; `lesson_key` / `track_key` point into that catalog. A firm
 * stores only who watched and passed what (migration 0307).
 */

import { integer, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { id, tenantId, timestamps } from "./_shared";

export const academyProgress = pgTable(
  "academy_progress",
  {
    id,
    tenantId,
    userId: uuid("user_id").notNull(),
    lessonKey: text("lesson_key").notNull(),
    watchedSeconds: integer("watched_seconds").notNull().default(0),
    videoPosition: integer("video_position").notNull().default(0),
    videoDoneAt: timestamp("video_done_at", { withTimezone: true }),
    quizAttempts: integer("quiz_attempts").notNull().default(0),
    quizBestPct: integer("quiz_best_pct"),
    passedAt: timestamp("passed_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => ({
    userLessonUq: uniqueIndex("academy_progress_user_lesson_uq").on(t.tenantId, t.userId, t.lessonKey),
  })
);

export const academyCertificates = pgTable(
  "academy_certificates",
  {
    id,
    tenantId,
    userId: uuid("user_id").notNull(),
    trackKey: text("track_key").notNull(),
    code: text("code").notNull(),
    scorePct: integer("score_pct").notNull(),
    issuedAt: timestamp("issued_at", { withTimezone: true }).defaultNow().notNull(),
    ...timestamps,
  },
  (t) => ({
    userTrackUq: uniqueIndex("academy_certificates_user_track_uq").on(t.tenantId, t.userId, t.trackKey),
    codeUq: uniqueIndex("academy_certificates_code_uq").on(t.code),
  })
);
