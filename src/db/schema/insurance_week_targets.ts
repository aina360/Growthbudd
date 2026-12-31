/** Weekly premium targets of the insurance Weekly Meeting report (migration 0445; lib/reports/insurance/weekly.ts). */

import { date, numeric, pgTable, text, uniqueIndex } from "drizzle-orm/pg-core";
import { id, tenantId, timestamps } from "./_shared";
import { tenants } from "./tenants";

export const insuranceWeekTargets = pgTable(
  "insurance_week_targets",
  {
    id,
    tenantId: tenantId.references(() => tenants.id),
    /** The Monday the target starts from; it holds until a later one. */
    weekStart: date("week_start").notNull(),
    rowKey: text("row_key").notNull(),
    /** Null ends the target before it. */
    target: numeric("target", { precision: 16, scale: 2 }),
    ...timestamps,
  },
  (t) => ({ uq: uniqueIndex("insurance_week_targets_unique").on(t.tenantId, t.rowKey, t.weekStart) }),
);
