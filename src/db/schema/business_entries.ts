/**
 * Business Closing Entries — a manual ledger of business booked with a client
 * across product types (Mutual Fund / PMS / AIF / SIF / …). Each entry is a
 * header + a sub-form of scheme line items (Zoho-style), every line with its own
 * amount, transaction type (SIP/Lumpsum/Switch/STP/SWP/…) and asset class.
 *
 * Powers: client confirmation emails, the business dashboard, and the
 * "Liquid-for-switching" report (how much each client has parked in liquid,
 * ready to deploy into equity on a market dip).
 */

import { boolean, date, index, integer, jsonb, numeric, pgTable, smallint, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { id, tenantId, timestamps } from "./_shared";
import { tenants } from "./tenants";
import { investors } from "./investors";
import { users } from "./users";
import { transactions } from "./transactions";

export const PRODUCT_TYPES = ["mutual_fund", "direct_equity", "pms", "aif", "sif", "bond", "ncd", "p2p", "las", "other"] as const;
/** A built-in type, or the key of one the firm added (lib/business/dropdowns.ts). */
export type ProductTypeKey = (typeof PRODUCT_TYPES)[number] | (string & {});
/** "none" and "rejected" are offered only with a firm's switch (lib/business/entry-options). */
export const BUSINESS_ENTRY_STATUSES = ["none", "draft", "confirmed", "emailed", "rejected", "cancelled"] as const;
export const TXN_TYPES = ["sip", "sip_topup", "sip_stop", "lumpsum", "additional_purchase", "switch", "stp", "swp", "redemption", "other"] as const;
export const TXN_FREQUENCIES = ["one_time", "daily", "weekly", "monthly", "quarterly", "half_yearly", "yearly"] as const;
/** Normalised asset bucket (derived from the master scheme category). */
export const ASSET_CLASSES = ["equity", "debt", "liquid", "hybrid", "gold", "other"] as const;
/** A line's RTA outcome — see migration 0228 and lib/business/rta-match.ts. */
export const RTA_LINE_STATUSES = ["pending", "confirmed", "mismatch", "rejected", "not_found", "not_applicable"] as const;

export const businessEntries = pgTable(
  "business_entries",
  {
    id,
    tenantId: tenantId.references(() => tenants.id),
    /** The client this business is for. */
    investorId: uuid("investor_id").references(() => investors.id),
    /** Denormalised client name (kept even if the master is renamed/merged). */
    clientName: text("client_name").notNull(),

    productType: text("product_type").$type<ProductTypeKey>().notNull().default("mutual_fund"),
    /** Execution venue / distribution platform (Finowise MIS) — e.g. NJ, Motilal
     *  Oswal, Piper Serica, Anand Rathi, Phillip Capital, Advisorkhoj, AK Capital. */
    platform: text("platform"),
    /** A PAN typed on the entry where it differs from the client's own (flag businessEntryPan; migration 0423). NULL = the client's. */
    pan: text("pan"),
    /** A Physical entry's cheque (flag businessEntryPhysical; migration 0317). */
    chequeNo: text("cheque_no"),
    chequeDate: date("cheque_date"),
    /** The client's bank this business goes through, as a label (lib/investors/bank-choice; migration 0419). */
    clientBank: text("client_bank"),
    /** "physical" or "online" (firm flag entryTransactionType; migration 0430). */
    transactionType: text("transaction_type"),
    /** "liquid", "equity" or "liquid_to_equity" (firm flag entryBusinessType; migration 0491). */
    businessType: text("business_type"),
    /** Who the business came through, by name (flag entryAssociateName). */
    associateName: text("associate_name"),
    /** Business / closing date. */
    businessDate: date("business_date").notNull(),
    status: text("status", { enum: BUSINESS_ENTRY_STATUSES }).notNull().default("draft"),

    /** RM who closed the business (defaults to the creator). */
    rmId: uuid("rm_id").references(() => users.id),
    amcName: text("amc_name"),
    folioNo: text("folio_no"),

    /** Denormalised gross of all line amounts — fast list + KPI reads. */
    totalAmount: numeric("total_amount", { precision: 18, scale: 2 }).notNull().default("0"),
    /** Per-asset-class gross, e.g. { equity, debt, liquid, hybrid, … } — fast dashboard. */
    assetBreakup: jsonb("asset_breakup").$type<Record<string, number>>(),
    /** Net into liquid via this entry (liquid-in − liquid-out) — fast liquid report. */
    liquidNet: numeric("liquid_net", { precision: 18, scale: 2 }).notNull().default("0"),

    notes: text("notes"),
    emailedAt: timestamp("emailed_at", { withTimezone: true }),
    createdById: uuid("created_by_id").references(() => users.id),
    ...timestamps,
  },
  (t) => ({
    tenantDateIdx: index("business_entries_tenant_date_idx").on(t.tenantId, t.businessDate),
    investorIdx: index("business_entries_investor_idx").on(t.tenantId, t.investorId),
    rmIdx: index("business_entries_rm_idx").on(t.tenantId, t.rmId),
    statusIdx: index("business_entries_status_idx").on(t.tenantId, t.status),
  })
);

export const businessEntryLines = pgTable(
  "business_entry_lines",
  {
    id,
    tenantId: tenantId.references(() => tenants.id),
    entryId: uuid("entry_id")
      .notNull()
      .references(() => businessEntries.id, { onDelete: "cascade" }),

    /** mf_schemes code when picked from the catalog; null for free-typed (PMS/AIF). */
    schemeCode: text("scheme_code"),
    schemeName: text("scheme_name").notNull(),
    amcName: text("amc_name"),
    /** Raw category from the scheme master, e.g. "Equity Scheme - Large Cap". */
    assetCategory: text("asset_category"),
    /** Normalised bucket derived from assetCategory (drives reports). */
    assetClass: text("asset_class", { enum: ASSET_CLASSES }).notNull().default("other"),

    txnType: text("txn_type", { enum: TXN_TYPES }).notNull().default("lumpsum"),
    /** The label people see, when it is not the standard one for txnType — a
     *  firm's own picklist value such as Zoho's "Red. Done by Client"
     *  (lib/business/zoho-types.ts, migration 0264). Null = standard label. */
    typeLabel: text("type_label"),
    /** The line's type as the source system recorded it — Zoho's Liquid /
     *  Equity / Liquid to Equity (migration 0276). Null when keyed in the CRM. */
    sourceType: text("source_type"),
    /** Zoho's "Purchase/Redemption" on the line (0276). */
    sourceKind: text("source_kind"),
    amount: numeric("amount", { precision: 18, scale: 2 }).notNull().default("0"),
    units: numeric("units", { precision: 18, scale: 4 }),
    /** A redemption of every unit held (migration 0393); then `units` is blank. */
    allUnits: boolean("all_units").notNull().default(false),
    /** For SIP / STP / SWP. */
    frequency: text("frequency", { enum: TXN_FREQUENCIES }),
    /** Recurring SIP installment day / ECS date — day of month "1".."28".
     *  Carried onto the auto-created sips row so reminder workflows can fire. */
    sipDate: text("sip_date"),
    /** The SIP's start date (firm flag sipStartDate); SIP lines only. */
    sipStartDate: date("sip_start_date"),
    /** The date the team is reminded of the SIP (firm flag sipEntryDates); SIP lines only. */
    sipReminderDate: date("sip_reminder_date"),
    /** A "SIP Pause" line (migration 0428, lib/business/sip-pause): months paused, the pause date, and the date it starts again. */
    sipPauseMonths: smallint("sip_pause_months"),
    sipPauseDate: date("sip_pause_date"),
    sipResumeDate: date("sip_resume_date"),

    /** Source scheme for a switch / STP / SWP (money moving OUT of this). */
    fromSchemeCode: text("from_scheme_code"),
    fromSchemeName: text("from_scheme_name"),
    fromAssetClass: text("from_asset_class", { enum: ASSET_CLASSES }),

    folioNo: text("folio_no"),
    /** The bank to use, as a short label (firm flag preferredBankChoice; lib/investors/bank-choice). */
    preferredBank: text("preferred_bank"),
    notes: text("notes"),
    sortOrder: integer("sort_order").notNull().default(0),

    /** What the RTA did with this line (migration 0228, lib/business/rta-match.ts).
     *  The entry is BOOKED business; this says whether the registrar confirmed it. */
    rtaStatus: text("rta_status", { enum: RTA_LINE_STATUSES }).notNull().default("pending"),
    /** The date the outcome counts on: the RTA trade date, or the rejection date. */
    rtaStatusAt: date("rta_status_at"),
    /** The amount the RTA processed (differs from `amount` on a mismatch). */
    rtaAmount: numeric("rta_amount", { precision: 18, scale: 2 }),
    /** Why, in words — "No client linked", "RTA processed ₹49,750". */
    rtaNote: text("rta_note"),
    rtaCheckedAt: timestamp("rta_checked_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => ({
    entryIdx: index("business_entry_lines_entry_idx").on(t.entryId, t.sortOrder),
    tenantClassIdx: index("business_entry_lines_class_idx").on(t.tenantId, t.assetClass),
    rtaIdx: index("business_entry_lines_rta_idx").on(t.tenantId, t.rtaStatus),
  })
);

/** The RTA transaction(s) that settled a line. A transaction settles at most one line. */
export const businessEntryRtaMatches = pgTable(
  "business_entry_rta_matches",
  {
    id,
    tenantId: tenantId.references(() => tenants.id),
    lineId: uuid("line_id")
      .notNull()
      .references(() => businessEntryLines.id, { onDelete: "cascade" }),
    transactionId: uuid("transaction_id")
      .notNull()
      .references(() => transactions.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    txnUniq: uniqueIndex("business_entry_rta_matches_txn_uniq").on(t.transactionId),
    lineIdx: index("business_entry_rta_matches_line_idx").on(t.tenantId, t.lineId),
  })
);

export type BusinessEntry = typeof businessEntries.$inferSelect;
export type BusinessEntryLine = typeof businessEntryLines.$inferSelect;
