import { describe, expect, it } from "vitest";
import { entryTypes, filterEntries, lineTypeLabel, typeCounts } from "@/lib/investors/business-entry-types";

const e = (...t: string[]) => ({ lines: t.map((x) => ({ t: x, a: "1000" })) });

describe("client Business Entries card — type buttons", () => {
  it("labels standard types and keeps a firm's own label as typed", () => {
    expect(lineTypeLabel("sip")).toBe("SIP");
    expect(lineTypeLabel("additional_purchase")).toBe("Additional Purchase");
    expect(lineTypeLabel("Red. Done by Client")).toBe("Red. Done by Client");
    expect(lineTypeLabel("")).toBe("Others");
  });

  it("counts an entry under every type its lines hold, in button order", () => {
    const entries = [e("sip", "lumpsum"), e("sip"), e("redemption"), e("Red. Done by Client"), { lines: null }];
    expect(typeCounts(entries)).toEqual([
      { type: "Lumpsum", count: 1 },
      { type: "SIP", count: 2 },
      { type: "Redemption", count: 1 },
      { type: "Red. Done by Client", count: 1 },
    ]);
  });

  it("filters by type, and All keeps every entry (even one with no lines)", () => {
    const entries = [e("sip", "lumpsum"), e("sip"), e("switch"), { lines: null }];
    expect(filterEntries(entries, "SIP")).toHaveLength(2);
    expect(filterEntries(entries, "Switch")).toHaveLength(1);
    expect(filterEntries(entries, "all")).toHaveLength(4);
    expect(entryTypes(entries[0])).toEqual(["SIP", "Lumpsum"]);
  });
});
