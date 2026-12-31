import { boolean, pgTable, text, uuid } from "drizzle-orm/pg-core";
import { id, tenantId, timestamps } from "./_shared";

/** A person's named filter for one list (lib/saved-filters). */
export const savedFilters = pgTable("saved_filters", {
  id,
  tenantId,
  userId: uuid("user_id").notNull(),
  listKey: text("list_key").notNull(),
  name: text("name").notNull(),
  params: text("params").notNull(),
  pinned: boolean("pinned").notNull().default(false),
  ...timestamps,
});
