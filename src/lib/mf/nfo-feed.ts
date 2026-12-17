/**
 * Daily import of the NFOs open on AMFI (portal.amfiindia.com/nfo.aspx) into
 * nfo_schemes, so a proposal can recommend one (the proposal's scheme picker
 * lists open NFOs beside the firm's Scheme Master). AMFI publishes no NFO
 * file: the list page links one detail page per offer (lib/mf/nfo-core.ts).
 * Run by the worker after the NAV refresh; `tsx scripts/refresh-nfos.ts` by hand.
 */

import { sql } from "drizzle-orm";
import { withSystem } from "@/db/client";
import { NFO_BASE, nfoIdsFromList, parseNfoDetail, type NfoRecord } from "./nfo-core";

const UA = { "user-agent": "Mozilla/5.0 (compatible; mfd-platform/nfo-feed)" };
const MAX_OFFERS = 120;

async function get(url: string): Promise<string> {
  const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`AMFI NFO page HTTP ${res.status}`);
  return await res.text();
}

export async function refreshNfos(): Promise<{ listed: number; written: number; failed: number }> {
  const list = await get(NFO_BASE);
  // A page that no longer looks like the NFO page must fail loudly, not
  // quietly report "no NFOs open".
  if (!/New Fund Offer/i.test(list)) throw new Error("AMFI NFO page changed: heading not found");
  const ids = nfoIdsFromList(list).slice(0, MAX_OFFERS);

  const records: NfoRecord[] = [];
  let failed = 0;
  for (const id of ids) {
    try {
      const r = parseNfoDetail(id, await get(`${NFO_BASE}?intId=${id}`));
      if (r) records.push(r);
      else failed++;
    } catch {
      failed++;
    }
    await new Promise((r) => setTimeout(r, 250)); // be gentle with AMFI's portal
  }
  if (ids.length && !records.length) throw new Error(`AMFI NFO pages unreadable (${ids.length} listed, none parsed)`);

  await withSystem(async (tx) => {
    for (const r of records) {
      await tx.execute(sql`
        INSERT INTO nfo_schemes (amfi_id, amc_name, scheme_name, objective, scheme_type, scheme_category,
                                 opens_on, closes_on, offer_price, min_amount, website, sid_url, last_seen_at)
        VALUES (${r.amfiId}, ${r.amcName}, ${r.schemeName}, ${r.objective}, ${r.schemeType}, ${r.schemeCategory},
                ${r.opensOn}::date, ${r.closesOn}::date, ${r.offerPrice}, ${r.minAmount}, ${r.website}, ${r.sidUrl}, now())
        ON CONFLICT (amfi_id) DO UPDATE SET
          amc_name = EXCLUDED.amc_name, scheme_name = EXCLUDED.scheme_name, objective = EXCLUDED.objective,
          scheme_type = EXCLUDED.scheme_type, scheme_category = EXCLUDED.scheme_category,
          opens_on = EXCLUDED.opens_on, closes_on = EXCLUDED.closes_on, offer_price = EXCLUDED.offer_price,
          min_amount = EXCLUDED.min_amount, website = EXCLUDED.website, sid_url = EXCLUDED.sid_url,
          last_seen_at = now()
      `);
    }
  });
  return { listed: ids.length, written: records.length, failed };
}
