/** Insurance cross-sell: what a client holds, and what they are offered. */
import { describe, expect, it } from "vitest";
import { LEAD_PRODUCTS } from "@/lib/insurance/leads/core";
import { clientKind, heldPerRecord, heldProduct, offersFor } from "@/lib/insurance/leads/cross-sell-core";

const names = (o: ReturnType<typeof offersFor>) => o.map((x) => x.product);

describe("insurance cross-sell", () => {
  it("offers a person what they do not hold; a super top-up only on a base health policy", () => {
    expect(names(offersFor("person", []))).toEqual(["Health", "Life / Term", "Personal Accident", "Householder"]);
    expect(names(offersFor("person", [{ product: "Health" }, { product: "ULIP" }]))).toEqual(["Personal Accident", "Super Top Up", "Householder"]);
    expect(names(offersFor("person", [{ product: "SISO" }]))).toContain("Health");
  });

  it("counts a family member's cover, except personal accident", () => {
    const o = names(offersFor("person", [{ product: "Health", family: true }, { product: "Personal Accident", family: true }]));
    expect(o).not.toContain("Health");
    expect(o).toContain("Personal Accident");
  });

  it("offers a business its own covers and a minor health only", () => {
    expect(names(offersFor("business", [{ product: "Group Health" }, { product: "Office Premises" }])))
      .toEqual(["Workmen Compensation", "Group Personal Accident", "Liability", "Group Term Life"]);
    expect(names(offersFor("minor", []))).toEqual(["Health"]);
  });

  it("only offers products a lead can name", () => {
    for (const k of ["person", "business", "minor"] as const) {
      for (const p of names(offersFor(k, k === "business" ? [] : [{ product: "Health" }]))) expect(LEAD_PRODUCTS).toContain(p);
    }
  });

  it("tells a business from a person", () => {
    expect(clientKind({ name: "Test Person", investorCategory: "individual" })).toBe("person");
    expect(clientKind({ name: "Test Mills Pvt Ltd", investorCategory: "individual" })).toBe("business");
    expect(clientKind({ name: "Test", investorCategory: "llp" })).toBe("business");
    expect(clientKind({ name: "Test", investorCategory: "sole_proprietor" })).toBe("business");
    expect(clientKind({ name: "Test", customFields: { cf_zoho_corporate_insurance: true } })).toBe("business");
    expect(clientKind({ name: "Test", investorCategory: "minor" })).toBe("minor");
  });

  it("reads the product of a policy and the cover marked on the record", () => {
    expect(heldProduct("health", "Super Top Up")).toBe("Super Top Up");
    expect(heldProduct("life_other", "group term life")).toBe("Group Term Life");
    expect(heldProduct("general_other", null)).toBe("Other");
    expect(heldPerRecord({ name: "T", customFields: { cf_zoho_ulip: "Yes", cf_zoho_personal_accident: "No" }, crossSell: { health_insurance: "held_elsewhere", life_insurance: "interested" } }))
      .toEqual(["ULIP", "Health"]);
  });
});
