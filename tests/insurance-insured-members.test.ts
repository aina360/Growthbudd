/**
 * Insured members from the Client list (2026-12-05, Ahpal Financial Services):
 * what a row takes from the client, which rows still have to be chosen, what a
 * new member needs, the flag and the migration that switches it on.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FEATURE_FLAGS } from "@/config/feature-flags";
import {
  keepLinks, memberFromClient, MEMBERS_FROM_CLIENTS_FLAG, newClientBody, placeMember, rowsToLink,
  unlinkedNames, usesClientLifeAssured, usesClientMembers, type NewMember,
} from "@/lib/insurance/insured-members";

const ravi = memberFromClient({ id: "c1", name: "Ravi Shah", gender: "M", dob: "1980-04-02T00:00:00.000Z" });

describe("a row takes the client's details", () => {
  it("gender, date of birth and age come from the client master", () => {
    expect(ravi).toMatchObject({ investorId: "c1", name: "Ravi Shah", gender: "Male", dob: "1980-04-02" });
    expect(Number(ravi.age)).toBeGreaterThan(40);
    expect(memberFromClient({ id: "c2", name: "No Details", gender: null, dob: null }))
      .toEqual({ investorId: "c2", name: "No Details", gender: "", dob: "", age: "" });
  });

  it("replaces a row's person but keeps the policy's own columns", () => {
    const rows = [{ name: "R Shah", customerId: "77", sumInsured: "500000" }];
    expect(placeMember(rows, 0, ravi)[0]).toMatchObject({ investorId: "c1", name: "Ravi Shah", customerId: "77", sumInsured: "500000" });
  });

  it("a new member fills the blank row, else is added", () => {
    expect(placeMember([{}], null, ravi)).toHaveLength(1);
    expect(placeMember([{ name: "Someone" }], null, ravi)).toHaveLength(2);
    expect(placeMember([], null, ravi)).toEqual([ravi]);
  });
});

describe("rows still to be chosen", () => {
  it("a named row without a client blocks, a blank or linked one does not", () => {
    expect(rowsToLink([ravi, {}, { name: "Asha Shah" }], new Set())).toEqual([2]);
  });

  it("names the saved policy already held do not block", () => {
    const saved = unlinkedNames([{ name: "Asha  Shah" }, ravi]);
    expect(rowsToLink([{ name: "asha shah" }, { name: "New Person" }], saved)).toEqual([1]);
  });

  it("a document read again keeps the client already chosen for a name", () => {
    expect(keepLinks([ravi], [{ name: "RAVI SHAH" }, { name: "Asha Shah" }]))
      .toEqual([{ name: "RAVI SHAH", investorId: "c1" }, { name: "Asha Shah" }]);
  });
});

describe("adding a member who is not a client", () => {
  const adult: NewMember = {
    name: "Asha Shah", dob: "1985-01-10", gender: "F", pan: "abcde1234f",
    guardianName: "", guardianPan: "", phone: "", email: "",
  };
  const child: NewMember = { ...adult, name: "Kid Shah", dob: "2020-06-01", pan: "" };

  it("an adult is an individual with a PAN", () => {
    expect(newClientBody(adult)).toMatchObject({ body: { investorCategory: "individual", pan: "ABCDE1234F", gender: "F" } });
    expect(newClientBody({ ...adult, pan: "" })).toEqual({ error: "PAN is required to add a client." });
  });

  it("a child is a minor, under their own or the guardian's PAN", () => {
    expect(newClientBody(child)).toEqual({ error: "A minor needs their own PAN or the guardian's PAN." });
    expect(newClientBody({ ...child, guardianName: "Ravi Shah", guardianPan: "pqrst6789k" }))
      .toMatchObject({ body: { investorCategory: "minor", pan: "", typeDetails: { guardian: { name: "Ravi Shah", pan: "PQRST6789K" } } } });
  });

  it("needs a name, a date of birth and a gender", () => {
    for (const bad of [{ name: "A" }, { dob: "" }, { gender: "" }, { pan: "123" }]) {
      expect(newClientBody({ ...adult, ...bad })).toHaveProperty("error");
    }
  });
});

describe("the firm switch", () => {
  it("applies to the health types only", () => {
    expect(usesClientMembers(true, "health")).toBe(true);
    expect(usesClientMembers(true, "motor")).toBe(false);
    expect(usesClientMembers(true, "term")).toBe(false);
    expect(usesClientMembers(false, "health")).toBe(false);
  });

  it("is registered and switched on by migration for ARN-320014 alone", () => {
    expect(FEATURE_FLAGS.some((f) => f.key === MEMBERS_FROM_CLIENTS_FLAG)).toBe(true);
    const sql = readFileSync(join(__dirname, "..", "drizzle", "migrations", "0316_insured_members_from_clients_ahpal.sql"), "utf8");
    expect(sql).toContain("= '320014'");
    expect(sql).toContain(`"${MEMBERS_FROM_CLIENTS_FLAG}": true`);
    expect(sql).toContain("app.is_platform_admin");
    expect(sql).not.toMatch(/insurance_policies/);
  });
});

describe("Life assured from the Client list (2026-12-11)", () => {
  it("applies to the Life form for a firm with the switch only", () => {
    expect(usesClientLifeAssured(true, "life")).toBe(true);
    expect(usesClientLifeAssured(true, "health")).toBe(false);
    expect(usesClientLifeAssured(false, "life")).toBe(false);
  });

  it("a chosen client fills name, gender, date of birth and age on the row", () => {
    const m = memberFromClient({ id: "c1", name: "Asha Shah", gender: "F", dob: "1990-05-01" });
    const rows = placeMember([{}], 0, m);
    expect(rows[0]).toMatchObject({ investorId: "c1", name: "Asha Shah", gender: "Female", dob: "1990-05-01" });
    expect(rows[0].age).toMatch(/^\d+$/);
  });
});
