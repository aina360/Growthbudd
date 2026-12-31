/**
 * Insurance commission per policy (migration 0447): payin from the insurer,
 * payout to an associate or agency, and the agreed rates they are made from.
 * The rules are in lib/insurance/commission. The receipts list other firms use
 * is insurance_commission_entries.
 */
import { boolean, date, integer, numeric, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { id, tenantId, timestamps } from "./_shared";
import { insurancePolicies } from "./insurance";
import { tenants } from "./tenants";
import { users } from "./users";

const money = (name: string) => numeric(name, { precision: 16, scale: 2 });

export const insuranceCommissions = pgTable("insurance_commissions", {
  id,
  tenantId: tenantId.references(() => tenants.id),
  kind: text("kind", { enum: ["payin", "payout"] }).notNull(),
  status: text("status", { enum: ["pending", "received", "paid", "cancelled"] }).notNull().default("pending"),
  policyId: uuid("policy_id").references(() => insurancePolicies.id, { onDelete: "set null" }),
  policyNumber: text("policy_number"),
  insurer: text("insurer"),
  party: text("party"),
  basePremium: money("base_premium").notNull().default("0"),
  rate: numeric("rate", { precision: 7, scale: 4 }).notNull().default("0"),
  amount: money("amount").notNull().default("0"),
  receivedAmount: money("received_amount"),
  gstAmount: money("gst_amount").notNull().default("0"),
  tdsAmount: money("tds_amount").notNull().default("0"),
  entryDate: date("entry_date").notNull(),
  dueOn: date("due_on"),
  settledOn: date("settled_on"),
  reference: text("reference"),
  statementRef: text("statement_ref"),
  commissionFor: text("commission_for"),
  periodLabel: text("period_label"),
  remarks: text("remarks"),
  autoMade: boolean("auto_made").notNull().default(false),
  termStart: date("term_start"),
  isClawback: boolean("is_clawback").notNull().default(false),
  cancelledWithPolicy: boolean("cancelled_with_policy").notNull().default(false),
  overdueAlertedAt: timestamp("overdue_alerted_at", { withTimezone: true }),
  createdBy: uuid("created_by").references(() => users.id),
  ...timestamps,
});

export const insuranceCommissionRates = pgTable("insurance_commission_rates", {
  id,
  tenantId: tenantId.references(() => tenants.id),
  kind: text("kind", { enum: ["payin", "payout"] }).notNull(),
  insurer: text("insurer"),
  product: text("product"),
  party: text("party"),
  nature: text("nature", { enum: ["new", "renewal"] }),
  rate: numeric("rate", { precision: 7, scale: 4 }).notNull(),
  onOd: boolean("on_od").notNull().default(false),
  dueDays: integer("due_days").notNull().default(30),
  createdBy: uuid("created_by").references(() => users.id),
  ...timestamps,
});

export type InsuranceCommission = typeof insuranceCommissions.$inferSelect;
export type InsuranceCommissionRate = typeof insuranceCommissionRates.$inferSelect;
