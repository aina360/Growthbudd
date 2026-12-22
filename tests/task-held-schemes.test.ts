import { describe, it, expect } from "vitest";
import { clearedHeld, heldColumnOf, heldKindOf, holdingOptions, matchHeld, rejectedSipOptions, uniqueHeld, type HeldScheme } from "@/lib/tasks/held-schemes";

const held = (schemeName: string, folio: string, amount: number | null = null): HeldScheme => ({
  schemeName, folio, amount, amcName: "", category: "", frequency: null, date: null,
});

const position = (schemeName: string, folio: string, netUnits: number, currentValue: number | null = null) => ({
  schemeName, schemeCode: null, amcName: "HDFC", folioNumber: folio, folioNumbers: [folio], netUnits, currentValue,
});

describe("which of the client's schemes a task request picks from", () => {
  it("uses their holdings, SIPs or rejected SIPs by request", () => {
    expect(heldKindOf("redemption")).toBe("holding");
    expect(heldKindOf("additional_purchase")).toBe("holding");
    expect(heldKindOf("sip_modification")).toBe("sip");
    expect(heldKindOf("sip_stop")).toBe("sip");
    expect(heldKindOf("sip_rejection_followup")).toBe("rejected_sip");
    expect(heldKindOf("swp")).toBe("holding");
    expect(heldKindOf("switch")).toBe("holding");
    expect(heldKindOf("stp")).toBe("holding");
    // A new investment searches the Scheme Master.
    expect(heldKindOf("purchase")).toBeNull();
    expect(heldKindOf("sip_registration")).toBeNull();
    expect(heldKindOf("")).toBeNull();
  });

  it("fills a switch or STP's From scheme, leaving the To scheme to the search", () => {
    expect(heldColumnOf("switch")).toBe("fromScheme");
    expect(heldColumnOf("stp")).toBe("fromScheme");
    expect(heldColumnOf("swp")).toBe("scheme");
    expect(heldColumnOf("redemption")).toBe("scheme");
    expect(heldColumnOf("purchase")).toBeNull();
    expect(clearedHeld("switch")).toEqual({ fromSchemeName: "", fromSchemeCode: "", folio: "" });
    expect(clearedHeld("swp")).toEqual({ schemeName: "", schemeCode: "", amcName: "", assetCategory: "", folio: "" });
    expect(clearedHeld("purchase")).toEqual({});
  });

  it("lists bounced SIPs first for a rejection follow-up, then the running ones once", () => {
    const options = rejectedSipOptions([held("Z Fund", "9", 500)], [held("A Fund", "1", 1000), held("z fund", "9", 500)]);
    expect(options.map((r) => r.schemeName)).toEqual(["Z Fund", "A Fund"]);
    expect(rejectedSipOptions([], [held("A Fund", "1", 1000)]).map((r) => r.schemeName)).toEqual(["A Fund"]);
  });

  it("lists only what is still held, with its folio", () => {
    const options = holdingOptions([
      position("HDFC Flexi Cap", "111/22", 12.5),
      position("HDFC Liquid", "111/22", 0),
      position("Axis Bluechip", "900", 0, 5000),
    ]);
    expect(options.map((o) => [o.schemeName, o.folio])).toEqual([
      ["HDFC Flexi Cap", "111/22"],
      ["Axis Bluechip", "900"],
    ]);
  });

  it("keeps two folios, and two SIP amounts, apart but drops repeats", () => {
    const rows = [held("B Fund", "2", 1000), held("A Fund", "1", 5000), held("A Fund", "1", 2000), held("a fund", "1", 5000), held("", "3")];
    expect(uniqueHeld(rows, "sip").map((r) => [r.schemeName, r.amount])).toEqual([["A Fund", 5000], ["A Fund", 2000], ["B Fund", 1000]]);
    // A bounced SIP is one entry per scheme and folio: the first (newest) wins.
    expect(uniqueHeld(rows, "rejected_sip").map((r) => r.amount)).toEqual([5000, 1000]);
  });

  it("finds the option a row stands for, by folio first", () => {
    const options = [held("A Fund", "1"), held("A Fund", "2")];
    expect(matchHeld(options, "A Fund", "2")).toBe(1);
    expect(matchHeld(options, "a fund", "typed by hand")).toBe(0);
    expect(matchHeld(options, "C Fund", "1")).toBe(-1);
    expect(matchHeld(options, "", "1")).toBe(-1);
  });
});
