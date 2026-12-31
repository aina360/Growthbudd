import { describe, expect, it } from "vitest";
import { fillProposer, proposerAfterDocument, proposerOf } from "@/lib/insurance/proposer-from-client";

const RAMESH = { name: "Ramesh Shah", phone: "9800000001", email: "ramesh@example.com" };
const MEENA = { name: "Meena Patel", phone: "", whatsappPhone: "9800000002", email: "" };
const pick = (details: Record<string, any>, client: any, before = {}, guardian?: any) => fillProposer(details, proposerOf(client, guardian), before);

describe("the proposer comes from the client", () => {
  it("fills name, phone, email and the same-address tick", () => {
    const { details } = pick({ city: "Surat" }, RAMESH);
    expect(details).toMatchObject({ city: "Surat", proposerName: "Ramesh Shah", proposerPhone: "9800000001", proposerEmail: "ramesh@example.com", proposerSameAddress: true });
  });

  it("another client replaces them, leaving nothing of the first", () => {
    const first = pick({}, RAMESH);
    const second = pick(first.details, MEENA, first.filled);
    expect(second.details).toMatchObject({ proposerName: "Meena Patel", proposerPhone: "9800000002", proposerEmail: "", proposerSameAddress: true });
  });

  it("a proposer somebody typed stays, without the client's contact", () => {
    const { details } = pick({ proposerName: "Kiran Shah" }, RAMESH);
    expect(details).toEqual({ proposerName: "Kiran Shah" });
    const first = pick({}, RAMESH);
    const second = pick({ ...first.details, proposerName: "Kiran Shah" }, MEENA, first.filled);
    expect(second.details).toMatchObject({ proposerName: "Kiran Shah", proposerPhone: "", proposerEmail: "" });
    expect(second.details.proposerSameAddress).toBeUndefined();
    // The typed name removed again: the next client fills everything, the tick too.
    expect(pick({ ...second.details, proposerName: "" }, RAMESH, second.filled).details).toMatchObject({ proposerName: "Ramesh Shah", proposerSameAddress: true });
  });

  it("a typed phone and an unticked address stay", () => {
    const { details } = pick({ proposerPhone: "111", proposerSameAddress: false }, RAMESH);
    expect(details).toMatchObject({ proposerName: "Ramesh Shah", proposerPhone: "111", proposerSameAddress: false });
    expect(pick({ proposerCity: "Pune" }, RAMESH).details.proposerSameAddress).toBeUndefined();
  });

  it("a minor's proposer is the guardian: their client record first, else what was typed", () => {
    const minor = { name: "Aarav", phone: "1", email: "a@x", investorCategory: "minor", typeDetails: { guardian: { name: "R Shah", mobile: "555", email: "g@x" } } };
    expect(proposerOf(minor)).toEqual({ proposerName: "R Shah", proposerPhone: "555", proposerEmail: "g@x" });
    expect(proposerOf(minor, RAMESH)).toEqual({ proposerName: "Ramesh Shah", proposerPhone: "9800000001", proposerEmail: "ramesh@example.com" });
    const none = pick({}, { name: "Aarav", phone: "1", investorCategory: "minor" });
    expect(none.details.proposerSameAddress).toBeUndefined();
    expect(none.details.proposerName).toBe("");
  });
});

describe("a policy document read afterwards", () => {
  const { details, filled } = pick({}, RAMESH);
  it("naming another proposer drops the client's contact and address", () => {
    const read = { proposerName: "Kiran Shah", proposerPhone: "777" };
    const after = proposerAfterDocument({ ...details, ...read }, read, filled);
    expect(after).toMatchObject({ proposerName: "Kiran Shah", proposerPhone: "777", proposerEmail: "" });
    expect(after.proposerSameAddress).toBeUndefined();
  });
  it("naming the same person, in any spelling of case or title, keeps them", () => {
    const read = { proposerName: "MR. RAMESH SHAH" };
    expect(proposerAfterDocument({ ...details, ...read }, read, filled)).toMatchObject({ proposerPhone: "9800000001", proposerSameAddress: true });
    const docFirst = pick({ proposerName: "MR. RAMESH SHAH" }, RAMESH);
    expect(docFirst.details).toMatchObject({ proposerName: "MR. RAMESH SHAH", proposerPhone: "9800000001", proposerSameAddress: true });
    expect(proposerAfterDocument({ ...docFirst.details, ...read }, read, docFirst.filled).proposerPhone).toBe("9800000001");
  });
  it("with the proposer's own address, that address is kept", () => {
    const read = { proposerAddressLine1: "12 MG Road", proposerCity: "Pune" };
    const after = proposerAfterDocument({ ...details, ...read }, read, filled);
    expect(after).toMatchObject({ proposerAddressLine1: "12 MG Road", proposerCity: "Pune" });
    expect(after.proposerSameAddress).toBeUndefined();
  });
  it("changes nothing when it says nothing about the proposer", () => {
    expect(proposerAfterDocument(details, {}, filled)).toEqual(details);
  });
});
