import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FEATURE_FLAG_KEYS } from "@/config/feature-flags";
import { addMinutesInput, istMinuteInput } from "@/lib/dates/ist-input";
import { parseTypedTime } from "@/lib/dates/typed-date";
import { meetingTypeChoices, NO_FOLLOW_UP_MEETING_FLAG, startMeetingType } from "@/lib/review-meetings/type-choices";
import { DUE_AFTER_MINUTES, dueAfterEntryPick, TASK_TIMES_FLAG } from "@/lib/tasks/task-times";

describe("meeting types", () => {
  const keys = (off: boolean) => meetingTypeChoices(off).map(([k]) => k);

  it("drops Follow-up Meeting only for a firm with the switch", () => {
    expect(keys(false)).toEqual(["new", "review", "follow_up"]);
    expect(keys(true)).toEqual(["new", "review"]);
  });

  it("starts on a type that is offered", () => {
    expect(startMeetingType("follow_up", false, true)).toBe("follow_up");
    expect(startMeetingType("follow_up", true, true)).toBe("new");
    expect(startMeetingType("follow_up", true, false)).toBe("review");
    expect(startMeetingType("new", true, false)).toBe("new");
    expect(startMeetingType(undefined, true, true)).toBe("review");
  });
});

describe("new task times", () => {
  it("reads now to the minute on the India clock, and adds the 15 minutes", () => {
    const now = istMinuteInput(new Date("2026-12-31T05:37:42Z"));
    expect(now).toBe("2026-12-31T11:07");
    expect(addMinutesInput(now, DUE_AFTER_MINUTES)).toBe("2026-12-31T11:22");
    expect(addMinutesInput("2026-12-31T23:50", DUE_AFTER_MINUTES)).toBe("2027-01-01T00:05");
    expect(addMinutesInput("", 15)).toBe("");
  });

  it("keeps the due time when the person changes the entry time", () => {
    const [entry, due] = ["2026-12-31T14:18", "2026-12-31T14:33"];
    expect(dueAfterEntryPick("2026-12-31T16:00", entry, due)).toBe(due);
    expect(dueAfterEntryPick("2026-12-31T09:00", entry, due)).toBe(due);
    // A new entry date takes Due to that date, at the same time.
    expect(dueAfterEntryPick("2026-12-29T14:18", entry, due)).toBe("2026-12-29T14:33");
    expect(dueAfterEntryPick("", entry, due)).toBe(due);
  });

  it("reads a typed time", () => {
    const cases: Array<[string, string | null]> = [
      ["11:07 am", "11:07"], ["5pm", "17:00"], ["5:30 p.m.", "17:30"], ["12 am", "00:00"], ["12pm", "12:00"],
      ["17:45", "17:45"], ["1745", "17:45"], ["9.05", "09:05"], ["11", "11:00"], ["12", "12:00"],
      ["3:15", "15:15"], ["03:15", "03:15"], ["0:30", "00:30"],
      ["25:00", null], ["10:75", null], ["13pm", null], ["soon", null], ["", null],
    ];
    for (const [typed, want] of cases) expect([typed, parseTypedTime(typed)]).toEqual([typed, want]);
  });
});

describe("the We Care switches", () => {
  const sql = readFileSync("drizzle/migrations/0448_wecare_meeting_type_and_task_times.sql", "utf8");

  it("are registered and switched on for ARN-249212 alone", () => {
    for (const key of [NO_FOLLOW_UP_MEETING_FLAG, TASK_TIMES_FLAG]) {
      expect(FEATURE_FLAG_KEYS.has(key)).toBe(true);
      expect(sql).toContain(`"${key}": true`);
    }
    expect(sql).toContain("= '249212'");
  });
});
