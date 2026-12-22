/**
 * Tax-harvesting report: the ledger is read a few hundred clients at a time (one
 * read of a large firm's whole ledger passed the statement limit and took the
 * page down), and the figures are the same as before.
 */
import { describe, expect, it } from "vitest";
import { HARVEST_BATCH, scanTaxHarvest } from "@/lib/tax/harvesting";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const buy = (investor: string, nav: number) => ({
  investor_id: investor, folio_id: null, folio_number: "1", amc_code: "X", amc_name: "X MF",
  scheme_code: "100", scheme_name: "X Flexi Cap Fund", scheme_category: "Equity",
  type: "purchase", direction: "inflow", units: "1000", nav: String(nav), amount: String(1000 * nav), order_date: "2020-01-01",
});

describe("scanTaxHarvest", () => {
  it("reads the ledger in batches and keeps every client's figures", async () => {
    const count = HARVEST_BATCH * 2 + 1;
    const clients = Array.from({ length: count }, (_, i) => ({ id: id(i), name: `Client ${i}`, rm_id: null }));
    // The first client has a gain, the last one (alone in the third batch) a loss.
    const answers = [clients, [{ scheme_code: "100", nav: "150", scheme_category: null }], [buy(id(0), 100)], [], [buy(id(count - 1), 200)]];
    let reads = 0;
    const tx = { execute: async () => ({ rows: answers[reads++] ?? [] }) };

    const scan = await scanTaxHarvest(tx as never, { tenantId: id(999_999) });

    expect(reads).toBe(5); // clients, NAVs, three ledger batches
    expect(scan.gains).toHaveLength(1);
    expect(scan.gains[0]).toMatchObject({ investorName: "Client 0", longTermGain: 50_000, harvestable: 50_000, taxSaved: 6_250 });
    expect(scan.losses).toHaveLength(1);
    expect(scan.losses[0]).toMatchObject({ investorName: `Client ${count - 1}`, ltLoss: 50_000, stLoss: 0 });
  });

  it("prices a registrar scheme code from the scheme name, as AUM does", async () => {
    // What an RTA transaction file stores: the registrar's own code, which the
    // AMFI list does not know, and a name with no "equity" word in it.
    const row = { ...buy(id(0), 100), scheme_code: "HGFGPG", scheme_name: "X Top 100 Fund - Regular Plan - Growth", scheme_category: null };
    const nav = { scheme_code: "100001", nav: "150", nav_date: "2026-12-21", scheme_name: "X Top 100 Fund - Regular Plan - Growth", scheme_category: "Equity Scheme - Large Cap Fund" };
    const answers = [
      [{ id: id(0), name: "Client 0", rm_id: null }],
      [nav],
      [row],
      [{ ...nav, isin: null, isin_reinvest: null, alt_name: null }], // the NAV index
      [], // no schemes only mfapi lists
    ];
    let reads = 0;
    const tx = { execute: async () => ({ rows: answers[reads++] ?? [] }) };

    const scan = await scanTaxHarvest(tx as never, { tenantId: id(1) });

    expect(scan.gains).toHaveLength(1);
    expect(scan.gains[0]).toMatchObject({ longTermGain: 50_000, taxSaved: 6_250 });
  });

  it("reads no ledger for a viewer with no clients", async () => {
    let reads = 0;
    const tx = { execute: async () => (reads++, { rows: [] }) };
    const scan = await scanTaxHarvest(tx as never, { tenantId: id(1) });
    expect(reads).toBe(2);
    expect(scan.gains).toEqual([]);
  });
});
