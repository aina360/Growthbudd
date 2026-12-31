import * as XLSX from "xlsx";
import { describe, expect, it } from "vitest";
import { mergeDocuments, uploadsOf } from "@/lib/insurance/claim-process/files";
import { cleanFields, fieldsOf } from "@/lib/insurance/claim-process/fields";
import { cellText, claimOfRow, guessClaimColumns } from "@/lib/insurance/claim-process/import-core";

describe("a sheet of claims", () => {
  it("knows its columns by their headings, and leaves the ones it does not know", () => {
    expect(guessClaimColumns(["Insured Name", "WCFW Claim", "Claim No.", "Claim Intimation Date", "Settlement Amount", "Favourite colour"])).toEqual({
      "Insured Name": "client_name", "WCFW Claim": "claim_title", "Claim No.": "claim_no", "Claim Intimation Date": "intimation_date", "Settlement Amount": "settlement_amount",
    });
  });
  const map = { A: "client_name", B: "claim_date", C: "claim_amount", D: "status", E: "claim_title", F: "settlement_amount", G: "settlement_date" };
  it("reads a row as a claim", () => {
    const r = claimOfRow({ A: "Asha Shah", B: "03/04/2026", C: "Rs. 1,20,000/-", D: "Surveyor Appointed", E: "Car hit a pole" }, map);
    expect(r).toMatchObject({ claim: { claimant: "Asha Shah", intimationDate: "2026-04-03", claimed: 120000, status: "under_process", details: { claimTitle: "Car hit a pole", recentStatus: "Surveyor Appointed" } } });
  });
  it("says what is wrong with a row", () => {
    expect(claimOfRow({ B: "03/04/2026" }, map)).toEqual({ error: "No insured name" });
    expect(claimOfRow({ A: "X", B: "soon" }, map)).toEqual({ error: 'Claim date "soon" is not a date' });
    expect(claimOfRow({ A: "X", C: "about 5" }, map)).toEqual({ error: 'Claimed amount "about 5" is not an amount' });
    expect(claimOfRow({ A: "X", D: "Settled", F: "10" }, map)).toMatchObject({ error: expect.stringMatching(/settled amount and the settlement date/) });
  });
  it("never swaps a day and a month, in a workbook or a CSV", () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["When"], [new Date(2026, 3, 3)]], { cellDates: true }), "S");
    const first = (b: Buffer) => {
      const w = XLSX.read(b, { type: "buffer", cellDates: true, raw: true });
      return cellText(XLSX.utils.sheet_to_json<Record<string, unknown>>(w.Sheets[w.SheetNames[0]], { raw: true })[0].When);
    };
    expect(first(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }))).toBe("2026-04-03");
    expect(first(Buffer.from("When\n05/04/2026\n"))).toBe("05/04/2026");
  });
});

describe("a claim's files and fields", () => {
  it("keeps the uploaded files whatever list is saved, and takes none from it", () => {
    const file = { fileId: "f1", name: "bill.pdf" }, link = { name: "Form", url: "https://x.test" };
    expect(mergeDocuments([file, link], [])).toEqual([file]);
    expect(mergeDocuments([file], [{ fileId: "made-up", name: "x" }, link])).toEqual([file, link]);
    expect(uploadsOf(null)).toEqual([]);
  });
  it("has a title and a stage on every kind, and keeps a loss type of one's own", () => {
    for (const f of ["health", "motor", "other"] as const) expect(fieldsOf(f).map((x) => x.key)).toEqual(expect.arrayContaining(["claimTitle", "recentStatus"]));
    expect(cleanFields({ lossType: "Rat damage", recentStatus: "Survey done" })).toEqual({ set: { lossType: "Rat damage", recentStatus: "Survey done" } });
  });
});
