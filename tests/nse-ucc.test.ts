/**
 * NSE phase 2: client registration (UCC 183 + FATCA), switch / STP / SWP,
 * payment, and the Business Entry an accepted order drafts. Pure functions only.
 */
import { describe, expect, it } from "vitest";
import {
  addressLines,
  draftFromClient,
  fatcaPayload,
  redactUccPayload,
  relationCode,
  splitName,
  stateCode,
  uccPayload,
  validateUcc,
  type ClientForUcc,
} from "@/lib/nse/ucc";
import {
  paymentPayload,
  paymentStatusFrom,
  planCancelPayload,
  planReportPayload,
  readPaymentAnswer,
  readSwitchAnswer,
  stpPayload,
  swpPayload,
  switchPayload,
  validatePayment,
  validateStp,
  validateSwitch,
  validateSwp,
} from "@/lib/nse/payloads";
import { entryDraftFor } from "@/lib/nse/entry-draft";

const TODAY = "2026-12-16";

const base: ClientForUcc = {
  name: "Rahul Kumar Shah",
  pan: "abcde1234f",
  dob: "1985-04-12",
  gender: "M",
  email: "rahul@example.com",
  phone: "+91 98250 12345",
  investorCategory: "individual",
  taxStatus: "Resident Individual",
  occupation: "Salaried",
  incomeRange: "₹15L – ₹50L",
  modeOfHolding: "single",
  birthPlace: "Ahmedabad",
  ckycNumber: null,
  mobileRelation: "Self",
  emailRelation: "Spouse",
  address: { line1: "12 Shanti Kunj Society, Near Vastrapur Lake, Opp. Himalaya Mall", city: "Ahmedabad", state: "Gujarat", pincode: "380015", country: "India" },
  nominees: [{ name: "Priya Shah", relation: "Spouse", dob: "1987-01-02", mobile: "9876543210", pan: "PQRST6789K" }],
  nominationOptOut: false,
  guardian: null,
  nri: null,
  secondHolderFirstName: null,
  secondHolderLastName: null,
  bankIfsc: "hdfc0001234",
  firmDematPhysical: "P",
};

function ready(c: ClientForUcc = base) {
  const f = draftFromClient(c);
  f.bank.accountNo = "50100123456789";
  return f;
}

describe("UCC draft from the client master", () => {
  it("maps an individual", () => {
    const f = draftFromClient(base);
    expect(f.clientCode).toBe("ABCDE1234F");
    expect(f.taxStatus).toBe("01");
    expect(f.occupation).toBe("02");
    expect(f.primary).toMatchObject({ firstName: "RAHUL", middleName: "KUMAR", lastName: "SHAH", pan: "ABCDE1234F", mobile: "9825012345", emailDecl: "SP", mobileDecl: "SE" });
    expect(f.address.state).toBe("GU");
    expect(f.address.pincode).toBe("380015");
    expect(f.clientType).toBe("P");
    expect(f.bank).toMatchObject({ accountType: "SB", ifsc: "HDFC0001234", accountNo: "" });
    expect(f.nominationOpt).toBe(true);
    expect(f.nominees[0]).toMatchObject({ name: "PRIYA SHAH", relation: "20", sharePct: 100, idType: "1", idNumber: "PQRST6789K", sameAddress: true });
    expect(f.fatca).toMatchObject({ file: true, placeOfBirth: "AHMEDABAD", taxResidency: "IN", tin: "ABCDE1234F", incomeSlab: "34", sourceOfWealth: "01" });
  });

  it("maps a minor with the guardian, never a nominee", () => {
    const f = draftFromClient({
      ...base,
      investorCategory: "minor",
      dob: "2015-06-01",
      guardian: { name: "Rahul Shah", pan: "ABCDE1234F", relation: "mother", dob: "1985-04-12", mobile: "9825012345", email: "g@example.com" },
    });
    expect(f.taxStatus).toBe("02");
    expect(f.guardian).toMatchObject({ firstName: "RAHUL", lastName: "SHAH", relation: "13" });
    expect(f.nominees).toEqual([]);
    expect(f.nominationOpt).toBe(false);
    expect(f.holding).toBe("SI");
  });

  it("maps an NRI and an entity", () => {
    const nri = draftFromClient({ ...base, investorCategory: "nri", taxStatus: "NRI – Repatriable (NRE)", nri: { countryOfResidence: "UAE", overseasAddress: "Flat 4, Marina", taxResidencyCountry: "United Arab Emirates", foreignTin: "784-1234" } });
    expect(nri.taxStatus).toBe("21");
    expect(nri.bank.accountType).toBe("NE");
    expect(nri.foreign).toMatchObject({ line1: "FLAT 4, MARINA", country: "AE" });
    expect(nri.fatca).toMatchObject({ taxResidency: "AE", tin: "784-1234" });
    const co = draftFromClient({ ...base, investorCategory: "company", name: "Aina Tech Pvt Ltd" });
    expect(co.taxStatus).toBe("04");
    expect(co.fatca.file).toBe(false);
    expect(co.nominees).toEqual([]);
    expect(co.bank.accountType).toBe("CB");
  });

  it("splits names, addresses, states and relations", () => {
    expect(splitName("madhu")).toEqual({ firstName: "MADHU", middleName: "", lastName: "" });
    const [a, b] = addressLines(base.address!.line1, 40);
    expect(a.length).toBeLessThanOrEqual(40);
    expect(`${a} ${b}`).toContain("VASTRAPUR");
    expect(stateCode("New Delhi")).toBe("ND");
    expect(stateCode("Tamil Nadu")).toBe("TN");
    expect(stateCode("Atlantis")).toBe("");
    expect(relationCode("Wife")).toBe("20");
    expect(relationCode("Son")).toBe("18");
    expect(relationCode("Cousin")).toBe("22");
  });
});

