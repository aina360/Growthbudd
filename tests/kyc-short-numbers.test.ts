/** Only the last 4 digits of a bank account or an Aadhaar are ever saved or shown. */
import { describe, expect, it } from "vitest";
import { mapKycFieldsToInvestorUpdate } from "@/lib/onboarding/kyc-fields";
import { shortenKycNumbers } from "@/lib/onboarding/short-numbers";

describe("shortenKycNumbers", () => {
  it("cuts a bank account and an Aadhaar to four digits", () => {
    expect(shortenKycNumbers({ bank_account_number: "50100 1234 5678", aadhaar: "1111 2222 6242" }))
      .toEqual({ bank_account_number: "••••5678", aadhaar: "XXXX XXXX 6242" });
  });

  it("leaves what is already short as it is", () => {
    const short = { bank_account_number: "••••5678", aadhaar: "XXXX XXXX 6242" };
    expect(shortenKycNumbers(short)).toEqual(short);
  });

  it("catches an Aadhaar typed in another box, not a mobile, a tax number or an amount", () => {
    expect(shortenKycNumbers({ identity: "1111-2222-6242" }).identity).toBe("XXXX XXXX 6242");
    const kept = { mobile: "919876543210", tin: "123456789012", registration_number: "123456789012", bank_ifsc: "HDFC0001234", pan: "ABCDE1234F", bank_account_type: "Savings" };
    expect(shortenKycNumbers(kept)).toEqual(kept);
  });

  it("still fills the client's bank account from a lead's saved answers", () => {
    const typed = { bank_name: "HDFC Bank", bank_account_number: "50100012345678", bank_ifsc: "hdfc0001234", aadhaar: "111122226242" };
    expect(mapKycFieldsToInvestorUpdate(shortenKycNumbers(typed))).toEqual(mapKycFieldsToInvestorUpdate(typed));
  });
});
