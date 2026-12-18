import { boolean, index, jsonb, pgTable, timestamp, uuid } from "drizzle-orm/pg-core";
import { id, tenantId } from "./_shared";

/** Lead merges from Data Clean-up (migration 0379) — recorded so a merge can be undone. */
export const leadMerges = pgTable(
  "lead_merges",
  {
    id,
    tenantId,
    keptId: uuid("kept_id").notNull(),
    mergedIds: uuid("merged_ids").array().notNull(),
    keptBefore: jsonb("kept_before").notNull().default({}),
    mergedBefore: jsonb("merged_before").notNull().default({}),
    moved: jsonb("moved").notNull().default([]),
    reversible: boolean("reversible").notNull().default(true),
    mergedBy: uuid("merged_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    reversedAt: timestamp("reversed_at", { withTimezone: true }),
    reversedBy: uuid("reversed_by"),
  },
  (t) => ({ recentIdx: index("lead_merges_recent_idx").on(t.tenantId, t.createdAt) })
);
