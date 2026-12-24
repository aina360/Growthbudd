import { boolean, integer, jsonb, pgTable, text, timestamp, uuid, uniqueIndex, index } from "drizzle-orm/pg-core";
import { tenants } from "./tenants";
import { users } from "./users";

/**
 * MFD-defined custom field definitions (migration 0166). Each firm adds its own
 * extra fields on leads / clients; values live in the record's `custom_fields`
 * jsonb bag keyed by `key`.
 */
export const customFieldDefs = pgTable(
  "custom_field_defs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    entity: text("entity", { enum: ["lead", "investor"] }).notNull(),
    key: text("key").notNull(),
    label: text("label").notNull(),
    // `type` is a plain text column (no DB CHECK) — new types are additive and
    // need no migration. "family" is a lookup into Families; the stored value is the family code (else its name). `options` holds the choice list for select/radio/
    // multiselect, and the single currency code (e.g. ["INR"]) for currency.
    type: text("type", {
      enum: ["text", "textarea", "number", "currency", "date", "select", "radio", "multiselect", "checkbox", "email", "phone", "url", "family"],
    }).notNull(),
    options: jsonb("options").$type<string[]>(),
    required: boolean("required").notNull().default(false),
    // The heading the field sits under on the record page (migration 0331). Null = the default "Custom fields".
    section: text("section"),
    // Draw the value in the client's page header, beside the PAN (migration 0339). Clients only.
    showInHeader: boolean("show_in_header").notNull().default(false),
    // The global (Ctrl+K) search also matches this field's value (migration 0340).
    allowGlobalSearch: boolean("allow_global_search").notNull().default(false),
    // Shown only while another custom field of the entity holds one of these answers (migration 0405). Null = always.
    showWhen: jsonb("show_when").$type<{ field: string; in: string[] }>(),
    sortOrder: integer("sort_order").notNull().default(0),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    uq: uniqueIndex("custom_field_defs_uq").on(t.tenantId, t.entity, t.key),
    entityIdx: index("custom_field_defs_entity_idx").on(t.tenantId, t.entity, t.sortOrder),
  })
);
