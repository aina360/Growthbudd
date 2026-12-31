/** Imported work whose owner has no login here yet (migration 0470; lib/imports/waiting-owners.ts). */

import { pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { id, tenantId } from "./_shared";
import { tenants } from "./tenants";
import { users } from "./users";

export const waitingOwners = pgTable("waiting_owners", {
  id,
  tenantId: tenantId.references(() => tenants.id),
  recordType: text("record_type", { enum: ["client", "opportunity", "policy", "claim"] }).notNull(),
  recordId: uuid("record_id").notNull(),
  ownerName: text("owner_name").notNull(),
  ownerKey: text("owner_key").notNull(),
  heldBy: uuid("held_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  settledAt: timestamp("settled_at", { withTimezone: true }),
  givenTo: uuid("given_to").references(() => users.id, { onDelete: "set null" }),
});
