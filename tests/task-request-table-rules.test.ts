/**
 * The request table on New task (2026-12-07): what each request's row asks, and
 * the redemption route a flagged firm must give.
 */
import { describe, expect, it } from "vitest";
import { POLICY_TYPES } from "@/db/schema/insurance";
import { INSURANCE_TYPE_GROUPS, PAYMENT_MODE_OPTIONS, asksInsuranceType, asksOldNewDetails, asksPaymentMode, asksStartDate, oldNewLabels, redemptionRouteProblem } from "@/lib/tasks/request-table-rules";
import { emptyLine, lineValuesOf, tableLinesOf } from "@/lib/tasks/line-values";
import { RequestLineInput } from "@/lib/tasks/request-line-input";
import { lineColumns } from "@/lib/tasks/request-lines";
import { REQUEST_TYPE_BY_KEY, requestTypesFor } from "@/lib/tasks/request-types";

describe("each non-financial request's columns", () => {
  it("follows the request picked", () => {
    expect(Object.fromEntries(requestTypesFor("non_financial").map((r) => [r.key, [...lineColumns(r)].sort().join(" ")]))).toEqual({
      kyc_renewal: "mode",
      nominee_update: "folio",
      bank_change: "folio",
      contact_change: "folio",
      folio_consolidation: "folio",
      account_statement: "folio",
      collect_document: "",
      onboarding: "",
      service_other: "folio",
    });
  });

  it("asks old and new details of a bank or address change only", () => {
    expect(requestTypesFor("non_financial").filter((r) => asksOldNewDetails(r.key)).map((r) => r.key)).toEqual(["bank_change", "contact_change"]);
    expect(oldNewLabels("bank_change")).toEqual({ old: "Old bank details", new: "New bank details" });
    expect(oldNewLabels("contact_change").new).toBe("New address / contact");
  });
});

describe("each financial request's columns", () => {
  const cols = (key: string) => [...lineColumns(REQUEST_TYPE_BY_KEY[key])].sort().join(" ");

  it("follows the request picked", () => {
    const plain = "amount folio mode scheme";
    const dated = "amount folio frequency mode scheme sipDay";
    expect(Object.fromEntries(requestTypesFor("financial").map((r) => [r.key, cols(r.key)]))).toEqual({
      purchase: plain,
      additional_purchase: plain,
      redemption: "amount folio mode scheme units",
      switch: "amount folio fromScheme mode scheme units",
      sip_registration: dated,
      sip_modification: dated,
      sip_stop: plain,
      stp: "amount folio frequency fromScheme mode scheme sipDay",
      swp: dated,
      mandate_create: "amount mode",
      mandate_renewal: "amount mode",
      sip_rejection_followup: "amount folio scheme",
      pms: "amount mode scheme",
      aif: "amount mode scheme",
    });
  });
});

describe("each insurance request's columns", () => {
  it("follows the request picked", () => {
    const all = "amount folio mode";
    const money = "amount folio";
    expect(Object.fromEntries(requestTypesFor("insurance").map((r) => [r.key, [...lineColumns(r)].sort().join(" ")]))).toEqual({
      ins_quote: "amount",
      ins_new_policy: "amount mode",
      ins_renewal: all,
      ins_premium_collection: all,
      ins_payment: all,
      ins_endorsement: "folio",
      ins_policy_entry: money,
      ins_claim_intimation: money,
      ins_claim_followup: money,
      ins_pre_post_claim: "folio",
      ins_life_service: money,
      ins_other: "folio",
    });
  });
});

describe("the insurance type column", () => {
  it("is asked on a quote, a proposal and a policy entry only", () => {
    expect(requestTypesFor("insurance").filter((r) => asksInsuranceType(r.key)).map((r) => r.key)).toEqual([
      "ins_quote",
      "ins_new_policy",
      "ins_policy_entry",
    ]);
  });

  it("offers every policy type once", () => {
    const offered = INSURANCE_TYPE_GROUPS.flatMap((g) => g.options.map(([k]) => k));
    expect([...offered].sort()).toEqual([...POLICY_TYPES].sort());
  });
});

describe("the redemption route", () => {
  it("is asked of redemption rows only", () => {
    expect(redemptionRouteProblem({ requestKey: "redemption" }, 1)).toBe("Row 2: choose Online or Offline for the redemption.");
    expect(redemptionRouteProblem({ requestKey: "redemption", mode: "offline" }, 0)).toBeNull();
    expect(redemptionRouteProblem({ requestKey: "purchase" }, 0)).toBeNull();
  });
});

describe("the SIP start date column", () => {
  it("is asked of a SIP registration only", () => {
    expect(requestTypesFor("financial").filter((r) => asksStartDate(r.key)).map((r) => r.key)).toEqual(["sip_registration"]);
  });
});

describe("the mode of payment column", () => {
  const who = { clientId: "11111111-1111-4111-8111-111111111111", clientName: "Asha", members: [] };
  const saved = (requestKey: string) => {
    const row = { ...emptyLine("", requestKey), schemeName: "A Fund", amount: "5000", paymentMode: "upi" as const };
    const r = tableLinesOf([row], who);
    if ("error" in r) throw new Error(r.error);
    return r.lines[0];
  };

  it("is asked where the client's money comes in", () => {
    expect(requestTypesFor("financial").filter((r) => asksPaymentMode(r.key)).map((r) => r.key)).toEqual([
      "purchase",
      "additional_purchase",
      "sip_registration",
      "sip_rejection_followup",
      "pms",
      "aif",
    ]);
    expect(PAYMENT_MODE_OPTIONS.map(([, label]) => label)).toEqual(["Mandate", "UPI", "Cheque", "RTGS/NEFT", "Netbanking"]);
  });

  it("is saved on those rows, comes back when edited, and is dropped elsewhere", () => {
    expect(saved("purchase").paymentMode).toBe("upi");
    expect(RequestLineInput.parse({ ...saved("purchase"), investorId: who.clientId }).paymentMode).toBe("upi");
    expect(lineValuesOf(saved("purchase")).paymentMode).toBe("upi");
    expect(saved("redemption").paymentMode).toBeUndefined();
  });
});
