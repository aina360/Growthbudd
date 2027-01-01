import { date, index, integer, numeric, pgTable, text, uniqueIndex, uuid, type AnyPgColumn } from "drizzle-orm/pg-core";
import { id, tenantId, timestamps } from "./_shared";
import { tenants } from "./tenants";
import { investors } from "./investors";
import { users } from "./users";

/**
 * Direct-Equity (broking) module — the firm's equity desk, separate from the
 * mutual-fund book. Powers the "Equity Team" MIS (Brokerage · New DMAT · Active
 * Clients — Planned vs Actual vs MoM). Targets live in annual_targets
 * (metric 'equity_brokerage' / 'equity_new_dmat' / 'equity_active_clients').
 */

export const DMAT_STATUSES = ["active", "dormant", "closed"] as const;

/** One row per DMAT/trading account. New-DMAT and Active-Client counts compute
 *  from opened_date / closed_date, so any month-end can be derived historically. */
export const equityDmatAccounts = pgTable(
  "equity_dmat_accounts",
  {
    id,
    tenantId: tenantId.references(() => tenants.id),
    investorId: uuid("investor_id").references(() => investors.id),
    clientName: text("client_name").notNull(),
    dmatNumber: text("dmat_number"),
    broker: text("broker"),
    rmId: uuid("rm_id").references(() => users.id),
    openedDate: date("opened_date").notNull(),
    closedDate: date("closed_date"),
    status: text("status", { enum: DMAT_STATUSES }).notNull().default("active"),
    ...timestamps,
  },
  (t) => ({
    openedIdx: index("equity_dmat_opened_idx").on(t.tenantId, t.openedDate),
    statusIdx: index("equity_dmat_status_idx").on(t.tenantId, t.status),
  })
);

/** Monthly brokerage earned by the equity desk (one figure per month). */
export const equityBrokerage = pgTable(
  "equity_brokerage",
  {
    id,
    tenantId: tenantId.references(() => tenants.id),
    period: text("period").notNull(), // 'YYYY-MM'
    amount: numeric("amount", { precision: 18, scale: 2 }).notNull().default("0"),
    notes: text("notes"),
    ...timestamps,
  },
  (t) => ({
    periodUnique: uniqueIndex("equity_brokerage_period_unique").on(t.tenantId, t.period),
  })
);

/**
 * One trading day of the equity desk (migration 0282, We Care 2026-11-20): the
 * Zoho "Equity" module's row. The month's equity_brokerage figure is the sum of
 * its days (lib/equity/brokerage-days.ts keeps it so on every write).
 */
export const equityBrokerageDays = pgTable(
  "equity_brokerage_days",
  {
    id,
    tenantId: tenantId.references(() => tenants.id),
    tradeDate: date("trade_date").notNull(),
    brokerage: numeric("brokerage", { precision: 18, scale: 2 }).notNull().default("0"),
    turnover: numeric("turnover", { precision: 20, scale: 2 }),
    activeClients: integer("active_clients"),
    notes: text("notes"),
    zohoId: text("zoho_id"),
    /** The broker report that added this day; empty once someone types or corrects it. */
    importId: uuid("import_id").references((): AnyPgColumn => equityBrokerageImports.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").references(() => users.id),
    ...timestamps,
  },
  (t) => ({
    dateIdx: index("equity_brokerage_days_date_idx").on(t.tenantId, t.tradeDate),
  })
);

/** One broker report taken in (migration 0489). */
export const equityBrokerageImports = pgTable(
  "equity_brokerage_imports",
  {
    id,
    tenantId: tenantId.references(() => tenants.id),
    broker: text("broker").notNull(),
    fileName: text("file_name").notNull(),
    fromDate: date("from_date").notNull(),
    toDate: date("to_date").notNull(),
    createdBy: uuid("created_by").references(() => users.id),
    ...timestamps,
  },
  (t) => ({ tenantIdx: index("equity_brokerage_imports_tenant_idx").on(t.tenantId, t.createdAt) })
);

/** Brokerage by client code, trading day and segment, as the broker reports it. */
export const equityClientBrokerage = pgTable(
  "equity_client_brokerage",
  {
    id,
    tenantId: tenantId.references(() => tenants.id),
    importId: uuid("import_id").notNull().references(() => equityBrokerageImports.id, { onDelete: "cascade" }),
    broker: text("broker").notNull(),
    tradeDate: date("trade_date").notNull(),
    clientCode: text("client_code").notNull(),
    partnerCode: text("partner_code").notNull().default(""),
    segment: text("segment").notNull(),
    brokerage: numeric("brokerage", { precision: 18, scale: 2 }).notNull().default("0"),
    turnover: numeric("turnover", { precision: 20, scale: 2 }).notNull().default("0"),
    deliveryBrokerage: numeric("delivery_brokerage", { precision: 18, scale: 2 }).notNull().default("0"),
    intradayBrokerage: numeric("intraday_brokerage", { precision: 18, scale: 2 }).notNull().default("0"),
    onlineBrokerage: numeric("online_brokerage", { precision: 18, scale: 2 }).notNull().default("0"),
    offlineBrokerage: numeric("offline_brokerage", { precision: 18, scale: 2 }).notNull().default("0"),
    ...timestamps,
  },
  (t) => ({
    rowUq: uniqueIndex("equity_client_brokerage_uq").on(t.tenantId, t.broker, t.tradeDate, t.clientCode, t.segment, t.partnerCode),
    importIdx: index("equity_client_brokerage_import_idx").on(t.importId),
  })
);

/** Whose a client code is, when its DMAT account is not on the desk. */
export const equityClientCodes = pgTable(
  "equity_client_codes",
  {
    id,
    tenantId: tenantId.references(() => tenants.id),
    broker: text("broker").notNull(),
    clientCode: text("client_code").notNull(),
    investorId: uuid("investor_id").notNull().references(() => investors.id, { onDelete: "cascade" }),
    createdBy: uuid("created_by").references(() => users.id),
    ...timestamps,
  },
  (t) => ({ codeUq: uniqueIndex("equity_client_codes_uq").on(t.tenantId, t.broker, t.clientCode) })
);

export type EquityDmatAccount = typeof equityDmatAccounts.$inferSelect;
export type EquityBrokerageDay = typeof equityBrokerageDays.$inferSelect;
export type EquityBrokerage = typeof equityBrokerage.$inferSelect;
