/** Family details copied to members: what counts as a change, and what one member takes. */
import { describe, expect, it } from "vitest";
import { familyChanges, memberUpdate, type MemberValues } from "@/lib/families/member-details";
import { differsFromFamilyCadence } from "@/lib/investors/review-cadence";

const family = {
  residencyStatus: null,
  familyCategory: "HNI",
  lastReviewAt: new Date("2026-10-01T09:30:00Z"),
  nextReviewAt: new Date("2027-01-01T00:00:00Z"),
  familyCode: "D002",
  familyName: "Doshi Family",
  headName: "Pankaj Doshi",
};
const member: MemberValues = {
  residency_status: "nri",
  segment_tag: "Retail",
  last_review_at: null,
  next_review_at: null,
  custom_fields: null,
};

describe("familyChanges", () => {
  it("is empty when nothing members carry changed", () => {
    // The edit panel sends a review date back without its time.
    expect(familyChanges(family, { ...family, lastReviewAt: "2026-10-01T00:00:00.000Z" })).toEqual({});
  });
  it("names only what changed, and clears nothing", () => {
    expect(familyChanges(family, { ...family, residencyStatus: "indian_resident", familyCategory: null })).toEqual({
      residencyStatus: "indian_resident",
    });
  });
  it("carries a new family code as the Group Code", () => {
    expect(familyChanges(family, { ...family, familyCode: "D010" }).groupCode).toEqual({ was: ["D002", "Doshi Family"], now: "D010" });
  });
});

describe("memberUpdate", () => {
  it("takes the changed values", () => {
    expect(memberUpdate({ residencyStatus: "indian_resident", category: "HNI" }, member, [])).toEqual({
      residencyStatus: "indian_resident",
      segmentTag: "HNI",
    });
  });
  it("never moves a last review back", () => {
    const later = { ...member, last_review_at: "2026-12-01T00:00:00Z" };
    expect(memberUpdate({ lastReviewAt: new Date("2026-10-01T00:00:00Z") }, later, [])).toEqual({});
  });
  it("replaces a blank or old Group Code, not another value", () => {
    const changes = { groupCode: { was: ["D002"], now: "D010" } };
    expect(memberUpdate(changes, member, ["group_code"]).customFields).toEqual({ group_code: "D010" });
    expect(memberUpdate(changes, { ...member, custom_fields: { group_code: "d002" } }, ["group_code"]).customFields).toEqual({ group_code: "D010" });
    expect(memberUpdate(changes, { ...member, custom_fields: { group_code: "old 12" } }, ["group_code"])).toEqual({});
  });
});

describe("a member's own review frequency", () => {
  it("is their own only when it differs from the family's", () => {
    expect(differsFromFamilyCadence("annual", "quarterly", null)).toBe(true);
    expect(differsFromFamilyCadence("annual", null, 100)).toBe(true);
    expect(differsFromFamilyCadence("annual", null, null)).toBe(true);
    expect(differsFromFamilyCadence("annual", "annual", null)).toBe(false);
    // No family cadence: nothing to differ from.
    expect(differsFromFamilyCadence(null, "quarterly", null)).toBe(false);
  });

  it("keeps their next review, worked out from a newer last review", () => {
    const next = new Date("2027-12-01T00:00:00Z");
    expect(memberUpdate({ nextReviewAt: next }, member, [], true)).toEqual({});
    const set = memberUpdate(
      { lastReviewAt: new Date("2026-10-01T00:00:00Z"), nextReviewAt: next },
      { ...member, review_frequency: "quarterly" }, [], true,
    );
    expect(set.nextReviewAt?.toISOString().slice(0, 7)).toBe("2027-01");
  });
});
