import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { BUSINESS_TYPE_LABEL, ENTRY_BUSINESS_TYPES, businessTypeSql } from "@/lib/business/entry-options";
import { mftSubforms } from "@/lib/integrations/zoho/writeback/maps";
import { entryCells, entrySheetColumns } from "@/lib/sheet/entries";

const line = { product_type: "mutual_fund", txn_type: "lumpsum", type_label: null, amount: "5000", scheme_name: "A Fund", from_scheme_name: null, asset_class: "equity", from_asset_class: null, notes: null, sort_order: 0, sip_date: null, frequency: null, source_kind: null };
const ctx = { scheme: () => null } as never;
const typeOf = (picked?: string | null) => mftSubforms([line as never], ctx, picked).purchase[0].Type_C;

describe("Business Type on a Business Entry (We Care)", () => {
  it("offers the three the firm asked for", () => {
    expect(ENTRY_BUSINESS_TYPES.map((v) => BUSINESS_TYPE_LABEL[v])).toEqual(["Liquid", "Equity", "Liquid to Equity"]);
    expect(businessTypeSql("e.business_type")).toContain("WHEN 'liquid_to_equity' THEN 'Liquid to Equity'");
  });

  it("goes to Zoho as picked, else as the line's class says", () => {
    expect(typeOf("liquid_to_equity")).toBe("Liquid to Equity");
    expect(typeOf("liquid")).toBe("Liquid");
    expect(typeOf(null)).toBe("Equity");
  });

  it("is a column of the Sheet view", () => {
    const cols = entrySheetColumns({ rows: [], people: [], personName: () => "", statuses: [], platforms: [], associates: null, transactionType: false, businessType: true, cheque: false });
    expect(cols.find((c) => c.key === "businessType")?.title).toBe("Business Type");
    expect(entryCells({ status: "draft", businessType: "liquid" }).businessType).toBe("liquid");
  });

  it("is switched on for We Care alone", () => {
    const sql = readFileSync("drizzle/migrations/0492_wecare_entry_business_type.sql", "utf8");
    expect(sql).toContain("= '249212'");
    expect(sql).toContain("ADD COLUMN IF NOT EXISTS business_type");
  });
});
