/**
 * NSE MF Invest (NMF II) — what the CRM sent to NSE and what NSE said back
 * (migration 0354). Written only by src/lib/nse/.
 *
 *   nse_schemes   NSE's scheme master for the firm (its own AMC mapping)
 *   nse_mandates  NACH / eNACH mandates registered on NSE for a client
 *   nse_orders    purchase / redemption / switch orders and XSIP / STP / SWP
 *                 registrations, with the payment and the business-entry draft
 *   nse_ucc_registrations  registering a client on NSE (0356)
 *   nse_ucc_candidates     client codes read from NSE's client list, to link
 *                          to CRM clients in one pass (0357)
 *   nse_documents          signed forms sent to NSE — never the file (0363)
 *   nse_client_status      whether a client code can transact (0403)
 */

import { boolean, date, index, integer, jsonb, numeric, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { id, tenantId, timestamps } from "./_shared";
import { tenants } from "./tenants";
import { investors } from "./investors";
import { users } from "./users";
import type { SipRule } from "@/lib/nse/sip-rules";
import type { NseLifecycle } from "@/lib/nse/journey";
import type { ClientFacts } from "@/lib/nse/readiness-core";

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
    /** NSE's SIP rules for the scheme (0403) — dates, minimum, multiple, instalments. */
    sipRules: jsonb("sip_rules").$type<SipRule[] | null>(),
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

export type NseSipChanges = {
  /** A new instalment amount (XSIP_MOD); the client authorises it on NSE. */
  amount?: { from: number | null; to: number; at: string; remark: string | null };
  stepUp?: { amount: number; frequency: "semi-annual" | "annual"; startDate: string; endDate: string | null };
  topUp?: {
    amount: number;
    startDate: string;
    endDate: string;
    status: "registered" | "failed" | "unknown";
    remark: string | null;
    regId: string | null;
    link: string | null;
    at: string;
  };
  pause?: { from: string; at: string; remark: string | null };
};

export const NSE_ORDER_KINDS = ["purchase", "redemption", "xsip", "switch", "stp", "swp"] as const;
export type NseOrderKind = (typeof NSE_ORDER_KINDS)[number];
export const NSE_ORDER_STATUSES = ["submitting", "unknown", "rejected", "placed", "accepted", "invalid", "cancelled"] as const;
export type NseOrderStatus = (typeof NSE_ORDER_STATUSES)[number];
export const NSE_PAYMENT_STATUSES = ["requested", "pending", "paid", "failed"] as const;
export type NsePaymentStatus = (typeof NSE_PAYMENT_STATUSES)[number];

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
    /** Switch / STP: the scheme moved into. */
    toSchemeCode: text("to_scheme_code"),
    toSchemeName: text("to_scheme_name"),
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
    linkSentAt: timestamp("link_sent_at", { withTimezone: true }),
    /** When the one-off "not authorised" / "not paid" reminder events went out (0357). */
    authReminderAt: timestamp("auth_reminder_at", { withTimezone: true }),
    paymentReminderAt: timestamp("payment_reminder_at", { withTimezone: true }),
    paymentMode: text("payment_mode"),
    paymentStatus: text("payment_status", { enum: NSE_PAYMENT_STATUSES }),
    paymentRef: text("payment_ref"),
    paymentLink: text("payment_link"),
    paymentRemark: text("payment_remark"),
    paymentRequestedAt: timestamp("payment_requested_at", { withTimezone: true }),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    paymentToken: text("payment_token"),
    businessEntryId: uuid("business_entry_id"),
    /** Cart: NSE's basket for the purchases paid together (0363). */
    basketRef: text("basket_ref"),
    /** SIP pause: from when the next two instalments are skipped; null = running. */
    pausedFrom: date("paused_from"),
    /** SIP step-up (set at registration) and annual top-up, as sent and answered. */
    sipChanges: jsonb("sip_changes").$type<NseSipChanges>(),
    /** Who has authorised, the payment and any refund, from ORDER_LIFECYCLE (0403). */
    lifecycle: jsonb("lifecycle").$type<NseLifecycle | null>(),
    /** SIP instalments, as NSE's instalment-due report gives them. */
    nextDueDate: date("next_due_date"),
    instalmentsPaid: integer("instalments_paid"),
    amountPaid: numeric("amount_paid", { precision: 18, scale: 2 }),
    lastPaidDate: date("last_paid_date"),
    /** Units allotted (purchase / switch), from NSE's allotment statement. */
    allottedUnits: numeric("allotted_units", { precision: 18, scale: 4 }),
    allottedNav: numeric("allotted_nav", { precision: 18, scale: 4 }),
    allottedAmount: numeric("allotted_amount", { precision: 18, scale: 2 }),
    allottedOn: date("allotted_on"),
    allottedFolio: text("allotted_folio"),
    /** Redemption pay-out, from NSE's pay-out report. */
    payoutAmount: numeric("payout_amount", { precision: 18, scale: 2 }),
    payoutOn: date("payout_on"),
    payoutStatus: text("payout_status"),
    payoutMode: text("payout_mode"),
    trackedAt: timestamp("tracked_at", { withTimezone: true }),
    request: jsonb("request"),
    response: jsonb("response"),
    placedBy: uuid("placed_by").references(() => users.id, { onDelete: "set null" }),
    /** null = staff (placedBy); "client_login" = the client placed it themself (migration 0366). */
    placedVia: text("placed_via"),
    placedByClient: uuid("placed_by_client").references(() => investors.id, { onDelete: "set null" }),
    /** No EUIN: the client declared they acted without the firm's advice. */
    executionOnly: boolean("execution_only").notNull().default(false),
    placedAt: timestamp("placed_at", { withTimezone: true }),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => ({
    memberUidIdx: uniqueIndex("nse_orders_member_uid_idx").on(t.tenantId, t.memberUniqueId),
    investorIdx: index("nse_orders_investor_idx").on(t.tenantId, t.investorId, t.createdAt),
  })
);

