/** Quotes asked from insurers on an insurance opportunity (migration 0438; lib/insurance/rfq). */

import { sql } from "drizzle-orm";
import { boolean, date, jsonb, numeric, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { id, tenantId, timestamps } from "./_shared";
import { clientOpportunities } from "./opportunities";
import { tenants } from "./tenants";
import { users } from "./users";

export const insuranceRfqs = pgTable("insurance_rfqs", {
  id,
  tenantId: tenantId.references(() => tenants.id),
  opportunityId: uuid("opportunity_id").notNull().references(() => clientOpportunities.id, { onDelete: "cascade" }),
  rfqNo: text("rfq_no").notNull(),
  policyType: text("policy_type").notNull(),
  nature: text("nature", { enum: ["new", "renewal", "port"] }).notNull().default("new"),
  sumInsured: numeric("sum_insured", { precision: 18, scale: 2 }),
  details: jsonb("details").$type<Record<string, string>>().notNull().default({}),
  covers: text("covers").array().notNull().default(sql`'{}'::text[]`),
  notes: text("notes"),
  replyBy: date("reply_by"),
  sharedAt: timestamp("shared_at", { withTimezone: true }),
  createdBy: uuid("created_by").references(() => users.id),
  ...timestamps,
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
    ...timestamps,
});

export type InsuranceRfq = typeof insuranceRfqs.$inferSelect;
export type InsuranceRfqQuote = typeof insuranceRfqQuotes.$inferSelect;
