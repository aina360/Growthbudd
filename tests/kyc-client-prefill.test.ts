/**
 * The "collect details" form opens filled from the client record. It once showed
 * only name, PAN, contact, birth date and address, so a client with Gender on
 * file was told "Please fill: Gender".
 */
import { describe, expect, it } from "vitest";
import { kycValuesFromClient, matchSelectOptions, mergeKycPrefill } from "@/lib/onboarding/client-prefill";
import { getAllFields, mapKycFieldsToInvestorUpdate } from "@/lib/onboarding/kyc-fields";

const client = {
  investorCategory: "individual",
  pan: "ABCDE1234F",
  gender: "M",
  motherName: "DINABEN",
  birthPlace: "BORSAD",
  aadhaarLast4: "6242",
  maritalStatus: "married",
  modeOfHolding: "SINGLE",
  residencyStatus: "indian_resident",
  address: { line1: "Station Road", city: "Borsad", state: "Gujarat", pincode: "388540", country: "India" },
  bankAccounts: [{ bankName: "HDFC Bank", accountMasked: "••••1234", ifsc: "HDFC0001234" }],
};

const filled = (inv: any, captured: Record<string, string> = {}) =>
  matchSelectOptions(mergeKycPrefill(captured, kycValuesFromClient(inv)), getAllFields("individual"));

describe("client record → collect-details form", () => {
  it("fills what the record holds, as the form's own options", () => {
    expect(filled(client)).toMatchObject({
      pan: "ABCDE1234F",
      gender: "Male",
      mother_name: "DINABEN",
      birth_place: "BORSAD",
      aadhaar: "XXXX XXXX 6242",
      marital_status: "Married",
      mode_of_holding: "Single",
      residency_status: "Resident Individual",
      address_state: "Gujarat",
      bank_name: "HDFC Bank",
      bank_account_number: "••••1234",
    });
  });

  it("never shows a stand-in key as a PAN", () => {
    expect(filled({ ...client, pan: "MINOR:ABCDE1234F:RAVI" }).pan).toBeUndefined();
  });

  it("lets a later edit on the record beat what was captured, keeping full numbers that agree", () => {
    const out = filled(client, { birth_place: "Anand", aadhaar: "1111 2222 6242", bank_account_number: "99999999" });
    expect(out.birth_place).toBe("BORSAD");
    expect(out.aadhaar).toBe("1111 2222 6242");
    expect(out.bank_account_number).toBe("••••1234");
  });

  it("hides what the licence hides", () => {
    const out = kycValuesFromClient(client, { bank: false });
    expect(out.bank_name).toBeUndefined();
  });

  it("saving the pre-filled form keeps a nominee's PAN and documents", () => {
    const nominees = [{ name: "Dina Parmar", relation: "Mother", pan: "AAAPA1111A", panDocKey: "k1", sharePct: 100 }];
    const update = mapKycFieldsToInvestorUpdate(filled({ ...client, nominees }), { nominees });
    expect(update.nominees).toEqual(nominees);
  });

  it("leaves a list of more nominees than the form holds alone", () => {
    const nominees = ["A", "B", "C", "D"].map((name) => ({ name, sharePct: 25 }));
    const values = filled({ ...client, nominees }, { nominee_count: "1", nominee_1_name: "Old" });
    expect(mapKycFieldsToInvestorUpdate(values, { nominees }).nominees).toBeUndefined();
  });
});
