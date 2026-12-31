/** How far a claim has come, and what each insurer needs from us (migration 0449; lib/insurance/claim-process). */

import { boolean, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { id, tenantId, timestamps } from "./_shared";
import { insuranceClaims } from "./insurance_claims";
import { tenants } from "./tenants";
import { users } from "./users";

export const insuranceClaimProcess = pgTable("insurance_claim_process", {
  claimId: uuid("claim_id").primaryKey().references(() => insuranceClaims.id, { onDelete: "cascade" }),
  tenantId: tenantId.references(() => tenants.id),
  route: text("route", { enum: ["cashless", "reimbursement", "pre_post"] }).notNull(),
  /** Steps, papers, queries, bills and the log (Process in lib/insurance/claim-process/core.ts). */
  process: jsonb("process").$type<Record<string, unknown>>().notNull().default({}),
  /** Whose turn it is and until when, as last worked out, for the list and the reminders. */
  waitingOn: text("waiting_on", { enum: ["us", "insurer", "client", ""] }).notNull().default(""),
  clockKind: text("clock_kind").notNull().default(""),
  clockSince: timestamp("clock_since", { withTimezone: true }),
  clockDue: timestamp("clock_due", { withTimezone: true }),
  /** The due time each reminder last went out for. */
  alerts: jsonb("alerts").$type<Record<string, string>>().notNull().default({}),
  ...timestamps,
});

/** One row per firm: its reply times and who may check a file before it goes. */
export const insuranceClaimSettings = pgTable("insurance_claim_settings", {
  tenantId: uuid("tenant_id").primaryKey().references(() => tenants.id, { onDelete: "cascade" }),
  times: jsonb("times").$type<Record<string, number>>().notNull().default({}),
  needCheck: boolean("need_check").notNull().default(true),
  /** Besides the owner. */
  checkers: uuid("checkers").array().notNull().default(sql`'{}'::uuid[]`),
  updatedBy: uuid("updated_by").references(() => users.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const insuranceClaimInsurers = pgTable("insurance_claim_insurers", {
  id,
  tenantId: tenantId.references(() => tenants.id),
  insurer: text("insurer").notNull(),
  /** The part of the name that identifies it (insurerKey). */
  insurerKey: text("insurer_key").notNull(),
  /** One or more, separated by commas. */
  claimEmail: text("claim_email"),
  phone: text("phone"),
  times: jsonb("times").$type<Record<string, number>>().notNull().default({}),
  /** Its blank claim form. */
  formName: text("form_name"),
  formKey: text("form_key"),
  formType: text("form_type"),
  ...timestamps,
}, (t) => ({ one: uniqueIndex("insurance_claim_insurers_unique").on(t.tenantId, t.insurerKey) }));
