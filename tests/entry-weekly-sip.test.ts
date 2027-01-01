import { describe, expect, it } from "vitest";
import { WEEKLY_SIP_TYPE, zohoTypeFromValue, zohoValue } from "@/lib/business/zoho-types";
import { isSipLine } from "@/lib/business/entry-options";
import { mftSubforms } from "@/lib/integrations/zoho/writeback/maps";

describe("Weekly SIP as a Business Entry type (We Care)", () => {
  it("is a SIP under its own label", () => {
    expect(zohoTypeFromValue(zohoValue("Weekly SIP"))).toEqual(WEEKLY_SIP_TYPE);
    expect(isSipLine(WEEKLY_SIP_TYPE.txnType, WEEKLY_SIP_TYPE.label)).toBe(true);
  });

  it("goes to Zoho as a SIP", () => {
    const line = { product_type: "mutual_fund", txn_type: "sip", type_label: "Weekly SIP", amount: "1000", scheme_name: "A Fund", notes: null, sort_order: 0, sip_date: null, frequency: "weekly" };
    expect(mftSubforms([line as never], { scheme: () => null } as never).sip[0].Type_SIP).toBe("SIP");
  });
});
