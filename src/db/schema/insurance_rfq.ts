/** Quotes asked from insurers on an insurance opportunity (migrations 0443, 0444, 0452, 0468; lib/insurance/rfq). */

import { sql } from "drizzle-orm";
import { boolean, date, integer, jsonb, numeric, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { id, tenantId, timestamps } from "./_shared";
import { complianceDocuments } from "./compliance";
import { insurancePolicies } from "./insurance";
import { clientOpportunities } from "./opportunities";
import { tenants } from "./tenants";
import { users } from "./users";
import type { PdfProfile } from "@/lib/insurance/rfq/pdf/profile-core";

export const insuranceRfqs = pgTable("insurance_rfqs", {
  id,
  tenantId: tenantId.references(() => tenants.id),
  opportunityId: uuid("opportunity_id").notNull().references(() => clientOpportunities.id, { onDelete: "cascade" }),
  rfqNo: text("rfq_no").notNull(),
  policyType: text("policy_type").notNull(),
  nature: text("nature", { enum: ["new", "renewal", "port", "endorsement"] }).notNull().default("new"),
  sumInsured: numeric("sum_insured", { precision: 18, scale: 2 }),
  details: jsonb("details").$type<Record<string, string>>().notNull().default({}),
  covers: text("covers").array().notNull().default(sql`'{}'::text[]`),
  notes: text("notes"),
  replyBy: date("reply_by"),
  sharedAt: timestamp("shared_at", { withTimezone: true }),
  createdBy: uuid("created_by").references(() => users.id),
  /** The policy this renews, the due date it was raised for, and the policy that took over. */
  renewalOf: uuid("renewal_of").references(() => insurancePolicies.id, { onDelete: "set null" }),
  renewalDueOn: date("renewal_due_on"),
  renewedPolicyId: uuid("renewed_policy_id").references(() => insurancePolicies.id, { onDelete: "set null" }),
  /** The comparison is due to the client. */
  quoteDueOn: date("quote_due_on"),
  validTill: date("valid_till"),
  alerts: jsonb("alerts").$type<Record<string, string>>().notNull().default({}),
  /** Rows of the form's tables, by table key (lib/insurance/rfq/form.ts). */
  schedules: jsonb("schedules").$type<Record<string, Array<Record<string, string>>>>().notNull().default({}),
  priority: text("priority", { enum: ["high", "medium", "low"] }).notNull().default("medium"),
  /** For the team only; `notes` is what the insurer reads. */
  internalNotes: text("internal_notes"),
  files: jsonb("files").$type<Array<{ slot: string; documentId: string; name: string }>>().notNull().default([]),
  listInsurers: boolean("list_insurers").notNull().default(false),
  paymentLink: text("payment_link"),
  /** Where an imported request came from ("wca:95"). */
  sourceRef: text("source_ref"),
  /** Typed in as a quotation (QT-…), with no request to the insurers: not on the RFQ page. */
  direct: boolean("direct").notNull().default(false),
  /** What is quoted, on a direct quotation; and what we tell the client with the comparison. */
  plan: text("plan"),
  clientNote: text("client_note"),
  ...timestamps,
});

/** One row per firm: raise a renewal RFQ this many days before expiry (0 = off). */
export const insuranceRfqSettings = pgTable("insurance_rfq_settings", {
  tenantId: uuid("tenant_id").primaryKey().references(() => tenants.id, { onDelete: "cascade" }),
  renewalDays: integer("renewal_days").notNull().default(0),
  lastRunAt: timestamp("last_run_at", { withTimezone: true }),
  /** What the PDFs print, where it differs from the firm's own details (lib/insurance/rfq/pdf/profile.ts). */
  pdfProfile: jsonb("pdf_profile").$type<PdfProfile>(),
  updatedBy: uuid("updated_by").references(() => users.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const insuranceRfqQuotes = pgTable("insurance_rfq_quotes", {
  id,
  tenantId: tenantId.references(() => tenants.id),
  rfqId: uuid("rfq_id").notNull().references(() => insuranceRfqs.id, { onDelete: "cascade" }),
  insurer: text("insurer").notNull(),
  email: text("email"),
  status: text("status", { enum: ["awaited", "quoted", "declined"] }).notNull().default("awaited"),
  askedAt: timestamp("asked_at", { withTimezone: true }),
  askedByMail: boolean("asked_by_mail").notNull().default(false),
  repliedAt: timestamp("replied_at", { withTimezone: true }),
  plan: text("plan"),
  sumInsured: numeric("sum_insured", { precision: 18, scale: 2 }),
  netPremium: numeric("net_premium", { precision: 16, scale: 2 }),
  gst: numeric("gst", { precision: 16, scale: 2 }),
  premium: numeric("premium", { precision: 16, scale: 2 }),
  covers: text("covers").array().notNull().default(sql`'{}'::text[]`),
  notes: text("notes"),
  declineReason: text("decline_reason"),
  recommended: boolean("recommended").notNull().default(false),
  /** Goes to the client. Off for a reply left out of the quotation. */
  offered: boolean("offered").notNull().default(true),
  /** IDV, own damage, room rent and the like (form.ts QUOTE_TERMS). */
  terms: jsonb("terms").$type<Record<string, string>>().notNull().default({}),
  /** The insurer's own quotation. */
  documentId: uuid("document_id").references(() => complianceDocuments.id, { onDelete: "set null" }),
  documentName: text("document_name"),
  ...timestamps,
});

export type InsuranceRfq = typeof insuranceRfqs.$inferSelect;
export type InsuranceRfqQuote = typeof insuranceRfqQuotes.$inferSelect;
