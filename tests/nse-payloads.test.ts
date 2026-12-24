/**
 * NSE MF Invest request bodies and answers (lib/nse/payloads.ts) — the shapes
 * NSE's protocol v1.9.6 prints, and the rules that guard an order before it
 * leaves the CRM. Pure: no database, no network.
 */
import { describe, expect, it } from "vitest";
import {
  addDaysIso,
  dmy,
  isoFromNse,
  mandatePayload,
  mandateStatusFromReport,
  maskAccount,
  newMemberRef,
  orderCancelPayload,
  orderPayload,
  orderStatusFromReport,
  parseSchemeMaster,
  readCancelAnswer,
  readOrderAnswer,
  readRegAnswer,
  readReport,
  readUccMatch,
  validateMandate,
  validateOrder,
  validateXsip,
  xsipCancelPayload,
  xsipPayload,
  xsipStatusFromReport,
  type OrderInput,
  type XsipInput,
} from "@/lib/nse/payloads";

const base: OrderInput = {
  kind: "purchase",
  clientCode: "H30350",
  schemeCode: "AXBDGP-GR",
  buySellType: "FRESH",
  amount: 2000,
  dematPhysical: "P",
  euin: "E123456",
  subBrokerArn: null,
  subBrokerCode: null,
  memberUniqueId: "APXXXXXXXXXXXXXXXXXX",
};

