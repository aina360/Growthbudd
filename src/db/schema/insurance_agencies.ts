/**
 * Agency Master (migration 0352): the insurance agencies a firm places business
 * through. A policy keeps its own copy of the chosen agency's details.
 */
import { boolean, pgTable, text, uuid } from "drizzle-orm/pg-core";
import { id, tenantId, timestamps } from "./_shared";
import { tenants } from "./tenants";
import { users } from "./users";

export const insuranceAgencies = pgTable("insurance_agencies", {
  id,
  tenantId: tenantId.references(() => tenants.id),
  agencyCode: text("agency_code"),
  agencyName: text("agency_name").notNull(),
  insurer: text("insurer"),
  /** Type of Company: "life" | "general" | "fixed_deposits" | "both"
   *  (lib/agencies/entry.ts); null = not said. */
  segment: text("segment"),
  contactNo: text("contact_no"),
  email: text("email"),
  isActive: boolean("is_active").notNull().default(true),
  remarks: text("remarks"),
  createdBy: uuid("created_by").references(() => users.id),
  ...timestamps,
});

export type InsuranceAgency = typeof insuranceAgencies.$inferSelect;
