/**
 * My pay: the payroll labels the app copies from the CRM must stay byte-for-byte
 * the CRM's (only the header differs), and the payslip's money / month text must
 * read the way the web payslip prints it.
 */

import { CLAIM_CATEGORIES, CLAIM_STATUS } from "../labels";
import { amountOf, dayLabel, groupIndian, indiaToday, monthName, rupees } from "../format";

declare const __dirname: string;
// eslint-disable-next-line @typescript-eslint/no-var-requires
const fs = require("fs");

function body(copy: string): string {
  const end = copy.indexOf("*/");
  return copy.slice(end + 2).replace(/^\r?\n\r?\n?/, "");
}
const read = (p: string): string | null => { try { return fs.readFileSync(p, "utf8").replace(/\r\n/g, "\n"); } catch { return null; } };
const ROOT = `${__dirname}/../../../../..`;

describe("verbatim copy of src/lib/payroll/labels.ts", () => {
  const src = read(`${ROOT}/src/lib/payroll/labels.ts`);
  // The mobile app can be checked out on its own; then there is nothing to compare with.
  (src == null ? it.skip : it)("matches the CRM", () => {
    expect(body(read(`${__dirname}/../labels.ts`)!)).toBe(src);
  });
  it("offers the categories the claims POST accepts", () => {
    expect(CLAIM_CATEGORIES.map((c) => c.key)).toEqual(["fuel", "travel", "phone", "client_meeting", "office", "training", "other"]);
    expect(CLAIM_STATUS.submitted.label).toBe("Waiting for approval");
  });
});

describe("payslip text", () => {
  it("prints full rupees with Indian grouping, like the web payslip", () => {
    expect(rupees(28000)).toBe("₹28,000");
    expect(rupees(1234567.4)).toBe("₹12,34,567");
    expect(rupees("950")).toBe("₹950");
    expect(rupees(0)).toBe("₹0");
    expect(rupees(-1500)).toBe("-₹1,500");
    expect(rupees(null)).toBe("—");
    expect(rupees("")).toBe("—");
    expect(groupIndian(100000000)).toBe("10,00,00,000");
  });
  it("names the month and the bill day without a time zone", () => {
    expect(monthName("2026-11-01")).toBe("November 2026");
    expect(monthName("2026-01")).toBe("January 2026");
    expect(dayLabel("2026-11-04")).toBe("4 Nov 2026");
  });
  it("reads a typed amount the way the web form does", () => {
    expect(amountOf("1,50,000")).toBe(150000);
    expect(amountOf("₹ 2,500.50")).toBe(2500.5);
    expect(amountOf("")).toBeUndefined();
    expect(amountOf("0")).toBeUndefined();
  });
  it("dates today in India", () => {
    expect(indiaToday(new Date("2026-12-02T18:30:00.000Z"))).toBe("2026-12-03");
    expect(indiaToday(new Date("2026-12-02T18:29:00.000Z"))).toBe("2026-12-02");
  });
});