describe("formats", () => {
  it("dates", () => {
    expect(dmy("2026-12-16")).toBe("16/12/2026");
    expect(isoFromNse("16/12/2026")).toBe("2026-12-16");
    expect(isoFromNse("16-12-2026")).toBe("2026-12-16");
    expect(isoFromNse(" ")).toBeNull();
    expect(addDaysIso("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDaysIso("2026-03-01", -6)).toBe("2026-02-23");
  });
  it("member reference is 20 characters and unique", () => {
    const a = newMemberRef("P");
    const b = newMemberRef("P");
    expect(a).toHaveLength(20);
    expect(a.startsWith("AP")).toBe(true);
    expect(a).not.toBe(b);
  });
  it("masks an account to its last four", () => {
    expect(maskAccount("1234 5678 9012")).toBe("XXXX9012");
  });
});

describe("purchase / redemption", () => {
  it("builds NSE's purchase body", () => {
    const d = orderPayload(base).transaction_details[0];
    expect(d).toMatchObject({
      scheme_code: "AXBDGP-GR",
      trxn_type: "P",
      buy_sell_type: "FRESH",
      client_code: "H30350",
      demat_physical: "P",
      order_amount: "2000",
      kyc_flag: "Y",
      euin_number: "E123456",
      euin_declaration: "Y",
      min_redemption_flag: "N",
      dpc_flag: "Y",
      all_units: "N",
      redemption_units: "",
      member_unique_id: "APXXXXXXXXXXXXXXXXXX",
    });
  });
  it("no EUIN declares N", () => {
    expect(orderPayload({ ...base, euin: null }).transaction_details[0].euin_declaration).toBe("N");
  });
  it("a folio redemption by units leaves the demat-only minimum flag off, and sends no amount", () => {
    const d = orderPayload({ ...base, kind: "redemption", amount: null, units: 12.5, folioNo: "123/45" }).transaction_details[0];
    expect(d).toMatchObject({ trxn_type: "R", buy_sell_type: "", order_amount: "", redemption_units: "12.5", min_redemption_flag: "N", folio_no: "123/45" });
  });
  it("all units sends neither amount nor units", () => {
    const d = orderPayload({ ...base, kind: "redemption", amount: 500, units: 3, allUnits: true, folioNo: "1" }).transaction_details[0];
    expect(d).toMatchObject({ all_units: "Y", order_amount: "", redemption_units: "" });
  });
  it("validation", () => {
    expect(validateOrder(base)).toEqual([]);
    expect(validateOrder({ ...base, amount: 0 })).toContain("Enter the amount.");
    expect(validateOrder({ ...base, buySellType: "ADDITIONAL" })).toContain("An additional purchase needs the folio number.");
    expect(validateOrder({ ...base, euin: "123456" })[0]).toMatch(/EUIN/);
    const red = { ...base, kind: "redemption" as const, folioNo: "1" };
    expect(validateOrder({ ...red, amount: 100, units: 5 })).toContain("Redeem either all units, a number of units, or an amount.");
    expect(validateOrder({ ...red, amount: null, allUnits: true })).toEqual([]);
    expect(validateOrder({ ...red, folioNo: null })).toContain("A redemption needs the folio number.");
    expect(validateOrder({ ...red, dematPhysical: "C" })[0]).toMatch(/Demat redemptions/);
  });
  it("cancel body", () => {
    expect(orderCancelPayload("4100030", "433120000008", "x")).toEqual({ can_data: [{ client_code: "4100030", order_no: "433120000008", remarks: "x" }] });
  });
});

describe("XSIP", () => {
  const x: XsipInput = {
    clientCode: "H30350",
    memberCode: "4079",
    amcCode: "AXISMUTUALFUND_MF",
    schemeCode: "AXIOGP-GR",
    amount: 3000,
    frequency: "MONTHLY",
    startDate: "2026-12-20",
    installments: 12,
    mandateId: "12",
    firstOrderToday: false,
    dematPhysical: "C",
    euin: "E399871",
    subBrokerArn: null,
    subBrokerCode: null,
    memberUniqueId: "AXXXXXXXXXXXXXXXXXXX",
  };
  it("builds NSE's XSIP body", () => {
    const d = xsipPayload(x).reg_data[0];
    expect(d).toMatchObject({
      amc_code: "AXISMUTUALFUND_MF",
      sch_code: "AXIOGP-GR",
      trans_mode: "D",
      dp_txn_mode: "C",
      start_date: "20/12/2026",
      frequency_type: "MONTHLY",
      frequency_allowed: "1",
      installment_amount: "3000",
      status: "1",
      member_code: "4079",
      installment_no: "12",
      convenience_fee: "0",
      xsip_mandate_id: "12",
      first_order_today: "N",
      isip_mandate: "",
      end_date: "",
      step_up_required: "N",
    });
    expect(xsipPayload({ ...x, dematPhysical: "P" }).reg_data[0]).toMatchObject({ trans_mode: "P", dp_txn_mode: "P" });
  });
  it("validation", () => {
    expect(validateXsip(x, "2026-12-16")).toEqual([]);
    expect(validateXsip({ ...x, startDate: "2026-12-01" }, "2026-12-16")).toContain("The start date cannot be in the past.");
    expect(validateXsip({ ...x, mandateId: "" }, "2026-12-16")).toContain("Pick an approved mandate.");
    expect(validateXsip({ ...x, amcCode: "" }, "2026-12-16")[0]).toMatch(/scheme/);
  });
  it("cancel reason: a listed code, or 13 with text", () => {
    expect(xsipCancelPayload("1001", "1747", "07", "").can_data[0].remarks).toBe("07");
    expect(xsipCancelPayload("1001", "1747", "99", "moving abroad").can_data[0].remarks).toBe("13:(moving abroad)");
  });
});

describe("mandate", () => {
  const m = {
    clientCode: "500231",
    amount: 100000,
    mandateType: "X" as const,
    accountNo: "1234 567890",
    accountType: "SB" as const,
    ifsc: "sbin0000018",
    startDate: "2026-12-16",
    endDate: "2056-12-16",
    memberMandateNo: "AMXXXXXXXXXXXXXXXXXX",
  };
  it("builds NSE's mandate body", () => {
    expect(mandatePayload(m).reg_data[0]).toEqual({
      client_code: "500231",
      amount: "100000",
      mandate_type: "X",
      account_no: "1234567890",
      ac_type: "SB",
      ifsc_code: "SBIN0000018",
      micr_code: "",
      start_date: "16/12/2026",
      end_date: "16/12/2056",
      member_mandate_no: "AMXXXXXXXXXXXXXXXXXX",
    });
  });
  it("validation", () => {
    expect(validateMandate(m, "2026-12-16")).toEqual([]);
    expect(validateMandate({ ...m, ifsc: "BAD" }, "2026-12-16")).toContain("Enter a valid IFSC.");
    expect(validateMandate({ ...m, endDate: "2026-12-16" }, "2026-12-16")).toContain("The end date must be after the start date.");
    expect(validateMandate({ ...m, accountNo: "XXXX1234" }, "2026-12-16")).toContain("Enter the full bank account number.");
  });
});

describe("answers", () => {
  it("order answer", () => {
    expect(readOrderAnswer({ transaction_details: [{ trxn_order_id: "432160000001", trxn_status: "TRXN SUCCESS", trxn_remark: "" }] })).toEqual({
      success: true,
      ref: "432160000001",
      remark: null,
      status: "TRXN SUCCESS",
    });
    expect(readOrderAnswer({ transaction_details: [{ trxn_status: "TRXN FAILED", trxn_remark: "Invalid scheme" }] })?.success).toBe(false);
    expect(readOrderAnswer({})).toBeNull();
  });
  it("registration answer", () => {
    expect(readRegAnswer({ reg_data: [{ reg_id: "202308081000001", reg_status: "REG_SUCCESS", reg_remark: " " }] })).toMatchObject({ success: true, ref: "202308081000001", remark: null });
  });
  it("cancel answer — NSE wraps it in reg_data and spells it two ways", () => {
    expect(readCancelAnswer({ reg_data: [{ can_status: "CAN FAILED", can_remark: "CLIENT CODE : 4100030 does not exist." }] })).toMatchObject({ success: false, remark: "CLIENT CODE : 4100030 does not exist." });
    expect(readCancelAnswer({ can_data: [{ can_status: "CAN_SUCCESS" }] })?.success).toBe(true);
  });
  it("report: no records is an empty list, not an error", () => {
    expect(readReport({ response_status: "S", report_data: [{ a: 1 }] })).toEqual({ ok: true, rows: [{ a: 1 }] });
    expect(readReport({ response_status: "F", error_remark: "No Record Found!!" })).toEqual({ ok: true, rows: [] });
    expect(readReport({ response_status: "F", error_remark: "Date range should be 7 days" })).toEqual({ ok: false, error: "Date range should be 7 days" });
  });
  it("statuses", () => {
    expect(orderStatusFromReport("VALID")).toBe("accepted");
    expect(orderStatusFromReport("INVALID")).toBe("invalid");
    expect(orderStatusFromReport("")).toBeNull();
    expect(mandateStatusFromReport("APPROVED")).toBe("approved");
    expect(mandateStatusFromReport("REJECTED")).toBe("rejected");
    expect(mandateStatusFromReport("RECEIVED BY EXCHANGE")).toBe("pending");
    expect(xsipStatusFromReport("CXL")).toBe("cancelled");
    expect(xsipStatusFromReport("ACTIVE")).toBe("accepted");
    expect(xsipStatusFromReport("PENDING")).toBeNull();
  });
  it("client master row → a UCC with masked banks", () => {
    const m = readUccMatch({
      client_code: "109780",
      primary_holder_first_name: "PARIXIT",
      primary_holder_middle_name: "GIRISHBHAI",
      primary_holder_last_name: "PATEL",
      primary_holder_pan: "dhqpk6568f",
      holding_nature: "JOINT",
      account_type_1: "CB",
      account_no_1: "7857867862",
      ifsc_code_1: "SBIN0000018",
      bank_name_1: "STATE BANK OF INDIA",
      default_bank_flag_1: "NO",
      account_no_2: " ",
    });
    expect(m).toMatchObject({ clientCode: "109780", name: "PARIXIT GIRISHBHAI PATEL", pan: "DHQPK6568F", holding: "JOINT" });
    expect(m?.banks).toEqual([{ index: 1, accountType: "CB", accountMasked: "XXXX7862", ifsc: "SBIN0000018", bankName: "STATE BANK OF INDIA", isDefault: false }]);
  });
});

describe("scheme master", () => {
  it("reads a pipe file by its header names", () => {
    const text = [
      "Unique No|Scheme Code|ISIN|AMC Code|Scheme Name|Purchase Allowed|Minimum Purchase Amount|Additional Purchase Amount|Maximum Purchase Amount|Purchase Amount Multiplier|Redemption Allowed|SIP FLAG",
      "1|AXBDGP-GR|INF846K01CI5|AXISMUTUALFUND_MF|AXIS BANKING & PSU DEBT FUND - GROWTH|Y|5000|1000|99999999|1|Y|Y",
      "2|AXBDGP-GR|DUP|X|Duplicate|Y||||||",
      "3|ESARDP-DR|INF959L01EY7|ESSEL_MF|ESSEL ARBITRAGE|N|||||N|N",
      "",
    ].join("\r\n");
    const rows = parseSchemeMaster(text);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      schemeCode: "AXBDGP-GR",
      isin: "INF846K01CI5",
      amcCode: "AXISMUTUALFUND_MF",
      purchaseAllowed: true,
      redemptionAllowed: true,
      sipAllowed: true,
      minPurchase: 5000,
      additionalMinPurchase: 1000,
      maxPurchase: 99999999,
      purchaseMultiple: 1,
    });
    expect(rows[1]).toMatchObject({ schemeCode: "ESARDP-DR", purchaseAllowed: false, redemptionAllowed: false, sipAllowed: false, minPurchase: null });
    expect(rows[0].raw.scheme_name).toBe("AXIS BANKING & PSU DEBT FUND - GROWTH");
  });
  it("refuses a file it cannot read", () => {
    expect(() => parseSchemeMaster("a|b|c\n1|2|3")).toThrow(/scheme master/);
  });
});
