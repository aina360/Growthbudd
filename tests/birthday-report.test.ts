/** The Birthday report: date ranges, the list's wording and the two files. */
import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { ALL_REPORTS } from "@/lib/reports/catalog";
import { canDownloadBirthdays, canSeeBirthdays, type BirthdayList } from "@/lib/reports/birthdays";
import {
  birthdayFileName,
  birthdayWindow,
  monthRange,
  rangeTitle,
  resolveBirthdayRange,
  showDob,
} from "@/lib/reports/birthdays-core";
import { birthdayAoa, birthdayXlsx, renderBirthdayPdf } from "@/lib/reports/birthdays-file";

const list: BirthdayList = {
  total: 1,
  show: { mobile: true, email: true, year: true },
  rows: [{ id: "1", name: "Asha Shah", mobile: "9876543210", email: "asha@example.com", dob: "1980-01-05", cfe: "Ravi Mehta" }],
};
const firm = { name: "Test Firm", arn: "1", logoUrl: null, primaryColor: null, secondaryColor: null };

describe("birthday report dates", () => {
  const range = (from: string, to: string) => ({ from, to });

  it("opens on this month", () => {
    expect(resolveBirthdayRange(null, null, "2026-12-31")).toEqual(range("2026-12-01", "2026-12-31"));
    expect(resolveBirthdayRange("12", "2026-02-30", "2026-12-31")).toEqual(range("2026-12-01", "2026-12-31"));
    expect(monthRange("2028-02-10")).toEqual(range("2028-02-01", "2028-02-29"));
  });

  it("fills a missing end and swaps dates picked backwards", () => {
    expect(resolveBirthdayRange("2027-03-10", null, "2026-12-31")).toEqual(range("2027-03-10", "2027-03-31"));
    expect(resolveBirthdayRange(null, "2027-03-10", "2026-12-31")).toEqual(range("2027-03-01", "2027-03-10"));
    expect(resolveBirthdayRange("2027-03-10", "2027-03-01", "2026-12-31")).toEqual(range("2027-03-01", "2027-03-10"));
  });

  it("compares day and month only, past the new year too", () => {
    expect(birthdayWindow(range("2026-12-15", "2027-01-15"))).toEqual({ all: false, from: "12-15", to: "01-15", wraps: true });
    expect(birthdayWindow(range("2026-03-10", "2027-03-10")).all).toBe(true);
  });

  it("keeps a 29 February birthday on the 28th in other years", () => {
    expect(birthdayWindow(range("2027-02-01", "2027-02-28")).to).toBe("02-29");
    expect(birthdayWindow(range("2028-02-01", "2028-02-28")).to).toBe("02-28");
  });

  it("names the range", () => {
    expect(rangeTitle(range("2026-12-01", "2026-12-31"))).toBe("Birthdays in December");
    expect(rangeTitle(range("2026-12-15", "2027-01-15"))).toBe("Birthdays from 15 Dec to 15 Jan");
    expect(rangeTitle(range("2027-01-05", "2027-01-05"))).toBe("Birthdays on 5 Jan");
    expect(rangeTitle(range("2026-01-01", "2027-06-01"))).toBe("Birthdays in the whole year");
    expect(birthdayFileName(range("2026-12-15", "2027-01-15"))).toBe("client-birthdays-15-dec-to-15-jan");
  });

  it("writes a date of birth as it is, with no time zone", () => {
    expect(showDob("1980-01-05")).toBe("5 Jan 1980");
    expect(showDob("1980-01-05", false)).toBe("5 Jan");
  });
});

describe("birthday report files", () => {
  it("has the five columns", () => {
    expect(birthdayAoa(list)).toEqual([
      ["Name", "Mobile", "Email", "Date of Birth", "CFE"],
      ["Asha Shah", "9876543210", "asha@example.com", "5 Jan 1980", "Ravi Mehta"],
    ]);
  });

  it("leaves out what the licence hides", () => {
    const hidden = { ...list, show: { mobile: false, email: false, year: false } };
    expect(birthdayAoa(hidden)).toEqual([["Name", "Birthday", "CFE"], ["Asha Shah", "5 Jan", "Ravi Mehta"]]);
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
