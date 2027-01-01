/** From an approved quote to the policy (migration 0462; lib/insurance/issuance). */

import { date, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { id, tenantId, timestamps } from "./_shared";
import { clientOpportunities } from "./opportunities";
import { tenants } from "./tenants";
import { users } from "./users";
import type { LetterheadSettings } from "@/lib/insurance/pdf/letterhead";

/** A quotation as it stood when it was replaced, or turned down by the client. */
export const insuranceQuotationVersions = pgTable("insurance_quotation_versions", {
  id,
  tenantId: tenantId.references(() => tenants.id),
  opportunityId: uuid("opportunity_id").notNull().references(() => clientOpportunities.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  /** rejected: still the current version, until it is revised or reopened. */
  status: text("status", { enum: ["superseded", "rejected"] }).notNull(),
  quotes: jsonb("quotes").$type<Array<{ insurer: string; plan: string | null; premium: number | null; sumInsured: number | null; recommended: boolean }>>().notNull().default([]),
  sharedOn: date("shared_on"),
  validTill: date("valid_till"),
  reason: text("reason"),
  createdBy: uuid("created_by").references(() => users.id),
  ...timestamps,
}, (t) => ({ unique: uniqueIndex("insurance_quotation_versions_unique").on(t.tenantId, t.opportunityId, t.version) }));

/** The private form the client fills: one live one per opportunity. */
export const insuranceClientForms = pgTable("insurance_client_forms", {
  id,
  tenantId: tenantId.references(() => tenants.id),
  opportunityId: uuid("opportunity_id").notNull().references(() => clientOpportunities.id, { onDelete: "cascade" }),
  formKey: text("form_key").notNull(),
  status: text("status", { enum: ["ready", "sent", "opened", "submitted", "reviewed", "cancelled"] }).notNull().default("ready"),
  /** The link's token is found by its hash; the encrypted copy lets the same link be shared again. */
  tokenHash: text("token_hash").notNull(),
  tokenEnc: text("token_enc").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  sentAt: timestamp("sent_at", { withTimezone: true }),
  sentTo: text("sent_to"),
  openedAt: timestamp("opened_at", { withTimezone: true }),
  submittedAt: timestamp("submitted_at", { withTimezone: true }),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  reviewedBy: uuid("reviewed_by").references(() => users.id),
  /** Never a full Aadhaar number. */
  answers: jsonb("answers").$type<Record<string, unknown>>().notNull().default({}),
  /** Answers that differ from the client's record, for a person to settle. */
  conflicts: jsonb("conflicts").$type<Array<{ map: string; label: string; onFile: string; answer: string }>>().notNull().default([]),
  /** Documents of the client (compliance_documents) that came with it. */
  files: jsonb("files").$type<Array<{ k: string; id: string; name: string; label: string }>>().notNull().default([]),
  remindedAt: timestamp("reminded_at", { withTimezone: true }),
  createdBy: uuid("created_by").references(() => users.id),
  ...timestamps,
});

export const insuranceIssuance = pgTable("insurance_issuance", {
  opportunityId: uuid("opportunity_id").primaryKey().references(() => clientOpportunities.id, { onDelete: "cascade" }),
  tenantId: tenantId.references(() => tenants.id),
  /** The steps and the log (Process in lib/insurance/issuance/core.ts). */
  process: jsonb("process").$type<Record<string, unknown>>().notNull().default({}),
  /** What it waits for, as last worked out, for the list and the reminders. */
  nextStep: text("next_step").notNull().default(""),
  waitingOn: text("waiting_on", { enum: ["us", "insurer", "client", ""] }).notNull().default(""),
  waitingSince: timestamp("waiting_since", { withTimezone: true }),
  alerts: jsonb("alerts").$type<Record<string, string>>().notNull().default({}),
  /** The client's link to check the proposal. */
  confirmHash: text("confirm_hash"),
  confirmExpiresAt: timestamp("confirm_expires_at", { withTimezone: true }),
  ...timestamps,
});

/** One row per firm. */
export const insuranceIssuanceSettings = pgTable("insurance_issuance_settings", {
  tenantId: uuid("tenant_id").primaryKey().references(() => tenants.id, { onDelete: "cascade" }),
  /** On from this time (never for a quote approved before it); null = off. */
  autoFormSince: timestamp("auto_form_since", { withTimezone: true }),
  autoInsurerSince: timestamp("auto_insurer_since", { withTimezone: true }),
  /** One reminder to the client when the form is still empty after three days (migration 0484). */
  autoRemindSince: timestamp("auto_remind_since", { withTimezone: true }),
  linkDays: integer("link_days").notNull().default(30),
  /** The firm's changes to the forms (FormChanges in lib/insurance/issuance/forms.ts). */
  forms: jsonb("forms").$type<Record<string, unknown>>().notNull().default({}),
  /** Name, address, logo, contacts and notes insurance goes out under: its PDFs, forms and mails (migrations 0475, 0476; lib/insurance/brand.ts). */
  letterhead: jsonb("letterhead").$type<LetterheadSettings>().notNull().default({}),
  updatedBy: uuid("updated_by").references(() => users.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
