import { describe, expect, it } from "vitest";
import { actionItemDue } from "@/lib/review-meetings/sync";
import { leaveDates } from "@/lib/leave/words";

describe("a meeting's action item", () => {
  it("falls due at 10:00 am India time on the picked day, not 5:30 am", () => {
    expect(actionItemDue("2026-12-31").toISOString()).toBe("2026-12-31T04:30:00.000Z");
  });

  it("keeps a time that was given", () => {
    expect(actionItemDue("2026-12-31T16:51:00.000Z").toISOString()).toBe("2026-12-31T16:51:00.000Z");
  });
});

describe("leave dates in a notification", () => {
  it("reads as people write dates", () => {
    expect(leaveDates("2026-12-31", "2026-12-31")).toBe("31 Dec 2026");
    expect(leaveDates("2026-12-31", "2027-01-02")).toBe("31 Dec 2026 to 2 Jan 2027");
  });
});
