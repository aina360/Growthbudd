/** The Birthday report: month ranges, the list's wording and the two files. */
import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { ALL_REPORTS } from "@/lib/reports/catalog";
import { canDownloadBirthdays, canSeeBirthdays, type BirthdayList } from "@/lib/reports/birthdays";
import { monthsOf, rangeLabel, resolveMonthRange, showDob } from "@/lib/reports/birthdays-core";
import { birthdayAoa, birthdayXlsx, renderBirthdayPdf } from "@/lib/reports/birthdays-file";

const list: BirthdayList = {
  total: 1,
  show: { mobile: true, email: true, year: true },
  rows: [{ id: "1", name: "Asha Shah", mobile: "9876543210", email: "asha@example.com", dob: "1980-01-05" }],
};
const firm = { name: "Test Firm", arn: "1", logoUrl: null, primaryColor: null, secondaryColor: null };

describe("birthday report months", () => {
  it("opens on this month", () => {
    expect(resolveMonthRange(null, null, "2026-12-31")).toEqual({ from: 12, to: 12 });
    expect(resolveMonthRange("13", "0", "2026-12-31")).toEqual({ from: 12, to: 12 });
    expect(resolveMonthRange("3", null, "2026-12-31")).toEqual({ from: 3, to: 3 });
  });

  it("runs across the new year", () => {
    expect(monthsOf({ from: 11, to: 2 })).toEqual([11, 12, 1, 2]);
    expect(monthsOf({ from: 5, to: 5 })).toEqual([5]);
    expect(monthsOf({ from: 1, to: 12 })).toHaveLength(12);
    expect(rangeLabel({ from: 11, to: 2 })).toBe("November to February");
  });

  it("writes a date of birth as it is, with no time zone", () => {
    expect(showDob("1980-01-05")).toBe("5 Jan 1980");
    expect(showDob("1980-01-05", false)).toBe("5 Jan");
  });
});

describe("birthday report files", () => {
  it("has the four columns", () => {
    expect(birthdayAoa(list)).toEqual([
      ["Name", "Mobile", "Email", "Date of Birth"],
      ["Asha Shah", "9876543210", "asha@example.com", "5 Jan 1980"],
    ]);
  });

  it("leaves out what the licence hides", () => {
    const hidden = { ...list, show: { mobile: false, email: false, year: false } };
    expect(birthdayAoa(hidden)).toEqual([["Name", "Birthday"], ["Asha Shah", "5 Jan"]]);
  });

  it("keeps the mobile as text in Excel", () => {
    const wb = XLSX.read(birthdayXlsx(list), { type: "buffer" });
    expect(XLSX.utils.sheet_to_json(wb.Sheets.Birthdays, { header: 1 })[1]).toContain("9876543210");
  });

  it("makes a PDF that runs to further pages, and one with nobody", async () => {
    const many = { ...list, total: 200, rows: Array.from({ length: 200 }, (_, i) => ({ ...list.rows[0], id: String(i) })) };
    for (const l of [many, { ...list, total: 0, rows: [] }]) {
      const pdf = await renderBirthdayPdf(l, firm, ["Birthdays in January"]);
      expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
    }
  });
});

describe("who gets it", () => {
  const as = (role: string) => ({ roles: [role], permissions: null }) as any;

  it("is listed only for a firm with the switch", () => {
    expect(ALL_REPORTS.find((r) => r.key === "birthdays")).toMatchObject({ flag: "birthdayReport", href: "/dashboard/reports/birthdays" });
  });

  it("shows the list to whoever sees clients, and the file to whoever may bulk export them", () => {
    expect(canSeeBirthdays(as("rm"))).toBe(true);
    expect(canDownloadBirthdays(as("rm"))).toBe(false);
    expect(canDownloadBirthdays(as("owner"))).toBe(true);
    expect(canSeeBirthdays(as("marketing"))).toBe(false);
  });
});
