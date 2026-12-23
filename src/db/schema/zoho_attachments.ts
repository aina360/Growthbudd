import { sql } from "drizzle-orm";
import { bigint, boolean, date, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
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

/**
 * A faithful, read-only copy of Zoho records pulled through the API (migration 0399,
 * FinFreedom33 2026-12-23). The preview and the load read from here; what Aina has no
 * screen for stays on file, linked to its client. Logic: lib/imports/zoho/ff33/.
 */
export const zohoRecords = pgTable(
  "zoho_records",
  {
    id,
    tenantId: tenantId.references(() => tenants.id),
    module: text("module").notNull(),
    zohoId: text("zoho_id").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
    clientZohoId: text("client_zoho_id"),
    leadZohoId: text("lead_zoho_id"),
    zohoModifiedAt: timestamp("zoho_modified_at", { withTimezone: true }),
    pulledAt: timestamp("pulled_at", { withTimezone: true }).defaultNow().notNull(),
    loadedAt: timestamp("loaded_at", { withTimezone: true }),
    loadNote: text("load_note"),
    ...timestamps,
  },
  (t) => ({
    unique: uniqueIndex("zoho_records_unique").on(t.tenantId, t.module, t.zohoId),
    clientIdx: index("zoho_records_client_idx").on(t.tenantId, t.clientZohoId),
    leadIdx: index("zoho_records_lead_idx").on(t.tenantId, t.leadZohoId),
    loadIdx: index("zoho_records_load_idx").on(t.tenantId, t.module, t.loadedAt),
  })
);

/** One per (firm, module): where the API pull stopped, so it resumes (migration 0399). */
export const zohoPullJobs = pgTable(
  "zoho_pull_jobs",
  {
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    module: text("module").notNull(),
    /** idle · running · paused · done */
    state: text("state").notNull().default("idle"),
    fieldGroup: integer("field_group").notNull().default(0),
    pageToken: text("page_token"),
    pageNo: integer("page_no").notNull().default(0),
    pulled: integer("pulled").notNull().default(0),
    calls: integer("calls").notNull().default(0),
    lastFullPullAt: timestamp("last_full_pull_at", { withTimezone: true }),
    currentStartedAt: timestamp("current_started_at", { withTimezone: true }),
    lastError: text("last_error"),
    lastRunAt: timestamp("last_run_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => ({ pk: primaryKey({ columns: [t.tenantId, t.module] }) })
);

/** A Zoho preview / load run by the worker, with its progress and result (migration 0400). */
export const zohoLoadJobs = pgTable(
  "zoho_load_jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    module: text("module").notNull(),
    dryRun: boolean("dry_run").notNull(),
    unmatchedToMe: boolean("unmatched_to_me").notNull().default(false),
    /** queued · running · done · failed */
    state: text("state").notNull().default("queued"),
    stage: text("stage"),
    requestedBy: uuid("requested_by"),
    actorBranchId: uuid("actor_branch_id"),
    actorRoles: text("actor_roles").array().notNull().default(sql`'{}'`),
    result: jsonb("result").$type<Record<string, unknown>>(),
    error: text("error"),
    queuedAt: timestamp("queued_at", { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    heartbeatAt: timestamp("heartbeat_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => ({
    latestIdx: index("zoho_load_jobs_latest_idx").on(t.tenantId, t.module, t.dryRun, t.createdAt),
  })
);
