/**
 * Export of the MIS boards (lib/reports/board/flatten.ts): each sheet is the
 * table as on screen — subtotal and total rows in place and named, numbers
 * left as numbers.
 */
import { describe, expect, it } from "vitest";
import {
  flattenBackOffice,
  flattenGrowthMis,
  flattenNetSales,
  flattenOtherServices,
  flattenProduction,
  flattenRedemption,
  flattenRmMatrix,
  flattenSif,
  pctOf,
} from "@/lib/reports/board/flatten";

describe("pctOf", () => {
  it("is null without a target and rounds to one decimal", () => {
    expect(pctOf(5, 0)).toBeNull();
    expect(pctOf(1, 3)).toBe(33.3);
    expect(pctOf(150, 100)).toBe(150);
  });
});

describe("board flatteners", () => {
  it("back-office work adds the total row", () => {
    const f = flattenBackOffice({
      period: "2026-10",
      branchId: "b1",
      branchName: "Anand",
      rows: [
        { label: "PMS", online: { value: 100, count: 1 }, offline: { value: 50, count: 2 }, total: { value: 150, count: 3 } },
        { label: "SIP", online: { value: 0, count: 0 }, offline: { value: 20, count: 1 }, total: { value: 20, count: 1 } },
      ],
    });
    expect(f.columns[0].label).toBe("Anand");
    expect(f.rows).toHaveLength(3);
    expect(f.rows[2]).toMatchObject({ particular: "Total", totalValue: 170, totalNo: 4, offlineNo: 3 });
  });

  it("an RM matrix keeps the outside row, the total and the derived Net", () => {
    const f = flattenRmMatrix({
      kind: "sip",
      title: "SIP",
      period: "2026-10",
      asOnLabel: "31/10/2026",
      branchId: "b1",
      branchName: "Anand",
      columns: [
        { key: "gross", label: "Gross" },
        { key: "stop", label: "Stop" },
      ],
      hasNet: true,
      rows: [{ rmId: "u1", name: "Asha", values: [100, 30] }],
      outside: { rmId: null, name: "Outside to our", values: [10, 0] },
      total: { rmId: null, name: "TOTAL", values: [110, 30] },
    });
    expect(f.columns.map((c) => c.label)).toEqual(["Sr.", "Name", "Gross", "Stop", "Net"]);
    expect(f.rows.map((r) => r.name)).toEqual(["Asha", "Outside to our", "TOTAL"]);
    expect(f.rows[0]).toMatchObject({ sr: 1, c0: 100, c1: 30, net: 70 });
    expect(f.rows[1].sr).toBe(2);
    expect(f.rows[2]).toMatchObject({ sr: "", net: 80 });
  });

  it("net sales names each asset row's platform and ends on the grand total", () => {
    const f = flattenNetSales({
      period: "2026-10",
      productType: "mutual_fund",
      rows: [
        { kind: "platform_total", label: "NJ", indent: false, gross: 100, redemption: 40, net: 60 },
        { kind: "asset", label: "Equity", indent: true, gross: 100, redemption: 40, net: 60 },
      ],
      total: { gross: 100, redemption: 40, net: 60 },
    });
    expect(f.rows[0]).toMatchObject({ platform: "NJ", assetClass: "All" });
    expect(f.rows[1]).toMatchObject({ platform: "NJ", assetClass: "Equity" });
    expect(f.rows[2]).toMatchObject({ platform: "Grand Total", net: 60 });
  });

  it("other services: a column per branch, a total row and an all-branches column", () => {
    const f = flattenOtherServices({
      period: "2026-10",
      branches: [
        { id: "a", name: "Anand" },
        { id: "b", name: "Baroda" },
      ],
      rows: [
        { label: "No. of IIN", counts: [2, 3] },
        { label: "SWP", counts: [0, 1] },
      ],
    });
    expect(f.columns.map((c) => c.label)).toEqual(["Sr.", "Particulars", "Anand", "Baroda", "All branches"]);
    expect(f.rows[0]).toMatchObject({ a: 2, b: 3, total: 5 });
    expect(f.rows[2]).toMatchObject({ particular: "Total", a: 2, b: 4, total: 6 });
  });

  it("other services for one branch has no all-branches column", () => {
    const f = flattenOtherServices({ period: "2026-10", branches: [{ id: "a", name: "Anand" }], rows: [{ label: "SWP", counts: [1] }] });
    expect(f.columns.map((c) => c.key)).toEqual(["sr", "particular", "a"]);
  });

  it("redemption repeats the contact owner on every client row and names the subtotals", () => {
    const f = flattenRedemption([
      { kind: "client", owner: "Asha", client: "A", label: null, amount: 10, investorId: "i1" },
      { kind: "client", owner: null, client: "B", label: null, amount: 5 },
      { kind: "rm_total", owner: null, client: null, label: "TOTAL", amount: 15 },
      { kind: "branch_total", owner: null, client: null, label: "Anand", amount: 15 },
      { kind: "firm_total", owner: null, client: null, label: "WCFW Total", amount: 15 },
    ]);
    expect(f.rows[1]).toMatchObject({ owner: "Asha", client: "B", line: "Client" });
    expect(f.rows[2]).toMatchObject({ owner: "Asha", client: "TOTAL", line: "RM total" });
    expect(f.rows[3]).toMatchObject({ client: "Anand", line: "Branch total" });
    expect(f.rows[4].line).toBe("Firm total");
  });

  it("advisor production: both lines, each with its TOTAL", () => {
    const f = flattenProduction({
      fiscalYear: "2026-27",
      advisorId: "u1",
      advisorName: "Asha",
      personal: [{ key: "health", label: "Health", newPrem: 100, renewalPrem: 50 }],
      commercial: [{ key: "motor", label: "Motor", newPrem: 10, renewalPrem: 0 }],
    });
    expect(f.rows).toHaveLength(4);
    expect(f.rows[1]).toMatchObject({ line: "Personal Lines", category: "TOTAL", total: 150, advisor: "Asha", fy: "2026-27" });
    expect(f.rows[3]).toMatchObject({ line: "Commercial / General Lines", category: "TOTAL", total: 10 });
  });

  it("SIF rows carry % achieved, null without a target", () => {
    const f = flattenSif([
      { kind: "branch", label: "Anand", scopeType: "branch", scopeId: "a", target: 200, actual: 50, editable: true, indent: false },
      { kind: "firm_total", label: "WCFW Total", scopeType: null, scopeId: null, target: 0, actual: 50, editable: false, indent: false },
    ]);
    expect(f.rows[0].pct).toBe(25);
    expect(f.rows[1].pct).toBeNull();
  });

  it("growth MIS leaves out a panel that did not load", () => {
    const f = flattenGrowthMis(
      null,
      null,
      {
        period: "2026-10",
        productType: "__all__",
        rows: [{ kind: "platform_total", label: "NJ", indent: false, gross: 10, redemption: 0, net: 10 }],
        total: { gross: 10, redemption: 0, net: 10 },
      }
    );
    expect(f.rows.map((r) => r.section)).toEqual(["Net Sales", "Net Sales"]);
    expect(f.rows[1]).toMatchObject({ item: "Total", net: 10 });
    expect(flattenGrowthMis(null, null, null).rows).toEqual([]);
  });
});
