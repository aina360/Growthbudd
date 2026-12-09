import { index, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { id, tenantId } from "./_shared";
import { tenants } from "./tenants";
import { clientOpportunities } from "./opportunities";

/**
 * One row per creation or edit of an opportunity, written by the
 * `client_opportunities_record_history` trigger (migration 0312) — never by
 * application code. `changes` maps each tracked column that changed to its old
 * and new value; `step_details` holds only the stage keys that changed. Read
 * with `loadOpportunityTimeline` (lib/opportunities/history.ts).
 */
export const opportunityHistory = pgTable(
  "opportunity_history",
  {
    id,
    tenantId: tenantId.references(() => tenants.id),
    opportunityId: uuid("opportunity_id")
      .notNull()
      .references(() => clientOpportunities.id, { onDelete: "cascade" }),
    /** Null = a system change. */
    actorUserId: uuid("actor_user_id"),
    event: text("event", { enum: ["created", "updated"] }).notNull(),
    changes: jsonb("changes").$type<Record<string, { from: unknown; to: unknown }>>().notNull().default({}),
    at: timestamp("at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    oppIdx: index("opportunity_history_opp_idx").on(t.tenantId, t.opportunityId, t.at),
  })
);
