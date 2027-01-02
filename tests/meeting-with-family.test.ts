/**
 * A meeting with a family (firm switch meetingWithFamily, Ahpal): the form's
 * rules, the copy of one, the dropdown's labels and the condition that puts it
 * on every member's profile.
 */
import { describe, expect, it } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { MeetingCreateBody } from "@/lib/review-meetings/create";
import { meetingClone } from "@/lib/review-meetings/clone";
import { familyMeetingOfSql, ownOrFamilyMeetingSql } from "@/lib/review-meetings/family";
import { familyMemberLabel } from "@/lib/review-meetings/family-label";

const FAMILY = "11111111-1111-4111-8111-111111111111";
const MEMBER = "22222222-2222-4222-8222-222222222222";
const base = { meetingType: "portfolio_review", meetingDate: "2027-01-05T05:30:00.000Z", meetingMode: "online" };

describe("booking a meeting with a family", () => {
  it("takes the family and the member who attended", () => {
    expect(MeetingCreateBody.safeParse({ ...base, familyId: FAMILY, investorId: MEMBER, withFamily: true }).success).toBe(true);
  });

  it("is refused without either of them", () => {
    expect(MeetingCreateBody.safeParse({ ...base, familyId: FAMILY, withFamily: true }).success).toBe(false);
    expect(MeetingCreateBody.safeParse({ ...base, investorId: MEMBER, withFamily: true }).success).toBe(false);
  });

  it("leaves a client meeting that only carries a family as it was", () => {
    const parsed = MeetingCreateBody.parse({ ...base, familyId: FAMILY, investorId: MEMBER });
    expect(parsed.withFamily).toBeUndefined();
  });
});

describe("copying a family meeting", () => {
  const source = { investorId: MEMBER, familyId: FAMILY, meetingDate: "2027-01-05T05:30:00.000Z" };

  it("opens as a family meeting again", () => {
    expect(meetingClone({ ...source, withFamily: true }, { active: new Set() }).kind).toBe("family");
  });

  it("stays a client meeting when it was one", () => {
    expect(meetingClone(source, { active: new Set() }).kind).toBe("client");
  });
});

describe("who sees a family meeting on their profile", () => {
  const dialect = new PgDialect();

  it("matches only meetings marked as with the family, by the client's family", () => {
    const q = dialect.sqlToQuery(familyMeetingOfSql(MEMBER));
    expect(q.sql).toContain("m.with_family AND m.family_id = (SELECT fm_i.family_id FROM investors fm_i WHERE fm_i.id = $1::uuid)");
    expect(q.params).toEqual([MEMBER]);
  });

  it("follows the alias of a correlated query", () => {
    expect(dialect.sqlToQuery(ownOrFamilyMeetingSql("pm")).sql).toBe(
      "(pm.investor_id = i.id OR (pm.with_family AND pm.family_id = i.family_id))",
    );
  });
});

describe("the member dropdown", () => {
  it("names the head and the relationship", () => {
    expect(familyMemberLabel({ name: "Asha", isHead: true, familyRole: "self" })).toBe("Asha (Head)");
    expect(familyMemberLabel({ name: "Ravi", isHead: false, familyRole: "spouse" })).toBe("Ravi (Spouse)");
    expect(familyMemberLabel({ name: "Neel", isHead: false, familyRole: null })).toBe("Neel");
  });
});
