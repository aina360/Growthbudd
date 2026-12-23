/**
 * Today's price of the schemes in a transaction ledger, for the tax reports.
 * SERVER-ONLY.
 *
 * A ledger row carries the REGISTRAR's scheme code ("HGFGPG", "101EQGP"), which
 * the AMFI NAV list does not know. So a row the code cannot price is priced from
 * its scheme name, exactly as AUM is (priceByName). Priced on the code alone,
 * a book imported from RTA files had no unrealised gains or losses at all.
 */

import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import type { TxRow } from "@/lib/tax/realized-gains";
import { priceByName } from "@/lib/finance/valuation";

/** AMFI's list: NAV and category by AMFI scheme code. */
export type AmfiNavs = { nav: Map<string, number>; category: Map<string, string> };

export type SchemePrice = { nav: number; /** Registrar's and AMFI's category, together. */ category: string };

/** A ledger row once priced: today's NAV and the AMFI scheme it was read from. */
type Priced = TxRow & { scheme_category?: string | null; latest_nav?: number | null; amfi_code?: string | null };

export async function loadAmfiNavs(tx: Tx): Promise<AmfiNavs> {
  const res = await tx.execute(sql`SELECT scheme_code, nav, scheme_category FROM scheme_nav WHERE scheme_code IS NOT NULL`);
  const out: AmfiNavs = { nav: new Map(), category: new Map() };
  for (const r of res.rows as any[]) {
    if (r.scheme_code == null) continue;
    if (r.nav != null) out.nav.set(String(r.scheme_code), Number(r.nav));
    if (r.scheme_category) out.category.set(String(r.scheme_code), String(r.scheme_category));
  }
  return out;
}

/** Marks each ledger row with today's NAV: by scheme code, else by scheme name. */
export async function priceRows(tx: Tx, rows: TxRow[], amfi: AmfiNavs, tenantId: string): Promise<void> {
  for (const r of rows as Priced[]) {
    r.latest_nav = (r.scheme_code != null ? amfi.nav.get(String(r.scheme_code)) : undefined) ?? null;
    r.amfi_code = null;
  }
  await priceByName(tx, rows as never, [], [tenantId]);
}

/** A lot (or row) names its scheme by AMC + code + name; the shorter key covers
 *  rows of one scheme that spell the name differently. */
const schemeKeys = (amc: string | null | undefined, code: string | null | undefined, name: string | null | undefined) => [
  JSON.stringify([amc ?? "", code ?? "", name ?? ""]),
  JSON.stringify([amc ?? "", code || name || ""]),
];

/** One client's priced rows → the price of the scheme an open lot is in. */
export function priceBook(rows: TxRow[], amfi: AmfiNavs) {
  const priced = new Map<string, SchemePrice>();
  for (const r of rows as Priced[]) {
    const nav = Number(r.latest_nav);
    if (!(nav > 0)) continue;
    const category = `${r.scheme_category ?? ""} ${amfi.category.get(String(r.amfi_code ?? r.scheme_code)) ?? ""}`;
    for (const key of schemeKeys(r.amc_code, r.scheme_code, r.scheme_name)) if (!priced.has(key)) priced.set(key, { nav, category });
  }
  return (lot: { amcCode: string | null; schemeCode: string | null; schemeName: string | null }): SchemePrice | undefined => {
    const [exact, loose] = schemeKeys(lot.amcCode, lot.schemeCode, lot.schemeName);
    return priced.get(exact) ?? priced.get(loose);
  };
}
