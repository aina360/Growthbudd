/**
 * LTCG tax-harvesting planner for equity mutual funds.
 *
 * India taxes long-term capital gains (units held > 12 months) on equity MFs at
 * 12.5%, but the FIRST ₹1,25,000 of LTCG each financial year is EXEMPT
 * (Budget 2024, FY 2024-25 onward — raised from ₹1,00,000). "Harvesting" =
 * deliberately redeeming long-term units to realise gains up to that exemption
 * (tax-free) and rebuying, which books tax-free profit and steps up the cost
 * basis — shrinking the taxable gain on the eventual real redemption. Done every
 * year it saves up to ₹15,625 of tax per client per year.
 *
 * This planner estimates, per client, the unrealised LONG-TERM gain on their
 * equity holdings and how much can be harvested within this year's exemption.
 *
 * It is an ESTIMATE for planning, not a tax filing: cost basis uses net invested
 * (a close proxy for the remaining lots' cost) rather than strict FIFO lot
 * tracking, and "long-term" is judged from the first purchase date of each
 * holding. The MFD confirms exact figures from the CAS before acting.
 *
 * A ledger row carries the REGISTRAR's scheme code ("HGFGPG", "101EQGP"), which
 * the AMFI NAV list does not know. So a row the code cannot price is priced from
 * its scheme name, exactly as AUM is (priceByName). Priced on the code alone,
 * the report found no gains or losses for a book imported from RTA files.
 *
 * The ledger is read a few hundred clients at a time — pass the tx from
 * withTenant. One sweep of the whole firm's ledger can pass the 30-second
 * statement limit on a large book, which took the report page down.
 */

import { sql, type SQL } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { fifoOpenLots, currentFyStartYear, type TxRow } from "@/lib/tax/realized-gains";
import { priceByName } from "@/lib/finance/valuation";

/** Whole days between two YYYY-MM-DD dates. */
function holdingDays(buy: string, sell: string): number {
  return Math.floor((Date.parse(sell) - Date.parse(buy)) / 86_400_000);
}

/** This year's LTCG exemption on equity (₹). */
export const LTCG_EXEMPTION = 125_000;
/** LTCG rate above the exemption (12.5%). */
export const LTCG_RATE = 0.125;

/** Equity-taxed if the category/name looks like equity / ELSS / aggressive hybrid. */
export function isEquityTaxed(category?: string | null, name?: string | null): boolean {
  const s = `${category ?? ""} ${name ?? ""}`.toLowerCase();
  if (/debt|liquid|overnight|money.?market|gilt|bond|ultra.?short|low.?duration|banking.?psu|corporate.?bond/.test(s)) {
    return false;
  }
  return /equity|elss|tax.?saver|flexi.?cap|large.?cap|mid.?cap|small.?cap|multi.?cap|focused|value|contra|index|nifty|sensex|aggressive|hybrid|balanced.?advantage/.test(s);
}

export type HarvestHolding = {
  schemeName: string | null;
  schemeCode: string | null;
  ltUnits: number;
  longTermGain: number;
};

export type HarvestRow = {
  investorId: string;
  investorName: string;
  rmId: string | null;
  /** Total unrealised long-term equity gain (₹) — only units held > 12 months. */
  longTermGain: number;
  /** LTCG already realised this FY (eats into the exemption). */
  realizedLtcgThisFy: number;
  /** Exemption still available = max(0, 1,25,000 − realised this FY). */
  remainingExemption: number;
  /** How much can be harvested tax-free this year (min of LT gain + remaining exemption). */
  harvestable: number;
  /** Tax saved by harvesting this year (harvestable × 12.5%). */
  taxSaved: number;
  holdings: HarvestHolding[];
};

export type LossHolding = { schemeName: string | null; schemeCode: string | null; loss: number; term: "lt" | "st" };
export type LossRow = {
  investorId: string;
  investorName: string;
  rmId: string | null;
  ltLoss: number; // long-term unrealised loss (offsets LT gains)
  stLoss: number; // short-term unrealised loss (offsets ST + LT gains)
  totalLoss: number;
  holdings: LossHolding[];
};

