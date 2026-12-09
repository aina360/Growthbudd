/** Which client a service request form is from (lib/service-requests/match-client.ts). */
import { describe, expect, it } from "vitest";
import { pickFormClient, type MatchCandidate } from "@/lib/service-requests/match-client";

const c = (id: string, name: string, o: Partial<MatchCandidate> = {}): MatchCandidate => ({
  id, name, rmId: null, nameAsPerPan: null, byEmail: false, byPhone: false, ...o,
});

describe("pickFormClient", () => {
  it("links the one client with the mobile or email, whatever name was typed", () => {
    expect(pickFormClient([c("a", "Asha Mehta", { byPhone: true })], "Test")).toMatchObject({ id: "a", nameOnly: false, byEmail: false });
    expect(pickFormClient([c("a", "Asha Mehta", { byEmail: true })], "A M")).toMatchObject({ id: "a", byEmail: true });
  });

  it("prefers the contact over a namesake without it", () => {
    const list = [c("a", "Asha Mehta"), c("b", "Ravi Mehta", { byPhone: true })];
    expect(pickFormClient(list, "Asha Mehta")?.id).toBe("b");
  });

  it("picks among people sharing a contact by name, middle names allowed", () => {
    const family = [c("h", "Ravi K Mehta", { byPhone: true }), c("w", "Asha R Mehta", { byPhone: true })];
    expect(pickFormClient(family, "Asha Mehta")?.id).toBe("w");
    expect(pickFormClient(family, "Ravi")?.id).toBe("h");
    expect(pickFormClient(family, "Mehta")).toBeNull();
    expect(pickFormClient(family, "Someone Else")).toBeNull();
  });

  it("else the one holding both the email and the mobile", () => {
    const list = [c("a", "One Person", { byPhone: true, byEmail: true }), c("b", "Two Person", { byPhone: true })];
    expect(pickFormClient(list, "Nobody Known")?.id).toBe("a");
  });

  it("links by full name alone: any order, honorifics ignored, PAN name too", () => {
    expect(pickFormClient([c("a", "SHAH NIMESH C")], "Mr. Nimesh C Shah")).toMatchObject({ id: "a", nameOnly: true, byEmail: false });
    expect(pickFormClient([c("a", "Asha", { nameAsPerPan: "Asha Ramesh Mehta" })], "Asha Ramesh Mehta")?.id).toBe("a");
  });

  it("links a one-word name that is the client's whole name", () => {
    expect(pickFormClient([c("a", "Test"), c("b", "Test Two")], "test")).toMatchObject({ id: "a", nameOnly: true });
  });

  it("never links by part of a name or a shared name", () => {
    expect(pickFormClient([c("a", "Asha R Mehta")], "Asha Mehta")).toBeNull();
    expect(pickFormClient([c("a", "Asha Mehta")], "Asha")).toBeNull();
    expect(pickFormClient([c("a", "Test"), c("b", "TEST")], "Test")).toBeNull();
    expect(pickFormClient([c("a", "Dr")], "Dr")).toBeNull();
    expect(pickFormClient([c("a", "Asha Mehta"), c("b", "Mehta Asha")], "Asha Mehta")).toBeNull();
    expect(pickFormClient([], "Asha Mehta")).toBeNull();
  });
});
