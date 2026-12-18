import { describe, expect, it } from "vitest";
import { mailArn, mailReference } from "@/lib/rta/mail-details";

describe("mail details for the import history", () => {
  it("reads the CAMS request number with its report suffix", () => {
    expect(mailReference("WBR49. SIP/STP procured - Request 234187213R49")).toBe("234187213R49");
    expect(mailReference("Investor transactions 234361609R2A for ARN-249212")).toBe("234361609R2A");
  });
  it("reads the KFintech request number", () => {
    expect(mailReference("MFSD201 : WBTRN18205252 Transaction report")).toBe("WBTRN18205252");
    expect(mailReference("SIP registrations WSREG4822380")).toBe("WSREG4822380");
  });
  it("reads the ARN however the mail writes it", () => {
    expect(mailArn("for ARN-249212 dated")).toBe("249212");
    expect(mailArn("ARN No. : 249212")).toBe("249212");
    expect(mailArn("Broker arn code 1234")).toBe("1234");
  });
  it("says nothing when the mail says nothing", () => {
    expect(mailReference("Your report is attached")).toBeNull();
    expect(mailArn("Your report is attached")).toBeNull();
    expect(mailReference(null)).toBeNull();
    // a bare phone number or date is not a request number
    expect(mailReference("Call 9825011111 on 18122026")).toBeNull();
  });
});
