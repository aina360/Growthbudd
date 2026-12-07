import { date, index, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { id, tenantId, timestamps } from "./_shared";

/**
 * What the team did about one row of the SIP / STP / SWP reconciliation
 * (lib/reports/systematic-recon.ts, migration 0320): the action and remark the
 * monthly COMPARE sheets carried in their ACTIONS / REMARKS columns, and the
 * follow-up task made from the row. One row per (month, row key).
 */
export const systematicReconNotes = pgTable(
  "systematic_recon_notes",
  {
    id,
    tenantId,
    /** First day of the month the row belongs to. */
    month: date("month").notNull(),
    /** reconKey(): kind | investor | folio | scheme. */
    rowKey: text("row_key").notNull(),
    investorId: uuid("investor_id"),
    action: text("action"),
    remark: text("remark"),
    taskId: uuid("task_id"),
    updatedById: uuid("updated_by_id"),
    ...timestamps,
  },
  (t) => ({
    rowUnique: uniqueIndex("systematic_recon_notes_row_unique").on(t.tenantId, t.month, t.rowKey),
    monthIdx: index("systematic_recon_notes_month_idx").on(t.tenantId, t.month),
  }),
);
