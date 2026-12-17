/** Persist the same folio-aware valuation used by the client profile and PDFs. */
import { sql } from "drizzle-orm";
import { refreshActiveSipAmount } from "@/lib/metrics/sip";
import type { Tx } from "@/db/client";
import { folios } from "@/db/schema";
import { computeInvestorValuation, loadValuationRows, invalidateInvestorValuation } from "./valuation";
import { loadNavIndex, lookupNav } from "./scheme-match";
import { loadSchemeCodeNames, nameForHolding } from "./scheme-codes";

type BatchStats = { updated: number; skippedUnpriced: number; skippedNoHoldings: number };

async function persistBatch(tx: Tx, investorIds: string[]): Promise<BatchStats> {
  const { transactions, snapshots } = await loadValuationRows(tx, investorIds);
  const cachedRows = (await tx.execute(sql`
    SELECT id, COALESCE(aum, 0)::numeric AS aum FROM investors
     WHERE id IN (${sql.join(investorIds.map((id) => sql`${id}::uuid`), sql`, `)})
  `)).rows as Array<{ id: string; aum: string }>;
  const cached = new Map(cachedRows.map((r) => [String(r.id), Number(r.aum)]));
  // Clients with a valued folio, whatever its legs say.
  const valuedRows = (await tx.execute(sql`
    SELECT DISTINCT investor_id FROM folios
     WHERE investor_id IN (${sql.join(investorIds.map((id) => sql`${id}::uuid`), sql`, `)}) AND COALESCE(aum, 0) > 0
  `)).rows as Array<{ investor_id: string }>;
  const hasValuedFolio = new Set(valuedRows.map((r) => String(r.investor_id)));
  const byInvestor = <T extends { investor_id?: string | null }>(rows: T[]) => {
    const groups = new Map<string, T[]>();
    for (const row of rows) { if (!row.investor_id) continue; const group = groups.get(row.investor_id) ?? []; group.push(row); groups.set(row.investor_id, group); }
    return groups;
  };
  const txns = byInvestor(transactions), folioRows = byInvestor(snapshots);
  // Folios whose value rolls forward from a dated statement (flag
  // statementRollForward): the folio's own AUM follows, so it and the client agree.
  const rolled = new Set(snapshots.filter((s) => s.statement_asof && s.folio_id).map((s) => String(s.folio_id)));
  const folioValue = new Map<string, number>();
  const updates: ReturnType<typeof sql>[] = [];
  let skippedUnpriced = 0;
  let skippedNoHoldings = 0;
  for (const id of investorIds) {
    const value = computeInvestorValuation(txns.get(id) ?? [], folioRows.get(id) ?? []);
    // No basis, or an unpriced position: preserve the last cached total instead
    // of overwriting it with a deceptively complete zero/partial valuation.
    //
    // The skip is right, but it used to be SILENT, and a silent skip is how a
    // book goes stale without anyone noticing. Count both reasons so the caller
    // can report them.
    if (!value.holdings.length) {
      skippedNoHoldings++;
      // Nothing at all backs a stored figure here — no transaction, no folio
      // leg, no valued folio: its folios went to another record. Leaving it
      // kept Rs 20.74 Cr on 81 such We Care Freedom Wealth clients (8 Oct
      // 2026). The client's AUM is 0. (The Excel client import never writes
      // AUM, so a stored figure always came from registrar data.)
      if ((cached.get(id) ?? 0) !== 0 && !hasValuedFolio.has(id)) updates.push(sql`(${id}::uuid, ${0}::numeric)`);
      continue;
    }
    // An unpriced holding is counted at what it cost; everything else at its
    // value. Keeping the cache whenever one holding was unpriced froze the
    // client at whatever it last said — Rs 0 for the 2,075 Ahpal clients whose
    // folios came back on 8 Oct 2026, so Rs 161 Cr of folios counted nowhere.
    // (A "never lower" floor was tried first and would have locked in a
    // double count; at cost the figure can move both ways.)
    let total = value.currentValue;
    if (rolled.size) for (const h of value.holdings) {
      if (h.folioId && rolled.has(h.folioId)) folioValue.set(h.folioId, (folioValue.get(h.folioId) ?? 0) + (h.currentValue ?? h.investedNet ?? 0));
    }
    if (value.unpricedSchemes > 0) {
      skippedUnpriced++;
      total += value.unpricedInvested;
      if (Math.abs(total - (cached.get(id) ?? 0)) < 0.5) continue;
    }
    updates.push(sql`(${id}::uuid, ${total}::numeric)`);
    invalidateInvestorValuation(id);
  }
  if (folioValue.size) await tx.execute(sql`
    UPDATE folios f SET aum = round(v.aum, 2), updated_at = now()
    FROM (VALUES ${sql.join([...folioValue].map(([id, aum]) => sql`(${id}::uuid, ${aum}::numeric)`), sql`, `)}) AS v(id, aum)
    WHERE f.id = v.id AND f.aum IS DISTINCT FROM round(v.aum, 2)
  `);
  if (!updates.length) return { updated: 0, skippedUnpriced, skippedNoHoldings };
  const result = await tx.execute(sql`
    UPDATE investors i SET aum = round(v.aum, 2), updated_at = now()
    FROM (VALUES ${sql.join(updates, sql`, `)}) AS v(id, aum)
    WHERE i.id = v.id AND i.aum IS DISTINCT FROM round(v.aum, 2) RETURNING i.id
  `);
  return { updated: result.rows.length, skippedUnpriced, skippedNoHoldings };
}

