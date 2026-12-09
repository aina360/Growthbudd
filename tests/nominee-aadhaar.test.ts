/** A nominee can carry the last 4 of their Aadhaar and an Aadhaar document, as the PAN. */
import { describe, expect, it } from "vitest";
import { NomineeSchema } from "@/lib/investors/nominee";

describe("nominee Aadhaar", () => {
  it("keeps the last 4 digits and the document", () => {
    const n = NomineeSchema.parse({ name: "Asha", aadhaarLast4: "1234", aadhaarDocKey: "k/aadhaar.pdf", aadhaarDocName: "aadhaar.pdf", aadhaarDocSize: 10 });
    expect(n.aadhaarLast4).toBe("1234");
    expect(n.aadhaarDocKey).toBe("k/aadhaar.pdf");
  });

  it("allows no Aadhaar (blank or absent)", () => {
    expect(NomineeSchema.safeParse({ name: "Asha", aadhaarLast4: "" }).success).toBe(true);
    expect(NomineeSchema.safeParse({ name: "Asha" }).success).toBe(true);
  });

  it("refuses anything but 4 digits — a full Aadhaar number is never stored", () => {
    for (const bad of ["123", "12345", "123456789012", "12a4"]) {
      expect(NomineeSchema.safeParse({ name: "Asha", aadhaarLast4: bad }).success).toBe(false);
    }
  });
});