export type HarvestScan = { gains: HarvestRow[]; losses: LossRow[]; fyStartYear: number };

/** Clients per ledger read. */
export const HARVEST_BATCH = 500;

export async function scanTaxHarvest(
  tx: Tx,
  opts: {
    tenantId: string;
    limit?: number;
    rmId?: string;
    /** A condition on the client alias `i` — the viewer's client scope (report pages). */
    where?: SQL;
  }
): Promise<HarvestScan> {
  // RM scope: a non-manager viewing their own book passes rmId; managers omit it
  // and sweep the whole firm.
  const rmScope = sql`${opts.rmId ? sql` AND i.rm_id = ${opts.rmId}::uuid` : sql``}${opts.where ? sql` AND ${opts.where}` : sql``}`;
  const clientRes = await tx.execute(sql`
    SELECT i.id, i.name, i.rm_id
    FROM investors i
    WHERE i.tenant_id = ${opts.tenantId}::uuid AND i.status = 'active' AND i.deleted_at IS NULL${rmScope}
    ORDER BY i.id
  `);
  const clients = clientRes.rows as Array<{ id: string; name: string; rm_id: string | null }>;
  const navRes = await tx.execute(sql`SELECT scheme_code, nav, scheme_category FROM scheme_nav WHERE scheme_code IS NOT NULL`);
  const navByScheme = new Map<string, number>();
  const amfiCategory = new Map<string, string>();
  for (const r of navRes.rows as any[]) {
    if (r.scheme_code == null) continue;
    if (r.nav != null) navByScheme.set(String(r.scheme_code), Number(r.nav));
    if (r.scheme_category) amfiCategory.set(String(r.scheme_code), String(r.scheme_category));
  }

  const fyStartYear = currentFyStartYear();
  const nowStr = new Date().toISOString().slice(0, 10);

  const gains: HarvestRow[] = [];
  const losses: LossRow[] = [];

  /** A ledger row once priced: today's NAV and the AMFI scheme it was read from. */
  type Priced = TxRow & { scheme_category: string | null; latest_nav: number | null; amfi_code: string | null };
  /** A lot (or row) names its scheme by AMC + code + name; the shorter key covers
   *  rows of one scheme that spell the name differently. */
  const schemeKeys = (amc: string | null | undefined, code: string | null | undefined, name: string | null | undefined) => [
    JSON.stringify([amc ?? "", code ?? "", name ?? ""]),
    JSON.stringify([amc ?? "", code || name || ""]),
  ];

  /** One client's ledger, in date order → their rows in the two lists. */
  const assess = (client: { id: string; name: string; rm_id: string | null }, rows: TxRow[]) => {
    const investorId = client.id;
    const priced = new Map<string, { nav: number; category: string }>();
    for (const r of rows as Priced[]) {
      const nav = Number(r.latest_nav);
      if (!(nav > 0)) continue;
      const category = `${r.scheme_category ?? ""} ${amfiCategory.get(String(r.amfi_code ?? r.scheme_code)) ?? ""}`;
      for (const key of schemeKeys(r.amc_code, r.scheme_code, r.scheme_name)) if (!priced.has(key)) priced.set(key, { nav, category });
    }
    const { open, realizedLtcgThisFy } = fifoOpenLots(rows, fyStartYear);
    const ltGainBy = new Map<string, { name: string | null; code: string | null; units: number; gain: number }>();
    const lossBy = new Map<string, { name: string | null; code: string | null; loss: number; term: "lt" | "st" }>();
    let ltGain = 0, ltLoss = 0, stLoss = 0;

    for (const lot of open) {
      const sk = lot.schemeCode ?? lot.schemeName ?? "unknown";
      const [exact, loose] = schemeKeys(lot.amcCode, lot.schemeCode, lot.schemeName);
      const price = priced.get(exact) ?? priced.get(loose);
      if (!price) continue; // unpriced — skip
      if (!isEquityTaxed(price.category, lot.schemeName)) continue; // equity only
      const nav = price.nav;
      const gain = (nav - lot.nav) * lot.units;
      const isLt = holdingDays(lot.date, nowStr) > 365;
      if (gain > 0) {
        if (isLt) {
          ltGain += gain;
          const e = ltGainBy.get(sk) ?? { name: lot.schemeName, code: lot.schemeCode, units: 0, gain: 0 };
          e.units += lot.units; e.gain += gain; ltGainBy.set(sk, e);
        }
        // short-term GAINS aren't harvestable tax-free — ignored.
      } else if (gain < 0) {
        if (isLt) ltLoss += -gain; else stLoss += -gain;
        const e = lossBy.get(sk) ?? { name: lot.schemeName, code: lot.schemeCode, loss: 0, term: isLt ? "lt" : "st" };
        e.loss += -gain; lossBy.set(sk, e);
      }
    }

    if (ltGain > 0.5) {
      const remainingExemption = Math.max(0, LTCG_EXEMPTION - Math.max(0, realizedLtcgThisFy));
      const harvestable = Math.min(ltGain, remainingExemption);
      gains.push({
        investorId, investorName: client.name, rmId: client.rm_id,
        longTermGain: ltGain,
        realizedLtcgThisFy: Math.max(0, realizedLtcgThisFy),
        remainingExemption,
        harvestable,
        taxSaved: harvestable * LTCG_RATE,
        holdings: [...ltGainBy.values()].map((e) => ({ schemeName: e.name, schemeCode: e.code, ltUnits: e.units, longTermGain: e.gain })).sort((a, b) => b.longTermGain - a.longTermGain),
      });
    }
    if (ltLoss + stLoss > 0.5) {
      losses.push({
        investorId, investorName: client.name, rmId: client.rm_id,
        ltLoss, stLoss, totalLoss: ltLoss + stLoss,
        holdings: [...lossBy.values()].map((e) => ({ schemeName: e.name, schemeCode: e.code, loss: e.loss, term: e.term })).sort((a, b) => b.loss - a.loss),
      });
    }
  };

  for (let from = 0; from < clients.length; from += HARVEST_BATCH) {
    const batch = clients.slice(from, from + HARVEST_BATCH);
    // Ordered so we can FIFO per (investor, scheme). Redeemed lots fall out of
    // FIFO automatically.
    const res = await tx.execute(sql`
      SELECT t.investor_id, t.folio_id, t.folio_number, t.amc_code, t.amc_name, t.scheme_code, t.scheme_name, t.scheme_category,
             t.type, t.direction, t.units, t.nav, t.amount, t.order_date
      FROM transactions t
      WHERE t.tenant_id = ${opts.tenantId}::uuid
        AND t.investor_id = ANY(ARRAY[${sql.join(batch.map((c) => sql`${c.id}`), sql`, `)}]::uuid[])
        AND t.status IN ('processed', 'successful') AND t.order_date IS NOT NULL
      ORDER BY t.investor_id, t.order_date ASC, t.id ASC
    `);
    const ledger = (res.rows as any[]).map((r) => ({
      ...r,
      latest_nav: (r.scheme_code != null ? navByScheme.get(String(r.scheme_code)) : undefined) ?? null,
      amfi_code: null,
    }));
    await priceByName(tx, ledger as never, [], [opts.tenantId]);
    const byInv = new Map<string, TxRow[]>();
    for (const r of ledger) {
      const rows = byInv.get(r.investor_id);
      if (rows) rows.push(r as TxRow);
      else byInv.set(r.investor_id, [r as TxRow]);
    }
    for (const client of batch) {
      const rows = byInv.get(client.id);
      if (rows) assess(client, rows);
    }
  }

  gains.sort((a, b) => b.harvestable - a.harvestable || b.longTermGain - a.longTermGain);
  losses.sort((a, b) => b.totalLoss - a.totalLoss);
  return { gains: opts.limit ? gains.slice(0, opts.limit) : gains, losses: opts.limit ? losses.slice(0, opts.limit) : losses, fyStartYear };
}

