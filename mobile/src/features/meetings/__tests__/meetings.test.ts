/**
 * Meetings (CRM 0580f5df, 2026-12-02): a person picks Scheduled, Completed or
 * Cancelled; an older status stays readable. New meeting can make a Jitsi
 * room. The list's count chips count the rows they show.
 */
jest.mock("../../../api/client", () => ({ api: { get: jest.fn(), post: jest.fn(), patch: jest.fn(), del: jest.fn() } }));

import { reviewMeetingForm } from "../../forms/review-meetings";
import { MEETING_STATUS_CHOICES, MEETING_STATUS_LABEL, withCurrentStatus } from "../status-choices";
import { jitsiLink, isJitsiLink } from "../video-link";
import { inMeetingBucket, meetingBucketCounts, meetingBucketOf } from "../list-buckets";
import { meetingCalendarLinks } from "../calendar-links";

const init = (params: Record<string, string> = {}) => (reviewMeetingForm.initial as (p: Record<string, string>) => Record<string, any>)(params);
const field = (key: string) => reviewMeetingForm.sections!.flatMap((s) => s.fields).find((f) => f.key === key)!;
/** What the form engine does on a change: set, then apply derive. */
const change = (form: Record<string, any>, key: string, value: any) => {
  const next = { ...form, [key]: value };
  const d = reviewMeetingForm.derive!(next);
  return d ? { ...next, ...d } : next;
};

describe("New meeting — Initial status", () => {
  it("offers Scheduled, Completed and Cancelled, and sends the one picked", () => {
    expect((field("status").options as any[]).map((o) => o.value)).toEqual(["scheduled", "completed", "cancelled"]);
    expect((field("status").options as any[]).map((o) => o.label)).toEqual(["Scheduled", "Completed", "Cancelled"]);
    const body = reviewMeetingForm.buildBody({ ...init(), investorId: "11111111-1111-4111-8111-111111111111", status: "completed" }, {});
    expect(body.status).toBe("completed");
    expect(body).not.toHaveProperty("_videoLink");
  });
});

describe("New meeting — Generate video link", () => {
  it("makes a Jitsi room and sets the mode to Online", () => {
    let f = change({ ...init(), meetingMode: "office" }, "_videoLink", true);
    expect(isJitsiLink(f.locationOrLink)).toBe(true);
    expect(f.meetingMode).toBe("online");
    const link = f.locationOrLink;
    // Another change never makes a new room.
    f = change(f, "subject", "Review");
    expect(f.locationOrLink).toBe(link);
    const body = reviewMeetingForm.buildBody({ ...f, investorId: "11111111-1111-4111-8111-111111111111" }, {});
    expect(body.locationOrLink).toBe(link);
    expect(Object.keys(body).some((k) => k.startsWith("_"))).toBe(false);
  });
  it("switched off, takes back its own link — never one typed over it", () => {
    const on = change(init(), "_videoLink", true);
    expect(change(on, "_videoLink", false).locationOrLink).toBe("");
    const typed = change(change(on, "locationOrLink", "Office, 2nd floor"), "_videoLink", false);
    expect(typed.locationOrLink).toBe("Office, 2nd floor");
  });
  it("is meet.jit.si/mfd- and 12 characters", () => {
    expect(jitsiLink(() => 0)).toBe("https://meet.jit.si/mfd-aaaaaaaaaaaa");
    expect(jitsiLink()).toMatch(/^https:\/\/meet\.jit\.si\/mfd-[a-z0-9]{12}$/);
    expect(isJitsiLink("https://zoom.us/j/1")).toBe(false);
  });
});

describe("the meeting page's Status", () => {
  it("keeps an older meeting's own status readable", () => {
    expect(withCurrentStatus(MEETING_STATUS_CHOICES, "confirmed").map(([v]) => v)).toEqual(["scheduled", "completed", "cancelled", "confirmed"]);
    expect(withCurrentStatus(MEETING_STATUS_CHOICES, "completed")).toHaveLength(3);
    expect(MEETING_STATUS_LABEL.no_show).toBe("No-show");
  });
});

describe("Meetings list count chips", () => {
  const NOW = Date.parse("2026-12-03T06:00:00Z");
  const rows = [
    { id: "a", status: "scheduled", meeting_date: "2026-12-04T05:30:00.000Z" },
    { id: "b", status: "confirmed", meeting_date: "2026-12-01 05:30:00+00" },
    { id: "c", status: "completed", meeting_date: "2026-11-20T05:30:00Z" },
    { id: "d", status: "cancelled", meeting_date: "2026-12-10T05:30:00Z" },
    { id: "e", status: "no_show", meeting_date: "2026-11-01T05:30:00Z" },
    { id: "f", status: "scheduled", meeting_date: null },
  ];
  it("counts each row under one chip; rescheduled / no-show / undated are All only", () => {
    expect(meetingBucketCounts(rows, NOW)).toEqual({ upcoming: 1, overdue: 1, completed: 1, cancelled: 1 });
    expect(meetingBucketOf(rows[4], NOW)).toBeNull();
    expect(meetingBucketOf(rows[5], NOW)).toBeNull();
  });
  it("a chip shows exactly the rows it counts", () => {
    const counts = meetingBucketCounts(rows, NOW);
    for (const b of ["upcoming", "overdue", "completed", "cancelled"] as const) expect(inMeetingBucket(rows, b, NOW)).toHaveLength(counts[b]);
    expect(inMeetingBucket(rows, "", NOW)).toHaveLength(rows.length);
    expect(inMeetingBucket(rows, "overdue", NOW).map((r) => r.id)).toEqual(["b"]);
  });
});

describe("Add to calendar", () => {
  it("fills Google and Outlook from the saved meeting, and the .ics is the CRM's", () => {
    const c = meetingCalendarLinks({ id: "m1", start: "2026-12-04T05:30:00.000Z", durationMinutes: 45, title: "Review — Asha", details: "Agenda", location: "https://meet.jit.si/mfd-x" });
    expect(c.valid).toBe(true);
    expect(c.google).toContain("dates=20261204T053000Z/20261204T061500Z");
    expect(c.ics).toBe("/api/review-meetings/m1/calendar.ics");
    expect(meetingCalendarLinks({ id: "m1", start: "", title: "x" }).valid).toBe(false);
  });
});
