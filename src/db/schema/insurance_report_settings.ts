/** A person's insurance target for a month, and who may open which insurance report (migration 0479; lib/reports/insurance). */

import { sql } from "drizzle-orm";
import { date, integer, numeric, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { id, tenantId, timestamps } from "./_shared";
import { tenants } from "./tenants";
import { users } from "./users";

export const insurancePersonTargets = pgTable(
  "insurance_person_targets",
  {
    id,
    tenantId: tenantId.references(() => tenants.id),
    userId: uuid("user_id").notNull().references(() => users.id),
    /** The first of the month. */
    month: date("month").notNull(),
    /** Null keeps a twelfth of the yearly target. */
    premium: numeric("premium", { precision: 16, scale: 2 }),
    policies: integer("policies"),
    ...timestamps,
  },
  (t) => ({ uq: uniqueIndex("insurance_person_targets_unique").on(t.tenantId, t.userId, t.month) }),
);

export const insuranceReportAccess = pgTable(
  "insurance_report_access",
  {
    id,
    tenantId: tenantId.references(() => tenants.id),
    reportKey: text("report_key").notNull(),
    userIds: uuid("user_ids").array().notNull().default(sql`'{}'::uuid[]`),
    ...timestamps,
  },
  (t) => ({ uq: uniqueIndex("insurance_report_access_unique").on(t.tenantId, t.reportKey) }),
);
