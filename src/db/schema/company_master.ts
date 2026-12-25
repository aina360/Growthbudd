/**
 * Company Master (migration 0411) — the outside companies a firm works with
 * (mutual funds, insurance companies, banks, others) and the people at each.
 * Only a firm with the `companyMaster` feature flag can reach it.
 */

import { date, index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { id, tenantId, timestamps } from "./_shared";
import { tenants } from "./tenants";
import { users } from "./users";

export const companyMaster = pgTable("company_master", {
  id,
  tenantId: tenantId.references(() => tenants.id),
  companyType: text("company_type", { enum: ["amc", "insurance", "bank", "other"] }).notNull(),
  name: text("name").notNull(),
  status: text("status", { enum: ["active", "inactive"] }).notNull().default("active"),
  /** The firm's own code with this company. */
  ourCode: text("our_code"),
  associatedSince: date("associated_since"),
  phone: text("phone"),
  email: text("email"),
  website: text("website"),
  address: text("address"),
  city: text("city"),
  remarks: text("remarks"),
  createdBy: uuid("created_by").references(() => users.id),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  ...timestamps,
});

export const companyContacts = pgTable(
  "company_contacts",
  {
    id,
    tenantId: tenantId.references(() => tenants.id),
    /** The company they are at now. */
    companyId: uuid("company_id").notNull().references(() => companyMaster.id),
    name: text("name").notNull(),
    designation: text("designation"),
    mobile: text("mobile"),
    email: text("email"),
    branch: text("branch"),
    department: text("department"),
    joinedOn: date("joined_on"),
    createdBy: uuid("created_by").references(() => users.id),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => ({
    companyIdx: index("company_contacts_company_idx").on(t.tenantId, t.companyId),
  }),
);

export const companyContactMoves = pgTable(
  "company_contact_moves",
  {
    id,
    tenantId: tenantId.references(() => tenants.id),
    contactId: uuid("contact_id").notNull().references(() => companyContacts.id, { onDelete: "cascade" }),
    /** The company they left. */
    companyId: uuid("company_id").notNull().references(() => companyMaster.id),
    designation: text("designation"),
    branch: text("branch"),
    department: text("department"),
    mobile: text("mobile"),
    email: text("email"),
    fromDate: date("from_date"),
    toDate: date("to_date").notNull(),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    contactIdx: index("company_contact_moves_contact_idx").on(t.tenantId, t.contactId),
    companyIdx: index("company_contact_moves_company_idx").on(t.tenantId, t.companyId),
  }),
);

export const companyContactNotes = pgTable(
  "company_contact_notes",
  {
    id,
    tenantId: tenantId.references(() => tenants.id),
    contactId: uuid("contact_id").notNull().references(() => companyContacts.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    contactIdx: index("company_contact_notes_contact_idx").on(t.tenantId, t.contactId, t.createdAt),
  }),
);