describe("UCC checks", () => {
  it("passes a complete record, refuses a missing bank account", () => {
    expect(validateUcc(ready(), TODAY)).toEqual([]);
    expect(validateUcc(draftFromClient(base), TODAY)).toContain("Enter the full bank account number.");
  });
  it("wants nominee shares to add up and demat details for demat", () => {
    const f = ready();
    f.nominees.push({ ...f.nominees[0], name: "B", sharePct: 50 });
    expect(validateUcc(f, TODAY)).toContain("Nominee shares must add up to 100%.");
    const d = ready({ ...base, firmDematPhysical: "C" });
    expect(validateUcc(d, TODAY)).toContain("Enter the 8-character DP ID.");
  });
  it("refuses an adult as a minor", () => {
    const f = ready({ ...base, investorCategory: "minor", guardian: { name: "A B", pan: "ABCDE1234F", dob: "1980-01-01", mobile: "9999999999", email: "a@b.co" } });
    expect(validateUcc(f, TODAY)).toContain("A minor's date of birth must be under 18 years ago.");
  });

  it("asks about nomination when nothing is on record, and never assumes an opt-out", () => {
    const ask = "Pick whether the client nominates or opts out.";
    const none = { ...draftFromClient({ ...base, nominees: [] }), bank: ready().bank };
    expect(none.nominationAsk).toBe(true);
    expect(validateUcc(none, TODAY)).toContain(ask);
    expect(validateUcc({ ...none, nominationAsk: false }, TODAY)).not.toContain(ask);
    expect(draftFromClient({ ...base, nominees: [], nominationOptOut: true }).nominationAsk).toBe(false);
  });
});

describe("UCC payload", () => {
  it("has every field of NSE's sample request, coded", () => {
    const body = uccPayload(ready());
    const r = body.reg_details[0];
    // NSE calls it "183"; its sample request carries these 179 keys, and so do we.
    expect(Object.keys(r)).toHaveLength(179);
    expect(r).toMatchObject({
      client_code: "ABCDE1234F",
      tax_status: "01",
      holding_nature: "SI",
      primary_holder_dob_incorporation: "12/04/1985",
      account_no_1: "50100123456789",
      default_bank_flag_1: "Y",
      state: "GU",
      country: "INDIA",
      nomination_opt: "Y",
      nominee_1_relationship: "20",
      nominee_1_applicable: "100",
      nominee_1_address1: "SAME",
      paperless_flag: "Z",
      communication_mode: "E",
    });
    expect(r.nominee_2_name).toBe("");
  });
  it("stores the account masked", () => {
    const red = redactUccPayload(uccPayload(ready()));
    expect(red.reg_details[0].account_no_1).toBe("XXXX6789");
  });
  it("FATCA for an individual", () => {
    const fb = fatcaPayload(ready(), "Pritesh");
    const r = fb.reg_details[0];
    expect(r).toMatchObject({ pan_rp: "ABCDE1234F", tax_status: "01", co_bir_inc: "IN", tax_res1: "IN", tpin1: "ABCDE1234F", id1_type: "C", occ_code: "02", occ_type: "S", inc_slab: "34", data_src: "E", log_name: "Pritesh", ubo_appl: "N" });
  });
});

const plan = { clientCode: "C1", dematPhysical: "P" as const, euin: null, subBrokerArn: null, subBrokerCode: null, memberUniqueId: "AT1", mobile: "9999999999", email: null };

