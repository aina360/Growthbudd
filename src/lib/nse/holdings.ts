/**
 * What a client holds, matched to NSE's codes by ISIN — so a redemption,
 * switch, STP or SWP picks a holding instead of typing a folio and searching
 * for the scheme. Shared by the client page and the client's own login.
 * Server only; runs on the caller's transaction, one query at a time.
 */
import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";

export type NseHolding = {
  key: string;
  folioNo: string;
  schemeName: string;
  isin: string | null;
  units: number | null;
  value: number | null;
  /** Null when NSE's list has no redeemable scheme with this ISIN. */
  nseSchemeCode: string | null;
  amcCode: string | null;
};

type FolioRow = { folio_number: string; schemes: Array<{ schemeName?: string; isin?: string; units?: number; value?: number }> | null };

export async function loadNseHoldings(tx: Tx, tenantId: string, investorId: string): Promise<NseHolding[]> {
  const folios = (await tx.execute(sql`SELECT folio_number, schemes FROM folios WHERE tenant_id = ${tenantId}::uuid AND investor_id = ${investorId}::uuid AND closed_at IS NULL`)).rows as FolioRow[];
  const isins = [...new Set(folios.flatMap((f) => (f.schemes ?? []).map((s) => s?.isin ?? "").filter(Boolean)))];
  const codes = new Map<string, { code: string; amc: string | null }>();
  if (isins.length) {
    // The fund's plain code: -L0 / -L1 are for same-day purchases only.
    const r = await tx.execute(sql`
      SELECT DISTINCT ON (isin) isin, scheme_code, amc_code FROM nse_schemes
       WHERE tenant_id = ${tenantId}::uuid AND redemption_allowed AND isin IN (${sql.join(isins.map((i) => sql`${i}`), sql`, `)})
       ORDER BY isin, (scheme_code ~* '-L[01]$'), min_purchase NULLS LAST, scheme_code`);
    for (const x of r.rows as Array<{ isin: string; scheme_code: string; amc_code: string | null }>) codes.set(x.isin, { code: x.scheme_code, amc: x.amc_code });
  }
  const out: NseHolding[] = [];
  for (const f of folios)
    for (const s of f.schemes ?? []) {
      if (!s) continue;
      const units = s.units != null ? Number(s.units) : null;
      if (!(units ?? Number(s.value ?? 0))) continue;
      const hit = s.isin ? codes.get(s.isin) : undefined;
      out.push({
        key: `${f.folio_number}|${s.isin ?? s.schemeName}`,
        folioNo: f.folio_number,
        schemeName: s.schemeName ?? "Scheme",
        isin: s.isin ?? null,
        units,
        value: s.value != null ? Number(s.value) : null,
        nseSchemeCode: hit?.code ?? null,
        amcCode: hit?.amc ?? null,
      });
    }
  return out.sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
}
