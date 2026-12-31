/**
 * New meeting offers Client, Lead and Other: there is no Family choice (2026-12-31). The family
 * page's "Schedule family review" still books a family review, with the head as the client.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (f: string) => readFileSync(join(process.cwd(), f), "utf8");

describe("New meeting has no Family choice", () => {
  it("is not offered on the web or in the app", () => {
    for (const f of ["src/components/review-meetings/ScheduleMeetingForm.tsx", "mobile/src/features/forms/review-meetings.ts"]) {
      expect(read(f), f).not.toContain('label: "Family"');
    }
  });

  it("keeps the family page's review a family review", () => {
    const form = read("src/components/review-meetings/ScheduleMeetingForm.tsx");
    expect(form).toContain("body.familyId = family.id;");
    expect(form).toContain("family?.headId");
    expect(read("src/app/dashboard/review-meetings/new/page.tsx")).toContain("family={family}");
  });
});
