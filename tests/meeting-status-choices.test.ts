/**
 * The statuses a person can pick for a meeting (2026-12-02): Scheduled,
 * Completed, Cancelled — the same three when creating one. The retired
 * statuses stay valid values, and a meeting that has one still shows it.
 */
import { describe, expect, it } from "vitest";
import {
  isRecordOnlyStatus, MEETING_INITIAL_STATUS_CHOICES, MEETING_STATUS_CHOICES, MEETING_STATUS_LABEL, statusOptions, withCurrentStatus,
} from "@/lib/review-meetings/status-choices";
import { REVIEW_MEETING_STATUSES } from "@/db/schema/review_meetings";

describe("meeting status choices", () => {
  it("offers Scheduled, Completed and Cancelled", () => {
    expect(statusOptions(MEETING_STATUS_CHOICES)).toEqual([
      ["scheduled", "Scheduled"], ["completed", "Completed"], ["cancelled", "Cancelled"],
    ]);
  });

  it("lets a new meeting start Scheduled, Completed or Cancelled, never Confirmed", () => {
    expect(statusOptions(MEETING_INITIAL_STATUS_CHOICES)).toEqual([
      ["scheduled", "Scheduled"], ["completed", "Completed"], ["cancelled", "Cancelled"],
    ]);
  });

  it("treats a meeting created Completed or Cancelled as a record, not a booking", () => {
    expect(isRecordOnlyStatus("completed")).toBe(true);
    expect(isRecordOnlyStatus("cancelled")).toBe(true);
    for (const s of ["scheduled", "confirmed", "in_progress", undefined, null]) expect(isRecordOnlyStatus(s)).toBe(false);
  });

  it("only offers statuses a meeting can hold, each with a label", () => {
    for (const s of [...MEETING_STATUS_CHOICES, ...MEETING_INITIAL_STATUS_CHOICES]) {
      expect((REVIEW_MEETING_STATUSES as readonly string[]).includes(s)).toBe(true);
    }
    for (const s of REVIEW_MEETING_STATUSES) expect(MEETING_STATUS_LABEL[s]).toBeTruthy();
  });

  it("keeps a meeting's retired status visible, and adds nothing otherwise", () => {
    for (const s of ["confirmed", "in_progress", "rescheduled", "no_show"]) {
      const opts = withCurrentStatus(MEETING_STATUS_CHOICES, s);
      expect(opts).toHaveLength(4);
      expect(opts.at(-1)?.[0]).toBe(s);
    }
    expect(withCurrentStatus(MEETING_STATUS_CHOICES, "completed")).toHaveLength(3);
    expect(withCurrentStatus(MEETING_STATUS_CHOICES, undefined)).toHaveLength(3);
  });
});