export async function recomputeCombinedAum(
  tx: Tx
): Promise<{ updated: number; totalAum: number; skippedUnpriced: number; skippedNoHoldings: number }> {
  let cursor: string | null = null, updated = 0, skippedUnpriced = 0, skippedNoHoldings = 0;
  // Batches of 50: a batch's history comes off disk on the 1 GB database, and
  // 250 clients' (~74k transactions at Ahpal) ran past the 30 s statement
  // limit on 8 Oct 2026. This is a background job; it gets at least two
  // minutes (never LESS than the caller set — an import allows ten).
  await tx.execute(sql`
    SELECT set_config('statement_timeout', '120s', true)
     WHERE current_setting('statement_timeout') <> '0'
       AND current_setting('statement_timeout')::interval < interval '120 seconds'
  `);
  for (;;) {
    const batch = (await tx.execute(sql`
      SELECT id FROM investors WHERE deleted_at IS NULL AND merged_into_id IS NULL
      ${cursor ? sql`AND id > ${cursor}::uuid` : sql``} ORDER BY id LIMIT 50
    `)).rows as Array<{ id: string }>;
    if (!batch.length) break;
    const stats = await persistBatch(tx, batch.map((row) => row.id));
    updated += stats.updated;
    skippedUnpriced += stats.skippedUnpriced;
    skippedNoHoldings += stats.skippedNoHoldings;
    cursor = batch[batch.length - 1].id;
  }
  const totals = (await tx.execute(sql`SELECT COALESCE(SUM(aum), 0)::numeric AS total FROM investors WHERE deleted_at IS NULL AND merged_into_id IS NULL`)).rows as Array<{ total: string }>;
  return { updated, totalAum: Number(totals[0]?.total ?? 0), skippedUnpriced, skippedNoHoldings };
}
export const recomputeAllAum = recomputeCombinedAum;

export async function recomputeInvestorAum(tx: Tx, investorId: string): Promise<void> {
  await persistBatch(tx, [investorId]);
  await refreshActiveSipAmount(tx, { investorIds: [investorId] });
}

/** {@link recomputeInvestorAum} for many clients, 50 at a time (see persistBatch). */
export async function recomputeInvestorsAum(tx: Tx, investorIds: string[]): Promise<void> {
  const unique = [...new Set(investorIds.filter(Boolean))];
  for (let i = 0; i < unique.length; i += 50) {
    const part = unique.slice(i, i + 50);
    await persistBatch(tx, part);
    await refreshActiveSipAmount(tx, { investorIds: part });
  }
}
type FolioScheme = {
  schemeCode: string;
  schemeName: string;
  isin?: string;
  category?: string;
  units?: number;
  nav?: number;
  value?: number;
};

export type RevalueStats = {
  folios: number;
  /** Legs seen, and how each was priced — the numbers that make a code
   *  mismatch visible instead of silent. */
  legs: number;
  pricedByCode: number;
  pricedByName: number;
  /** Priced by the leg's own ISIN (an exact key; counted apart from names). */
  pricedByIsin: number;
  /** Priced from mfapi.in because AMFI's NAVAll does not list the scheme. */
  pricedByMfapi: number;
  unpriced: number;
  /** Rupee value sitting in legs that could not be priced by either key. */
  unpricedValue: number;
  /** The largest unpriced legs (up to 25) — the "No NAV" list: counted at their
   *  last stored value, named here so someone can chase them. */
  unpricedLegs: Array<{ folioId: string; schemeCode: string; schemeName: string; isin: string | null; units: number; value: number }>;
  /** Holdings priced by the name their registrar code carries (they had none). */
  namedFromCode?: number;
};

