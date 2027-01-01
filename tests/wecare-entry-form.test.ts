import { describe, expect, it } from "vitest";
import { moveSifLines, offersTxnType } from "@/lib/business/entry-options";
import { isSifType, zohoTypeFromValue, zohoValue } from "@/lib/business/zoho-types";
import { associateOptions, isBusinessMaster, platformOptions, type DropdownRow } from "@/lib/business/dropdowns";
import { mftHead } from "@/lib/integrations/zoho/writeback/maps";

const line = (typeLabel: string, name = typeLabel || "Scheme") => ({ typeLabel, name });
const row = (label: string, sortOrder: number, isActive = true): DropdownRow => ({ key: label, label, sortOrder, isActive });

describe("the shorter Business Entry", () => {
  it("drops the types the firm does not use, only on the short form", () => {
    for (const t of ["additional_purchase", "sip_topup", "other", "switch", "stp", "swp"]) {
      expect(offersTxnType(true, t), t).toBe(false);
      expect(offersTxnType(false, t), t).toBe(true);
    }
    for (const t of ["lumpsum", "sip", "sip_stop", "redemption"]) expect(offersTxnType(true, t), t).toBe(true);
  });

  it("reads SIF and SIF Redemption as a type with its own label", () => {
    expect(zohoTypeFromValue(zohoValue("SIF"))).toEqual({ label: "SIF", txnType: "lumpsum" });
    expect(zohoTypeFromValue(zohoValue("SIF Redemption"))).toEqual({ label: "SIF Redemption", txnType: "redemption" });
    expect(isSifType("COB")).toBe(false);
  });

  it("saves SIF rows typed among mutual funds on a SIF entry", () => {
    const mixed = moveSifLines([{ pt: "mutual_fund", cleaned: [line(""), line("SIF")] }]);
    expect(mixed.map((p) => [p.pt, p.cleaned.map((l) => l.name)])).toEqual([["mutual_fund", ["Scheme"]], ["sif", ["SIF"]]]);
    // Only SIF rows: no empty mutual fund entry is left behind.
    expect(moveSifLines([{ pt: "mutual_fund", cleaned: [line("SIF Redemption")] }]).map((p) => p.pt)).toEqual(["sif"]);
    // Joined to a SIF section already there.
    const both = moveSifLines([{ pt: "sif", cleaned: [line("", "A")] }, { pt: "mutual_fund", cleaned: [line("SIF", "B")] }]);
    expect(both.map((p) => [p.pt, p.cleaned.map((l) => l.name)])).toEqual([["sif", ["A", "B"]]]);
    const none = [{ pt: "mutual_fund", cleaned: [line("")] }];
    expect(moveSifLines(none)).toBe(none);
  });
});

describe("Associate Name and Platform", () => {
  it("lists the names in order, keeping the one an entry already holds", () => {
    expect(isBusinessMaster("business_associate")).toBe(true);
    expect(associateOptions([row("B", 2), row("A", 1), row("Gone", 3, false)], "Gone")).toEqual(["A", "B", "Gone"]);
    expect(associateOptions([])).toEqual([]);
  });

  it("puts platforms with negative orders first", () => {
    expect(platformOptions([row("Physical", 1), row("AMC", -1), row("MFU", -5), row("NSE", -4)])).toEqual(["MFU", "NSE", "AMC", "Physical"]);
  });

  it("sends Zoho its own spelling, and nothing for a name it does not have", () => {
    const ctx = { contact: () => undefined, user: () => undefined } as unknown as Parameters<typeof mftHead>[1];
    const head = (associate_name: string | null) => mftHead({ business_date: "2026-12-31", investor_id: null, rm_id: null, associate_name }, ctx);
    expect(head("Shradhha Patel").Associate_Name).toBe("Shradhha");
    expect(head("Someone New")).not.toHaveProperty("Associate_Name");
    expect(head(null)).not.toHaveProperty("Associate_Name");
  });
});

describe("a new entry's status", () => {
  it("is Confirmed at We Care and Draft elsewhere", async () => {
    const { newEntryStatus } = await import("@/lib/business/entry-options");
    expect(newEntryStatus(true)).toBe("confirmed");
    expect(newEntryStatus(false)).toBe("draft");
  });
});