describe("switch, STP, SWP", () => {
  it("switch by amount / all units", () => {
    const x = { ...plan, fromSchemeCode: "A", toSchemeCode: "B", buySellType: "ADDITIONAL" as const, amount: 5000, units: null, allUnits: false, folioNo: "123" };
    expect(validateSwitch(x)).toEqual([]);
    expect(validateSwitch({ ...x, toSchemeCode: "A" }).length).toBeGreaterThan(0);
    expect(switchPayload(x).transaction_details[0]).toMatchObject({ from_scheme_code: "A", to_scheme_code: "B", amount: "5000", all_units: "N", member_unique_id: "AT1" });
    expect(switchPayload({ ...x, allUnits: true }).transaction_details[0]).toMatchObject({ amount: "", all_units: "Y" });
    expect(readSwitchAnswer({ transaction_details: [{ trxn_status: "TRXN SUCCESS", trxn_so_order_id: "11", trxn_si_order_id: "12" }] })).toMatchObject({ success: true, ref: "11", inRef: "12" });
  });
  it("STP and SWP", () => {
    const common = { ...plan, frequency: "MONTHLY" as const, startDate: "2027-01-05", installments: 12, amount: 2000, units: null, firstOrderToday: false, folioNo: "123" };
    const stp = { ...common, fromSchemeCode: "L", toSchemeCode: "E", buySellType: "ADDITIONAL" as const };
    expect(validateStp(stp, TODAY)).toEqual([]);
    expect(validateStp({ ...stp, startDate: "2026-12-01" }, TODAY)).toContain("The start date cannot be in the past.");
    expect(stpPayload(stp).reg_data[0]).toMatchObject({ start_date: "05/01/2027", no_of_transfers: "12", installment_amount: "2000", transaction_mode: "P" });
    const swp = { ...common, schemeCode: "L", accountNo: "50100123456789" };
    expect(validateSwp(swp, TODAY)).toEqual([]);
    expect(validateSwp({ ...swp, accountNo: "" }, TODAY).length).toBe(1);
    expect(swpPayload(swp).reg_data[0]).toMatchObject({ installment_amount: "2000", installmenamount: "2000", account_no: "50100123456789" });
    expect(planCancelPayload("swp", "C1", "99", "").can_data[0]).toMatchObject({ swp_reg_no: "99" });
    expect(planReportPayload("stp", ["5"], [], TODAY, TODAY)).toMatchObject({ stp_reg_id: "5" });
  });
});

describe("payment", () => {
  const p = { mode: "UPI" as const, clientCode: "C1", orderIds: ["123"], accountNo: "501", ifsc: "HDFC0001234", vpa: "rahul@okhdfc" };
  it("checks and builds", () => {
    expect(validatePayment(p, TODAY)).toEqual([]);
    expect(validatePayment({ ...p, vpa: "nope" }, TODAY).length).toBe(1);
    expect(validatePayment({ ...p, mode: "CHEQUE", chequeNo: "123456", chequeDate: "2026-01-01" }, TODAY)).toContain("NSE takes a cheque dated within the last 90 days or the next 3.");
    expect(paymentPayload({ ...p, callbackUrl: "https://x/cb" })).toMatchObject({ payment_mode: "UPI", order_ids: "123", bank_account_no: "501", vpa: "rahul@okhdfc", callback_url: "https://x/cb" });
    expect(paymentPayload({ mode: "NEFT", clientCode: "C1", orderIds: ["1"], utr: "UTR123456" })).toEqual({ payment_mode: "NEFT", client_code: "C1", order_ids: "1", neft_rtgs_utr_no: "UTR123456" });
  });
  it("reads answers and statuses", () => {
    expect(readPaymentAnswer({ status: "success", short_url: "https://p", nse_nb_ref_no: "N1" })).toMatchObject({ success: true, link: "https://p", ref: "N1" });
    expect(paymentStatusFrom("CAPTURED")).toBe("paid");
    expect(paymentStatusFrom("EXPIRED")).toBe("failed");
    expect(paymentStatusFrom("PENDING")).toBe("pending");
    expect(paymentStatusFrom("")).toBeNull();
  });
});

describe("Business Entry draft from an accepted order", () => {
  const order = {
    id: "o1", tenantId: "t", investorId: "11111111-1111-4111-8111-111111111111", kind: "xsip", clientCode: "C1", schemeCode: "S1", schemeName: "Alpha Fund",
    amcCode: null, toSchemeCode: null, toSchemeName: null, buySellType: null, amount: "5000", units: null, allUnits: false, folioNo: null,
    dematPhysical: "P", frequency: "MONTHLY", startDate: "2027-01-31", installments: 60, mandateId: "M1", firstOrderToday: false, euin: null,
    memberUniqueId: "AT1", exchangeRef: "778", placedBy: "22222222-2222-4222-8222-222222222222",
  } as unknown as Parameters<typeof entryDraftFor>[0];
  const client = { id: "11111111-1111-4111-8111-111111111111", name: "Rahul Shah", rmId: null };

  it("a SIP is a monthly SIP line on day 28 at most, as a draft", () => {
    const e = entryDraftFor(order, client, TODAY);
    expect(e).toMatchObject({ status: "draft", platform: "NSE NMF", productType: "mutual_fund", businessDate: TODAY, rmId: order.placedBy });
    expect(e.lines[0]).toMatchObject({ txnType: "sip", amount: 5000, frequency: "monthly", sipDate: "28", sipStartDate: "2027-01-31" });
  });
  it("a switch books the target scheme with the source as from", () => {
    const e = entryDraftFor({ ...order, kind: "switch", toSchemeCode: "S2", toSchemeName: "Beta Fund", amount: null, allUnits: true }, client, TODAY);
    expect(e.lines[0]).toMatchObject({ txnType: "switch", schemeName: "Beta Fund", fromSchemeName: "Alpha Fund", amount: 0, frequency: "one_time", notes: "All units" });
  });
});
