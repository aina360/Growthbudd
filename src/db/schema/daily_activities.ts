/**
 * Daily Activities (migration 0371): one row per team member's day, with the
 * tasks done and each one's status. Only a firm with the `dailyActivities`
 * feature flag can reach it (lib/daily-activities/access.ts).
 */

import { date, index, jsonb, pgTable, timestamp, uuid } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { id, tenantId, timestamps } from "./_shared";
import { tenants } from "./tenants";
import { users } from "./users";

export const dailyActivities = pgTable(
  "daily_activities",
  {
    id,
    tenantId: tenantId.references(() => tenants.id),
    /** Whose day this is. */
    userId: uuid("user_id").notNull().references(() => users.id),
    activityDate: date("activity_date").notNull(),
    tasks: jsonb("tasks").$type<{ task: string; status: "completed" | "in_progress" | "pending" }[]>().notNull().default(sql`'[]'::jsonb`),
    createdBy: uuid("created_by").references(() => users.id),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => ({
    dateIdx: index("daily_activities_date_idx").on(t.tenantId, t.activityDate).where(sql`deleted_at IS NULL`),
  })
);

export type DailyActivity = typeof dailyActivities.$inferSelect;
