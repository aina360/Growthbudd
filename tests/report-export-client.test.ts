/** A report's Excel file names the client, and a grouped one lists its records. */

import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { CATALOGS } from "@/lib/filter/catalog";
import { sheetsToXlsx, clientColumn, detailedAoa, fileColumns, recordColumns } from "@/lib/reports/workbook";
import { barPick, viewNarrowing } from "@/lib/reports/view";

describe("the client in a report's file", () => {
  it("can be named wherever a row belongs to a client", () => {
    // The report builder's modules that hang off a client (the other catalogs are list filters).
    for (const subject of ["task", "transaction", "sip", "insurance", "goal", "service_request", "claim", "review_meeting", "business_line", "equity_dmat", "new_client", "sip_rejection", "client_gap"]) {
      expect(CATALOGS[subject], subject).toBeTruthy();
      expect(clientColumn(subject), subject).toBeTruthy();
    }
    expect(clientColumn("investor")).toBe("name");
    expect(clientColumn("business_line")).toBe("client_name");
  });

  it("is added to a detailed report that did not choose it", () => {
    expect(fileColumns("sip", ["scheme_name", "amount"])).toEqual(["client_name", "scheme_name", "amount"]);
    expect(fileColumns("business_line", ["scheme_name", "client_name"])).toEqual(["scheme_name", "client_name"]);
    expect(fileColumns("investor", ["email"])).toEqual(["name", "email"]);
  });

  it("is on a grouped report's records, beside what it is grouped by", () => {
    expect(recordColumns("business_line", ["owner_name", "business_date@month"], ["sip_amount", "owner_name"])).toEqual([
      "owner_name", "business_date", "client_name", "sip_amount",
    ]);
  });

  it("keeps money a number, says when records were left out, and writes both sheets", () => {
    const aoa = detailedAoa({
      kind: "detailed",
      columns: [{ key: "client_name", label: "Client", type: "string" }, { key: "amount", label: "Amount (₹)", type: "currency" }],
      rows: [{ client_name: "A Client", amount: "5000.00" }],
      total: 3,
      linkBase: null,
    });
    expect(aoa[1]).toEqual(["A Client", 5000]);
    expect(aoa[2][0]).toContain("1 of 3");
    const wb = XLSX.read(sheetsToXlsx([{ name: "Report", aoa: [["Owner / RM"]] }, { name: "Records", aoa }]), { type: "buffer" });
    expect(wb.SheetNames).toEqual(["Report", "Records"]);
    expect(XLSX.utils.sheet_to_csv(wb.Sheets.Records)).toContain("A Client");
  });
});

describe("the file follows the filter bar", () => {
  it("narrows by the bar's dates and branch, as the screen does", () => {
    const bar = barPick(new URLSearchParams("format=xlsx&dateField=business_date&from=2026-12-01&to=2026-12-31&branch=Anand&details=0"));
    const text = JSON.stringify(viewNarrowing("business_line", null, bar));
    for (const part of ["business_date", "2026-12-01", "2026-12-31", "branch_name", "Anand"]) expect(text).toContain(part);
    expect(viewNarrowing("business_line", null, barPick(new URLSearchParams("format=csv")))).toBeNull();
  });
});
