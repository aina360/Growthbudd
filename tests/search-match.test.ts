import { describe, expect, it } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { nameMatches, orPhoneMatches, phoneTail } from "@/lib/search/match";
import { dayCount, leaveWords } from "@/lib/leave/words";

const q = (s: any) => new PgDialect().sqlToQuery(s);

describe("finding a person by what was typed", () => {
  it("reads a phone however it is spaced or prefixed", () => {
    for (const typed of ["98123 45602", "+91 98123 45602", "09812345602", "9812345602", "(98123)-45602"]) expect(phoneTail(typed)).toBe("9812345602");
  });
  it("is not a phone: a name, a PAN, a few digits", () => {
    for (const typed of ["patel", "ABCDE1234F", "98123", "flat 12"]) expect(phoneTail(typed)).toBeNull();
  });
  it("adds a phone test only for a phone", () => {
    expect(q(orPhoneMatches(sql`leads.phone`, "patel")).sql).toBe("");
    const p = q(orPhoneMatches(sql`leads.phone`, "+91 98123 45602"));
    expect(p.sql).toContain("[^0-9]");
    expect(p.params).toEqual(["%9812345602%"]);
  });
  it("wants every word of a name, in any order", () => {
    const n = q(nameMatches(sql`leads.name`, "patel  priya"));
    expect(n.sql).toBe("(leads.name ILIKE $1 AND leads.name ILIKE $2)");
    expect(n.params).toEqual(["%patel%", "%priya%"]);
  });
});

describe("leave in words", () => {
  it("counts days", () => {
    expect([dayCount("1.0"), dayCount(2.5), dayCount("0.5")]).toEqual(["1 day", "2.5 days", "0.5 days"]);
    expect([leaveWords("casual"), leaveWords("comp_off"), leaveWords("maternity_leave")]).toEqual(["Casual leave", "Comp off", "Maternity leave"]);
  });
});