export const NSE_UCC_REG_STATUSES = ["submitting", "unknown", "failed", "registered"] as const;

export const nseUccRegistrations = pgTable(
  "nse_ucc_registrations",
  {
    id,
    tenantId: tenantId.references(() => tenants.id),
    investorId: uuid("investor_id").references(() => investors.id, { onDelete: "set null" }),
    clientCode: text("client_code").notNull(),
    status: text("status", { enum: NSE_UCC_REG_STATUSES }).notNull().default("submitting"),
    remark: text("remark"),
    fatcaStatus: text("fatca_status", { enum: ["not_sent", "failed", "filed"] }),
    fatcaRemark: text("fatca_remark"),
    authLink: text("auth_link"),
    /** Account numbers masked before storing. */
    request: jsonb("request"),
    response: jsonb("response"),
    fatcaResponse: jsonb("fatca_response"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => ({
    investorIdx: index("nse_ucc_registrations_investor_idx").on(t.tenantId, t.investorId, t.createdAt),
  })
);

export const NSE_UCC_CANDIDATE_STATUSES = ["pending", "linked", "dismissed"] as const;

/** A client code from NSE's client list, waiting to be linked to a CRM client (0357). */
export const nseUccCandidates = pgTable(
  "nse_ucc_candidates",
  {
    id,
    tenantId: tenantId.references(() => tenants.id),
    clientCode: text("client_code").notNull(),
    pan: text("pan"),
    name: text("name"),
    taxStatus: text("tax_status"),
    holding: text("holding"),
    clientType: text("client_type"),
    seenWeek: date("seen_week"),
    status: text("status", { enum: NSE_UCC_CANDIDATE_STATUSES }).notNull().default("pending"),
    investorId: uuid("investor_id").references(() => investors.id, { onDelete: "set null" }),
    linkedBy: uuid("linked_by").references(() => users.id, { onDelete: "set null" }),
    linkedAt: timestamp("linked_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => ({
    codeUq: uniqueIndex("nse_ucc_candidates_code_uq").on(t.tenantId, t.clientCode),
    panIdx: index("nse_ucc_candidates_pan_idx").on(t.tenantId, t.pan),
  })
);

export const NSE_DOCUMENT_KINDS = ["mandate", "fatca", "aof", "cheque"] as const;
export type NseDocumentKind = (typeof NSE_DOCUMENT_KINDS)[number];

/** A signed form sent to NSE (0363). The file is never kept, nor an account number. */
export const nseDocuments = pgTable(
  "nse_documents",
  {
    id,
    tenantId: tenantId.references(() => tenants.id),
    investorId: uuid("investor_id").references(() => investors.id, { onDelete: "set null" }),
    clientCode: text("client_code").notNull(),
    kind: text("kind", { enum: NSE_DOCUMENT_KINDS }).notNull(),
    reference: text("reference"),
    fileName: text("file_name").notNull(),
    fileSize: integer("file_size"),
    status: text("status", { enum: ["uploaded", "failed"] }).notNull(),
    remark: text("remark"),
    uploadedBy: uuid("uploaded_by").references(() => users.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => ({
    investorIdx: index("nse_documents_investor_idx").on(t.tenantId, t.investorId, t.createdAt),
  })
);
/** Whether a client code can transact on NSE (0403) — account numbers masked. */
export const nseClientStatus = pgTable(
  "nse_client_status",
  {
    id,
    tenantId: tenantId.references(() => tenants.id),
    clientCode: text("client_code").notNull(),
    investorId: uuid("investor_id").references(() => investors.id, { onDelete: "set null" }),
    uccStatus: text("ucc_status"),
    facts: jsonb("facts").$type<ClientFacts>().notNull(),
    checkedAt: timestamp("checked_at", { withTimezone: true }).notNull().defaultNow(),
    ...timestamps,
  },
  (t) => ({
    codeUq: uniqueIndex("nse_client_status_code_uq").on(t.tenantId, t.clientCode),
    investorIdx: index("nse_client_status_investor_idx").on(t.tenantId, t.investorId),
  })
);
