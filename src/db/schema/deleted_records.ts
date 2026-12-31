/** Deleted insurance records, kept as they were so they can be brought back (migration 0477, lib/insurance/bin.ts). */

import { index, jsonb, pgTable, text, uuid } from "drizzle-orm/pg-core";
import { id, tenantId, timestamps } from "./_shared";
import { tenants } from "./tenants";
import { users } from "./users";

export const deletedRecords = pgTable("deleted_records", {
  id,
  tenantId: tenantId.references(() => tenants.id),
  kind: text("kind", { enum: ["policy", "claim", "rfq"] }).notNull(),
  recordId: uuid("record_id").notNull(),
  label: text("label").notNull(),
  detail: text("detail").notNull().default(""),
  /** The rows by table, parent first, and the records that pointed at it. */
  data: jsonb("data").$type<{ rows: Array<[table: string, rows: Array<Record<string, unknown>>]>; links: Array<[table: string, column: string, ids: string[]]> }>().notNull(),
  deletedBy: uuid("deleted_by").references(() => users.id),
  ...timestamps,
}, (t) => ({ tenantIdx: index("deleted_records_tenant_idx").on(t.tenantId, t.createdAt.desc()) }));
