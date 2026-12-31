import { index, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { id, tenantId } from "./_shared";
import { tenants } from "./tenants";
import { users } from "./users";

/** Which insurance mails and alerts are on, and since when (migration 0451; lib/insurance/mails). No row = off. */
export const insuranceMailSwitches = pgTable(
  "insurance_mail_switches",
  {
    tenantId: tenantId.references(() => tenants.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    onSince: timestamp("on_since", { withTimezone: true }),
    changedBy: uuid("changed_by").references(() => users.id),
    changedAt: timestamp("changed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.tenantId, t.key] }) })
);

export const insuranceMailSettings = pgTable("insurance_mail_settings", {
  tenantId: uuid("tenant_id").primaryKey().references(() => tenants.id, { onDelete: "cascade" }),
  /** Whose mailbox each line's mails leave from; null is the policy's own person. */
  personalSender: uuid("personal_sender").references(() => users.id, { onDelete: "set null" }),
  commercialSender: uuid("commercial_sender").references(() => users.id, { onDelete: "set null" }),
  copyTo: text("copy_to"),
  updatedBy: uuid("updated_by").references(() => users.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** One row per mail or alert, written before it goes, so none can go twice. */
export const insuranceMailLog = pgTable(
  "insurance_mail_log",
  {
    id,
    tenantId: tenantId.references(() => tenants.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    entityType: text("entity_type", { enum: ["policy", "claim", "quote", "opportunity"] }).notNull(),
    entityId: uuid("entity_id").notNull(),
    stamp: text("stamp").notNull().default(""),
    status: text("status", { enum: ["sending", "sent", "skipped", "failed"] }).notNull().default("sending"),
    reason: text("reason"),
    communicationId: uuid("communication_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    once: uniqueIndex("insurance_mail_log_once").on(t.tenantId, t.key, t.entityId, t.stamp),
    recent: index("insurance_mail_log_recent").on(t.tenantId, t.createdAt),
  })
);
