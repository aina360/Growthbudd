/**
 * Notional capital gains (the report and both tax package PDFs): a holding whose
 * registrar scheme code is not in AMFI's list is priced from its scheme name.
 */
import { describe, expect, it } from "vitest";
import { loadPrices, notionalByClient, type TxGroup } from "@/lib/tax/firm-gains";

const client = "00000000-0000-4000-8000-000000000001";

// What an RTA transaction file stores: the registrar's own code, and a name with
// no "equity" word in it.
const row = {
  investor_id: client, folio_id: null, folio_number: "1", amc_code: "X", amc_name: "X MF",
  scheme_code: "HGFGPG", scheme_name: "X Top 100 Fund - Regular Plan - Growth",
  type: "purchase", direction: "inflow", units: "1000", nav: "100", amount: "100000", order_date: "2020-01-01",
};

const nav = {
  scheme_code: "100001", nav: "150", nav_date: "2026-12-21",
  scheme_name: "X Top 100 Fund - Regular Plan - Growth", scheme_category: "Equity Scheme - Large Cap Fund",
};

describe("notional capital gains prices", () => {
  it("prices a registrar scheme code from the scheme name", async () => {
    const groups = new Map<string, TxGroup>([
      [client, { investorId: client, name: "Client", pan: null, rmId: null, rows: [{ ...row }], cats: new Map() }],
    ]);
    const answers = [
      [nav],
      [{ ...nav, isin: null, isin_reinvest: null, alt_name: null }], // the NAV index
      [], // no schemes only mfapi lists
    ];
    let reads = 0;
    const tx = { execute: async () => ({ rows: answers[reads++] ?? [] }) };

    const amfi = await loadPrices(tx as never, groups, client);
    const rows = notionalByClient(groups, amfi, 2026);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ unpriced: 0, invested: 100_000, current: 150_000, unrealisedLt: 50_000, ltcgHeadroom: 50_000 });
  });
});
