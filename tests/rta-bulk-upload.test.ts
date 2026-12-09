import { describe, expect, it } from "vitest";
import { uploadOrder, tallyBatch } from "@/lib/rta/bulk-order";
import { classifyMailback } from "@/lib/rta/classify-mailback";

// The bulk uploader recognises each file by NAME (as the mailbox does) and queues the batch in an order that
// cannot spoil the outcome: masters first, snapshots oldest-first so the newest wins.
describe("bulk upload — recognising real registrar file names", () => {
  const cases: Array<[string, string | null, string | null]> = [
    ["MFSD313_WSREG8210972_10142260.zip", "kfintech", "monthly_sip_book"],
    ["MFSD243_WSREG1234.zip", "kfintech", "monthly_sip_book"],
    ["MFSD307_WBTRN29232610_0949119.zip", "kfintech", "daily_transaction_feed"],
    ["MFSD211_WBMST10224918.zip", "kfintech", "folio_master_dump"],
    ["MFSD203_x.zip", "kfintech", "cas_holdings"],
    ["HBCNPH4V3CAEOG6H1Y0HGCDDOP233205696R49.zip", "cams", "monthly_sip_book"],
    ["WBR22_AUM.zip", "cams", "monthly_aum_statement"],
    ["WBR2_trxn.zip", "cams", "daily_transaction_feed"],
    // A CAMS static master with balance: the report code carries a variant letter and the name has no "WBR".
    ["20112026150728_232184868R9C.csv", "cams", "folio_master_dump"],
    ["2KSLIIHMLF3UGO8FGN6BNTCYH9GBKQAQ233180973R9A.zip", "cams", "folio_master_dump"],
    // Not recognisable by name: the person is asked, never guessed for.
    ["CHBCNPH4V3CAEOG6H1Y0HGCDD.zip", null, null],
    ["DistributorManual.pdf.csv", null, null],
    ["MFSD331_WSTPT694336_0718237168783PT69433684.zip", null, null],
  ];
  for (const [name, source, kind] of cases) {
    it(`${name} → ${source ?? "ask"}`, () => {
      const c = classifyMailback(name, null, null);
      expect(c?.source ?? null).toBe(source);
      expect(c?.kind ?? null).toBe(kind);
    });
  }

  it("a code glued to more characters is still not a variant (R29 is not R2)", () => {
    expect(classifyMailback("report_R29XYZ.zip", null, null)).toBeNull();
  });
});

describe("bulk upload — queue order", () => {
  const f = (name: string, kind: string | null, day: number) => ({ name, kind, lastModified: Date.UTC(2026, 10, day) });

  it("masters first, then the other kinds, the SIP register last among them", () => {
    const out = uploadOrder([
      f("sip.zip", "monthly_sip_book", 1),
      f("trx.zip", "daily_transaction_feed", 1),
      f("master.zip", "folio_master_dump", 9),
      f("aum.zip", "monthly_aum_statement", 1),
      f("hold.zip", "cas_holdings", 1),
      f("rej.zip", "sip_rejection_report", 1),
    ]).map((x) => x.name);
    expect(out).toEqual(["master.zip", "hold.zip", "aum.zip", "trx.zip", "sip.zip", "rej.zip"]);
  });

  it("within a kind the OLDEST comes first, so the newest snapshot is processed last and wins", () => {
    const out = uploadOrder([f("c.zip", "monthly_sip_book", 20), f("a.zip", "monthly_sip_book", 2), f("b.zip", "monthly_sip_book", 11)]).map((x) => x.name);
    expect(out).toEqual(["a.zip", "b.zip", "c.zip"]);
  });

  it("an unrecognised kind goes last, and an input is never mutated", () => {
    const input = [f("z.zip", null, 1), f("m.zip", "folio_master_dump", 1)];
    expect(uploadOrder(input).map((x) => x.name)).toEqual(["m.zip", "z.zip"]);
    expect(input.map((x) => x.name)).toEqual(["z.zip", "m.zip"]);
  });
});

describe("bulk upload — tally", () => {
  it("counts each outcome and treats anything not yet finished as waiting", () => {
    expect(tallyBatch(["completed", "completed", "partial", "rejected", "failed", "uploaded", "parsing", undefined, null])).toEqual({
      imported: 2, partly: 1, refused: 1, failed: 1, waiting: 4,
    });
  });
});
