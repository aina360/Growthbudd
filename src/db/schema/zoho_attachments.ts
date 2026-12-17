import { bigint, date, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { id, tenantId, timestamps } from "./_shared";
import { tenants } from "./tenants";

/**
 * Zoho CRM attachments copied into Aina (migration 0372, We Care 2026-12-17).
 * One row per Zoho attachment — where it hangs in Zoho, where it was filed in
 * Aina, how the copy went. Logic: lib/imports/zoho/attachments/.
 */
export const zohoAttachments = pgTable(
  "zoho_attachments",
  {
    id,
    tenantId: tenantId.references(() => tenants.id),
    zohoId: text("zoho_id").notNull(),
    parentZohoId: text("parent_zoho_id").notNull(),
    /** The Zoho module of the parent record; "?" when no module holds it. */
    parentModule: text("parent_module"),
    fileName: text("file_name").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }),
    zohoCreatedAt: timestamp("zoho_created_at", { withTimezone: true }),
    zohoOwner: text("zoho_owner"),
    /** pending · done · skipped · failed */
    status: text("status").notNull().default("pending"),
    reason: text("reason"),
    /** investor · lead · task */
    targetType: text("target_type"),
    targetId: uuid("target_id"),
    label: text("label"),
    storageKey: text("storage_key"),
    attempts: integer("attempts").notNull().default(0),
    ...timestamps,
  },
  (t) => ({
    unique: uniqueIndex("zoho_attachments_unique").on(t.tenantId, t.zohoId),
    statusIdx: index("zoho_attachments_status_idx").on(t.tenantId, t.status, t.parentModule),
    parentIdx: index("zoho_attachments_parent_idx").on(t.tenantId, t.parentZohoId),
    targetIdx: index("zoho_attachments_target_idx").on(t.tenantId, t.targetType, t.targetId),
  })
);

/** One per firm: the background copy's state and its daily Zoho call budget. */
export const zohoAttachmentJobs = pgTable("zoho_attachment_jobs", {
  tenantId: uuid("tenant_id").primaryKey().references(() => tenants.id),
  /** idle · running · paused · done */
  state: text("state").notNull().default("idle"),
  dailyLimit: integer("daily_limit").notNull().default(20000),
  callsDay: date("calls_day"),
  callsUsed: integer("calls_used").notNull().default(0),
  catalogueCursor: text("catalogue_cursor"),
  cataloguedAt: timestamp("catalogued_at", { withTimezone: true }),
  lastError: text("last_error"),
  lastRunAt: timestamp("last_run_at", { withTimezone: true }),
  startedBy: uuid("started_by"),
  ...timestamps,
});
