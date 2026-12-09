/** A referral picked from the CRM carries what it was picked from; a typed one does not. */
import { describe, expect, it } from "vitest";
import { ReferralSchema } from "@/lib/investors/referral";

describe("referral schema", () => {
  it("keeps the client / lead a referral was picked from", () => {
    const id = "6f1c2a0e-3b7d-4c55-9a1e-0d2f4b8c9e11";
    const r = ReferralSchema.parse({ name: "Asha Shah", kind: "client", refId: id });
    expect(r.kind).toBe("client");
    expect(r.refId).toBe(id);
  });

  it("still takes a person typed in by name alone", () => {
    expect(ReferralSchema.parse({ name: "A friend" })).toEqual({ name: "A friend" });
  });

  it("refuses an unknown kind or a refId that is not an id", () => {
    expect(ReferralSchema.safeParse({ name: "X", kind: "family" }).success).toBe(false);
    expect(ReferralSchema.safeParse({ name: "X", kind: "lead", refId: "nope" }).success).toBe(false);
  });
});
