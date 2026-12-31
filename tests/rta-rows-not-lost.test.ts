/** Rows and figures a registrar file lost without a word (26 Dec 2026). Pure. */
import { describe, expect, it } from "vitest";
import { parseCsv } from "@/lib/rta/csv";
import { decodeRtaToText } from "@/lib/rta/decode";
import { figure, parseAumStatement } from "@/lib/rta/parsers";
import { parseKfintechFeed } from "@/lib/integrations/cams-feed-parser";
import { planRegister, reopensOnRegister } from "@/lib/rta/sip-match";
import { partialRegisterNote } from "@/lib/rta/sip-left-out";
import { monthlySipAmount } from "@/lib/metrics/sip-frequency";
import { sipNextDue } from "@/lib/sips/next-due";
import { settleLines, type MatchLine, type MatchTxn } from "@/lib/business/rta-match-core";

const csv = (s: string) => decodeRtaToText(Buffer.from(s), "f.csv");

describe("reading a registrar CSV", () => {
  it("keeps a name with an apostrophe and a comma in one cell", () => {
    expect(parseCsv("'D'SOUZA, JOHN','ABCDE1234F','500'")[0]).toEqual(["D'SOUZA, JOHN", "ABCDE1234F", "500"]);
    expect(csv("'NAME','PAN','AMT'\n'D'SOUZA, JOHN','ABCDE1234F','500'").split("\n")[1]).toBe("D'SOUZA, JOHN|ABCDE1234F|500");
    expect(parseCsv("'O''Brien','','N BLOCK'")[0]).toEqual(["O'Brien", "", "N BLOCK"]);
  });

  it("joins a row cut in two by a line break inside a quoted cell, and only such a row", () => {
    expect(csv('NAME,ADDR,AMT\nA,"12 Road\nPune",500\nB,X,600').split("\n")).toEqual(["NAME|ADDR|AMT", "A|12 Road Pune|500", "B|X|600"]);
    expect(csv('NAME,ADDR,AMT\nA,"12 Road\nB,X,600\nC,Y,700').split("\n").slice(-2)).toEqual(["B|X|600", "C|Y|700"]);
  });

  it("a pipe inside a cell does not become a column", () => {
    expect(csv("A,B,C\nx|y,2,3").split("\n")[1]).toBe("x/y|2|3");
  });
});

describe("the transaction feed", () => {
  const H = "FOLIO|SCHEME_CODE|SCHEME_NAME|TXN_TYPE|TXN_DATE|AMOUNT|UNITS|PAN|TXN_ID|REMARKS";
  it("reads a line whose empty cells at the end were cut off, and reports one that is no transaction", () => {
    const unread: number[] = [];
    const rows = parseKfintechFeed([
      H, "11|S1|Fund|SIP|10/12/2026|5000|10||T1|", "12|S1|Fund|SIP|11/12/2026|6000|11||T2", "13|S1|Fund|SIP|12/12/2026", "Total||||26000|21",
    ].join("\n"), { unread });
    expect(rows.map((r) => r.amount)).toEqual([5000, 6000]);
    expect(unread).toEqual([3]);
  });
});

describe("an AUM statement", () => {
  it("reads 12,50,000.50 as twelve lakh fifty thousand, not 12", () => {
    const [r] = parseAumStatement("FOLIO|SCHEME_CODE|SCHEME_NAME|UNITS|NAV|AUM|BROKER_CODE\n11|S1|Fund|1,234.567|1,012.5|12,50,000.50", "cams");
    expect(r).toMatchObject({ units: 1234.567, nav: 1012.5, aumValue: 1250000.5 });
    expect(figure("1.2e-5")).toBe(0.000012);
  });
});

describe("the SIP register's plan", () => {
  const r = (kind: "live" | "ended" | "transfer", over = {}) => ({ folio: "1", scheme: "S", startDate: "2026-05-10", sipDate: "10", amount: 5000, kind, ...over });
  it("applies transfers, then live rows, then ended ones; finds repeats among the live", () => {
    const p = planRegister([r("ended"), r("live"), r("transfer"), r("live"), r("live", { amount: 3000 })]);
    expect(p.order).toEqual([2, 1, 3, 4, 0]);
    expect([...p.repeats]).toEqual([3]);
  });
  it("opens a SIP only on the registrar's word or a later term", () => {
    const row = { endDate: "2040-01-01" };
    expect(reopensOnRegister({ status: "stopped", remarks: "CAMS: Three consecutive reversals", endDate: null }, row, "2026-12-26")).toBe(true);
    expect(reopensOnRegister({ status: "stopped", remarks: "Client asked", endDate: null }, row, "2026-12-26")).toBe(false);
    expect(reopensOnRegister({ status: "completed", remarks: null, endDate: "2025-01-01" }, row, "2026-12-26")).toBe(true);
    expect(reopensOnRegister({ status: "completed", remarks: null, endDate: "2025-01-01" }, { endDate: "2025-01-01" }, "2026-12-26")).toBe(false);
  });
  it("says when a register is one day's changes", () => {
    expect(partialRegisterNote(1, 3000)).toMatch(/lists only 1 registration; the book holds 3,000/);
    expect(partialRegisterNote(2900, 3000)).toBeNull();
    expect(partialRegisterNote(1, 10)).toBeNull();
  });
  it("a daily SIP is about 21 debits a month, next due on a weekday", () => {
    expect(monthlySipAmount(500, "daily")).toBe(10500);
    const s = { status: "active", frequency: "daily", sipDate: null, startDate: "2026-01-01", endDate: null, nextInstallmentAt: null };
    expect(sipNextDue(s, "2026-12-26").date).toBe("2026-12-28"); // a Saturday
  });
});

describe("booked business", () => {
  const line: MatchLine = { id: "l", investorId: "c", productType: "mutual_fund", businessDate: "2026-12-01", txnType: "sip", schemeName: "HDFC Flexi Cap Fund - Growth", fromSchemeName: null, folioNo: null, amount: 5000 };
  const t: MatchTxn = { id: "t", investorId: "c", type: "sip", status: "rejected", orderDate: "2026-12-05", amount: 20000, schemeName: "HDFC Flexi Cap Fund - Growth", folioNumber: "9", reason: "Insufficient" };
  const s = { today: "2026-12-10", ledgerLast: "2026-12-09", notFoundDays: 7, sipNotFoundDays: 45 };
  it("is not rejected by an older SIP of another amount that failed in the same scheme", () => {
    expect(settleLines([line], [t], [], s)[0].status).toBe("pending");
    expect(settleLines([line], [{ ...t, amount: 5000 }], [], s)[0].status).toBe("rejected");
  });
});
