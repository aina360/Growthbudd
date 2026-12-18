import { index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { id, tenantId } from "./_shared";

/** Corrections applied from the Data clean-up page (migration 0375) — kept so a batch can be undone. */
export const dataFixes = pgTable(
  "data_fixes",
  {
    id,
    tenantId,
    batchId: uuid("batch_id").notNull(),
    subjectType: text("subject_type").notNull(),
    subjectId: uuid("subject_id").notNull(),
    field: text("field").notNull(),
    beforeValue: text("before_value"),
    afterValue: text("after_value"),
    appliedBy: uuid("applied_by"),
    appliedAt: timestamp("applied_at", { withTimezone: true }).defaultNow().notNull(),
    undoneAt: timestamp("undone_at", { withTimezone: true }),
    undoneBy: uuid("undone_by"),
  },
  (t) => ({
    batchIdx: index("data_fixes_batch_idx").on(t.tenantId, t.batchId),
    appliedIdx: index("data_fixes_applied_idx").on(t.tenantId, t.appliedAt),
  })
);
