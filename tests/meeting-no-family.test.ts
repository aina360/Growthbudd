/**
 * New meeting offers Client, Lead and Other: there is no Family choice (2026-12-31). One firm has
 * it back behind its switch (meetingWithFamily, 2027-01-02; see meeting-with-family.test.ts). The
 * family page's "Schedule family review" still books a family review, with the head as the client.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (f: string) => readFileSync(join(process.cwd(), f), "utf8");

describe("New meeting has no Family choice", () => {
  it("is offered on the web only under the firm's switch, and never in the app", () => {
    const form = read("src/components/review-meetings/ScheduleMeetingForm.tsx");
    expect(form).toContain("const withFamilies = useFirmFlag(FAMILY_MEETING_FLAG);");
    expect(form).toContain('...(withFamilies ? [{ k: "family" as Kind, label: "Family"');
    expect(form.match(/label: "Family"/g)).toHaveLength(1);
    expect(read("mobile/src/features/forms/review-meetings.ts")).not.toContain('label: "Family"');
  });

  it("keeps the family page's review a family review", () => {
    const form = read("src/components/review-meetings/ScheduleMeetingForm.tsx");
    expect(form).toContain("body.familyId = family.id;");
    expect(form).toContain("family?.headId");
    expect(read("src/app/dashboard/review-meetings/new/page.tsx")).toContain("family={family}");
  });
});
