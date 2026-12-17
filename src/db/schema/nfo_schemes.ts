import { date, index, pgTable, text, timestamp } from "drizzle-orm/pg-core";

/**
 * New fund offers listed on AMFI's NFO page (portal.amfiindia.com/nfo.aspx),
 * imported daily by lib/mf/nfo-feed.ts. PLATFORM-SHARED reference data like
 * scheme_nav — no tenant_id, no RLS. An NFO has no AMFI scheme code or NAV
 * until allotment, so it is keyed by AMFI's NFO id.
 */
export const nfoSchemes = pgTable(
  "nfo_schemes",
  {
    amfiId: text("amfi_id").primaryKey(),
    amcName: text("amc_name"),
    schemeName: text("scheme_name").notNull(),
    objective: text("objective"),
    schemeType: text("scheme_type"),
    schemeCategory: text("scheme_category"),
    opensOn: date("opens_on"),
    closesOn: date("closes_on"),
    offerPrice: text("offer_price"),
    minAmount: text("min_amount"),
    website: text("website"),
    sidUrl: text("sid_url"),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({ closesIdx: index("nfo_schemes_closes_idx").on(t.closesOn) })
);

export type NfoScheme = typeof nfoSchemes.$inferSelect;
