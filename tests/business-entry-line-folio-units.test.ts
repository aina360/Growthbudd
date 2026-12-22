/**
 * Business Entries (2026-12-21): Folio no. is typed on each scheme row, not once on the
 * entry; a Redemption row takes Units, or "All units" (migration 0393), like a Task's.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LineInput } from "@/lib/business/entry-input";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const base = { schemeName: "Fund A", txnType: "redemption" as const, amount: 0 };

describe("Business entry line: units and all units", () => {
  it("the line input accepts units and the all-units flag", () => {
    expect(LineInput.parse({ ...base, units: 12.5 })).toMatchObject({ units: 12.5 });
    expect(LineInput.parse({ ...base, allUnits: true })).toMatchObject({ allUnits: true });
    expect(LineInput.parse({ ...base, folioNo: "123/45" })).toMatchObject({ folioNo: "123/45" });
  });

  it("the flag has a column, written on create and on edit", () => {
    expect(read("src/db/schema/business_entries.ts")).toContain('allUnits: boolean("all_units")');
    expect(read("drizzle/migrations/0393_business_entry_all_units.sql")).toContain("all_units boolean NOT NULL DEFAULT false");
    expect(read("src/lib/business/create-entry.ts")).toContain("allUnits: l.allUnits === true");
    expect(read("src/app/api/business-entries/[id]/route.ts")).toContain("replaceEntryLines("); // the same writer
  });
});

describe("Business entry form", () => {
  const form = read("src/components/business/BusinessEntryForm.tsx");

  it("has no Folio box in the header, but one on every scheme row", () => {
    expect(form).not.toContain("Folio no. (optional)");
    expect(form).toContain('<Label sm>Folio no.');
    expect(form).toContain("patchLine(i, { folioNo: e.target.value })");
  });

  it("an entry saved with one folio keeps it on its rows", () => {
    expect(form).toContain('folioNo: l.folioNo ?? initial?.folioNo ?? ""');
  });

  it("a redemption row has Units and All units, and may go without an amount", () => {
    expect(form).toContain('l.txnType === "redemption" || l.allUnits');
    expect(form).toContain("All units");
    expect(form).toContain('const byUnits = (l: Line) => l.txnType === "redemption"');
    expect(form).toContain("filter(lineReady)");
  });
});
