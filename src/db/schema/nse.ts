/**
 * NSE MF Invest (NMF II) — what the CRM sent to NSE and what NSE said back
 * (migration 0354). Written only by src/lib/nse/.
 *
 *   nse_schemes   NSE's scheme master for the firm (its own AMC mapping)
 *   nse_mandates  NACH / eNACH mandates registered on NSE for a client
 *   nse_orders    purchase / redemption orders and XSIP registrations
 */

import { boolean, date, index, integer, jsonb, numeric, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { id, tenantId, timestamps } from "./_shared";
import { tenants } from "./tenants";
import { investors } from "./investors";
import { users } from "./users";

export const nseSchemes = pgTable(
  "nse_schemes",
  {
    id,
    tenantId: tenantId.references(() => tenants.id),
    schemeCode: text("scheme_code").notNull(),
    schemeName: text("scheme_name").notNull(),
    amcCode: text("amc_code"),
    isin: text("isin"),
    purchaseAllowed: boolean("purchase_allowed").notNull().default(true),
    redemptionAllowed: boolean("redemption_allowed").notNull().default(true),
    sipAllowed: boolean("sip_allowed").notNull().default(false),
    minPurchase: numeric("min_purchase", { precision: 18, scale: 2 }),
    additionalMinPurchase: numeric("additional_min_purchase", { precision: 18, scale: 2 }),
    maxPurchase: numeric("max_purchase", { precision: 18, scale: 2 }),
    purchaseMultiple: numeric("purchase_multiple", { precision: 18, scale: 2 }),
    raw: jsonb("raw").$type<Record<string, string>>().notNull().default({}),
    ...timestamps,
  },
  (t) => ({
    codeIdx: uniqueIndex("nse_schemes_code_idx").on(t.tenantId, t.schemeCode),
    isinIdx: index("nse_schemes_isin_idx").on(t.tenantId, t.isin),
  })
);

export const NSE_MANDATE_STATUSES = ["submitting", "unknown", "failed", "pending", "approved", "rejected", "cancelled"] as const;
export type NseMandateStatus = (typeof NSE_MANDATE_STATUSES)[number];

export const nseMandates = pgTable(
  "nse_mandates",
  {
    id,
    tenantId: tenantId.references(() => tenants.id),
    investorId: uuid("investor_id").references(() => investors.id, { onDelete: "set null" }),
    clientCode: text("client_code").notNull(),
    memberMandateNo: text("member_mandate_no").notNull(),
    mandateId: text("mandate_id"),
    mandateType: text("mandate_type", { enum: ["X", "E"] }).notNull(),
    amount: numeric("amount", { precision: 18, scale: 2 }).notNull(),
    accountMasked: text("account_masked"),
    accountType: text("account_type"),
    ifsc: text("ifsc"),
    bankName: text("bank_name"),
    startDate: date("start_date"),
    endDate: date("end_date"),
    status: text("status", { enum: NSE_MANDATE_STATUSES }).notNull().default("submitting"),
    exchangeStatus: text("exchange_status"),
    umrn: text("umrn"),
    remark: text("remark"),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => ({
    memberNoIdx: uniqueIndex("nse_mandates_member_no_idx").on(t.tenantId, t.memberMandateNo),
    investorIdx: index("nse_mandates_investor_idx").on(t.tenantId, t.investorId),
  })
);

export const NSE_ORDER_KINDS = ["purchase", "redemption", "xsip"] as const;
export type NseOrderKind = (typeof NSE_ORDER_KINDS)[number];
export const NSE_ORDER_STATUSES = ["submitting", "unknown", "rejected", "placed", "accepted", "invalid", "cancelled"] as const;
export type NseOrderStatus = (typeof NSE_ORDER_STATUSES)[number];

export const nseOrders = pgTable(
  "nse_orders",
  {
    id,
    tenantId: tenantId.references(() => tenants.id),
    investorId: uuid("investor_id").references(() => investors.id, { onDelete: "set null" }),
    kind: text("kind", { enum: NSE_ORDER_KINDS }).notNull(),
    clientCode: text("client_code").notNull(),
    schemeCode: text("scheme_code"),
    schemeName: text("scheme_name"),
    amcCode: text("amc_code"),
    buySellType: text("buy_sell_type"),
    amount: numeric("amount", { precision: 18, scale: 2 }),
    units: numeric("units", { precision: 18, scale: 3 }),
    allUnits: boolean("all_units").notNull().default(false),
    folioNo: text("folio_no"),
    dematPhysical: text("demat_physical").notNull().default("P"),
    frequency: text("frequency"),
    startDate: date("start_date"),
    installments: integer("installments"),
    mandateId: text("mandate_id"),
    firstOrderToday: boolean("first_order_today").notNull().default(false),
    euin: text("euin"),
    memberUniqueId: text("member_unique_id").notNull(),
    exchangeRef: text("exchange_ref"),
    status: text("status", { enum: NSE_ORDER_STATUSES }).notNull().default("submitting"),
    exchangeStatus: text("exchange_status"),
    exchangeRemark: text("exchange_remark"),
    error: text("error"),
    authLink: text("auth_link"),
    request: jsonb("request"),
    response: jsonb("response"),
    placedBy: uuid("placed_by").references(() => users.id, { onDelete: "set null" }),
    placedAt: timestamp("placed_at", { withTimezone: true }),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => ({
    memberUidIdx: uniqueIndex("nse_orders_member_uid_idx").on(t.tenantId, t.memberUniqueId),
    investorIdx: index("nse_orders_investor_idx").on(t.tenantId, t.investorId, t.createdAt),
  })
);
