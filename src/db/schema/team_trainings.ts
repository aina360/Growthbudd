/**
 * Team Trainings (migration 0417) — the trainings a firm's team attends, who
 * came, and their files. Not Induction (lessons for new joiners) and not AINA
 * Academy (learning the CRM).
 */

import { bigint, boolean, index, integer, numeric, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { id, tenantId, timestamps } from "./_shared";
import { tenants } from "./tenants";
import { users } from "./users";

export const teamTrainings = pgTable("team_trainings", {
  id,
  tenantId: tenantId.references(() => tenants.id),
  title: text("title").notNull(),
  /** One of TRAINING_CATEGORIES (lib/trainings/entry.ts). */
  category: text("category").notNull().default("other"),
  mode: text("mode", { enum: ["in_person", "online", "self_study"] }).notNull().default("in_person"),
  startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
  durationMinutes: integer("duration_minutes"),
  trainer: text("trainer"),
  organisation: text("organisation"),
  /** The address, or the joining link. */
  venue: text("venue"),
  isMandatory: boolean("is_mandatory").notNull().default(false),
  /** Due again this many months after it was held; null = a one-off. */
  repeatMonths: integer("repeat_months"),
  status: text("status", { enum: ["planned", "completed", "cancelled"] }).notNull().default("planned"),
  notes: text("notes"),
  /** The earlier training this one repeats. */
  previousId: uuid("previous_id"),
  createdBy: uuid("created_by").references(() => users.id),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  ...timestamps,
});

export const teamTrainingAttendees = pgTable(
  "team_training_attendees",
  {
    id,
    tenantId: tenantId.references(() => tenants.id),
    trainingId: uuid("training_id").notNull().references(() => teamTrainings.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    /** invited = attendance not marked yet. */
    attendance: text("attendance", { enum: ["invited", "attended", "absent"] }).notNull().default("invited"),
    score: numeric("score", { precision: 5, scale: 2 }),
    certificateNo: text("certificate_no"),
    remarks: text("remarks"),
    ...timestamps,
  },
  (t) => ({
    once: unique("team_training_attendees_once").on(t.trainingId, t.userId),
    userIdx: index("team_training_attendees_user_idx").on(t.tenantId, t.userId),
  }),
);

export const teamTrainingFiles = pgTable("team_training_files", {
  id,
  tenantId: tenantId.references(() => tenants.id),
  trainingId: uuid("training_id").notNull().references(() => teamTrainings.id, { onDelete: "cascade" }),
  /** The person a certificate belongs to; null = a file of the training itself. */
  userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
  uploadedBy: uuid("uploaded_by").references(() => users.id),
  fileName: text("file_name").notNull(),
  contentType: text("content_type"),
  sizeBytes: bigint("size_bytes", { mode: "number" }),
  storageKey: text("storage_key").notNull(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});