/**
 * Reprice CAS-sourced folio holdings at live NAV. Units come from the feed and
 * are left as-is; only nav + value are refreshed and the folio aum re-summed. A
 * holding whose scheme has no live NAV keeps its prior value in the rollup (so
 * an un-priceable scheme never silently zeroes a folio).
 *
 * Matching is by AMFI scheme code, then by canonical scheme NAME. The name pass
 * is not a nicety: the holdings importer stores the REGISTRAR's product code
 * (`Y1035`, `FTI047`), which is not AMFI's, so a code-only lookup missed 87% of
 * one firm's book by value and left it frozen at its last imported price. See
 * `./scheme-match.ts` for the measurement.
 *
 * The returned counts exist so that failure can never be silent again: a run
 * that prices nothing by code and everything by name still looks "fine" from
 * the folio count alone.
 */
const UNPRICED_LIST_CAP = 25;
function noteUnpriced(stats: RevalueStats, folioId: string, s: FolioScheme, units: number) {
  const value = Number(s.value ?? 0);
  const list = stats.unpricedLegs;
  if (list.length >= UNPRICED_LIST_CAP && value <= list[list.length - 1].value) return;
  list.push({ folioId, schemeCode: s.schemeCode, schemeName: s.schemeName, isin: s.isin ?? null, units, value });
  list.sort((a, b) => b.value - a.value);
  if (list.length > UNPRICED_LIST_CAP) list.pop();
}

export async function revalueAllFolios(
  tx: Tx,
  batchSize = 500
): Promise<RevalueStats> {
  const navIndex = await loadNavIndex(tx);
  const codeNames = await loadSchemeCodeNames(tx);
  const stats: RevalueStats = {
    folios: 0, legs: 0, pricedByCode: 0, pricedByName: 0, pricedByIsin: 0, pricedByMfapi: 0,
    unpriced: 0, unpricedValue: 0, unpricedLegs: [],
  };
  if (navIndex.size === 0) return stats;

  let offset = 0;
  let changedFolios = 0;

  for (;;) {
    const page = await tx
      .select()
      .from(folios)
      .orderBy(folios.id)
      .limit(batchSize)
      .offset(offset);
    if (page.length === 0) break;

    // Reprice every folio in the page in memory, then flush all the changed
    // rows in ONE set-based UPDATE ... FROM (VALUES ...) per page. The earlier
    // implementation issued one UPDATE round-trip per folio (10k folios ≈ 10k
    // round-trips ≈ 7s/tenant); batching collapses that to ~batchSize/page
    // statements and brings a 10k-folio tenant well under a second.
    const updates: Array<ReturnType<typeof sql>> = [];
    for (const f of page) {
      const schemes = (f.schemes ?? []) as FolioScheme[];
      if (!schemes.length) continue;

      let folioAum = 0;
      let changed = false;
      const next = schemes.map((s) => {
        const units = Number(s.units ?? 0);
        stats.legs++;
        // A holding a CAMS valuation statement named by product code alone
        // ("HGFGPG") borrows the name that code carries (lib/finance/scheme-codes).
        const named = nameForHolding(codeNames, s.schemeCode, s.schemeName);
        const hit = lookupNav(navIndex, s.schemeCode, named.name, Number(s.nav) > 0 ? Number(s.nav) : null, s.isin);
        if (hit && isFinite(units) && units > 0) {
          if (hit.via === "code") stats.pricedByCode++;
          else if (hit.via === "isin") stats.pricedByIsin++;
          else if (hit.via === "mfapi") stats.pricedByMfapi++;
          else stats.pricedByName++;
          const value = Math.round(units * hit.nav * 100) / 100;
          if (s.nav !== hit.nav || s.value !== value) changed = true;
          folioAum += value;
          // The borrowed name is kept on the holding once it has priced it, so
          // the client page shows (and prices) the scheme by name too.
          if (named.borrowed) {
            stats.namedFromCode = (stats.namedFromCode ?? 0) + 1;
            changed = true;
            return { ...s, schemeName: named.name, nav: hit.nav, value };
          }
          return { ...s, nav: hit.nav, value };
        }
        // Un-priceable scheme — keep whatever value was there, and account for
        // it, because this is exactly the case that hid a stale book.
        stats.unpriced++;
        stats.unpricedValue += Number(s.value ?? 0);
        if (units > 0) noteUnpriced(stats, f.id, s, units);
        folioAum += Number(s.value ?? 0);
        return s;
      });

      const roundedAum = Math.round(folioAum * 100) / 100;
      if (changed || Number(f.aum ?? 0) !== roundedAum) {
        updates.push(
          sql`(${f.id}::uuid, ${JSON.stringify(next)}::jsonb, ${roundedAum}::numeric)`
        );
        changedFolios++;
      }
    }

    if (updates.length > 0) {
      await tx.execute(sql`
        UPDATE folios f
           SET schemes = v.schemes,
               aum = v.aum,
               updated_at = now()
          FROM (VALUES ${sql.join(updates, sql`, `)}) AS v(id, schemes, aum)
         WHERE f.id = v.id
      `);
    }

    offset += batchSize;
  }

  stats.folios = changedFolios;
  return stats;
}

