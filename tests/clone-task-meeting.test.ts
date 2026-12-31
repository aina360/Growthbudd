/** "Clone" on a task and on a meeting: what the copy starts with. */

import { describe, expect, it } from "vitest";
import { cloneTaskBody, type CloneSource } from "@/lib/tasks/clone";
import { RequestLineInput } from "@/lib/tasks/request-line-input";
import { meetingClone, type MeetingCloneSource } from "@/lib/review-meetings/clone";

const ME = "11111111-1111-4111-8111-111111111111";
const RM = "22222222-2222-4222-8222-222222222222";
const OPS = "33333333-3333-4333-8333-333333333333";
const GONE = "44444444-4444-4444-8444-444444444444";
const CLIENT = "55555555-5555-4555-8555-555555555555";
const active = new Set([ME, RM, OPS]);
const now = new Date("2026-12-31T06:00:00Z");

const line = { investorId: CLIENT, investorName: "A Client", requestKey: "purchase", schemeName: "A Fund", amount: 5000, txnStatus: "completed" };
const task: CloneSource = {
  title: "Purchase for A Client",
  type: "purchase",
  priority: "high",
  subjectType: "investor",
  subjectId: CLIENT,
  relatedInvestorId: null,
  assigneeId: RM,
  collaboratorIds: [OPS, GONE],
  dueAt: new Date("2027-01-05T00:00:00Z"),
  remindAt: new Date("2026-12-01T00:00:00Z"),
  tags: ["urgent"],
  meta: {
    request: { lines: [line, { ...line, txnStatus: "rejected" }] },
    boValue: 10000,
    checklist: [{ id: "a", text: "Collect cheque", done: true, doneAt: "x", status: "completed", assigneeId: GONE, actionDate: "2026-12-20", movedToTaskId: OPS }],
    businessEntryId: "b", businessEntryIds: ["b"], opportunityId: "o", workStatus: "done",
  },
};

describe("cloning a task", () => {
  const body = cloneTaskBody(task, { userId: ME, active, now });

  it("copies what was typed and starts open", () => {
    expect(body).toMatchObject({
      title: task.title, type: "purchase", priority: "high", status: "open", assigneeId: RM,
      relatedInvestorId: CLIENT, boValue: 10000, tags: ["urgent"], dueAt: "2027-01-05T00:00:00.000Z",
    });
    for (const k of ["entryAt", "entryDate", "recurrence", "remindAt"]) expect(body).not.toHaveProperty(k);
  });

  it("has no row marked, no sub-task done and nothing of the first booking", () => {
    const lines = (body.request as { lines: Array<Record<string, unknown>> }).lines;
    expect(lines).toHaveLength(2);
    for (const l of lines) {
      expect(l).not.toHaveProperty("txnStatus");
      expect(RequestLineInput.safeParse(l).success).toBe(true);
    }
    expect(body.checklist).toEqual([{ id: "a", text: "Collect cheque", done: false, actionDate: "2026-12-20" }]);
    expect(JSON.stringify(body)).not.toMatch(/businessEntry|opportunityId|workStatus|movedToTaskId/);
  });

  it("gives nobody who has left the copy", () => {
    expect(body.collaboratorIds).toEqual([OPS]);
    expect(cloneTaskBody({ ...task, assigneeId: GONE }, { userId: ME, active, now }).assigneeId).toBe(ME);
  });

  it("keeps a reminder that is still to come", () => {
    expect(cloneTaskBody({ ...task, remindAt: "2027-01-04T04:30:00Z" }, { userId: ME, active, now }).remindAt).toBe("2027-01-04T04:30:00.000Z");
  });
});

const meeting: MeetingCloneSource = {
  investorId: CLIENT,
  rmId: RM,
  category: "review",
  meetingType: "goal_review",
  meetingDate: new Date("2027-01-05T05:40:00Z"),
  durationMinutes: "45",
  meetingMode: "online",
  locationOrLink: "https://teams.example/x",
  teamsMeetingId: "t1",
  attendees: [{ kind: "user", refId: OPS }, { kind: "user", refId: GONE }, { kind: "user", refId: RM }, { kind: "guest", name: "G" }],
};

describe("cloning a meeting", () => {
  it("fills the form with the booking, on India time", () => {
    expect(meetingClone(meeting, { active, now })).toMatchObject({
      kind: "client", investorId: CLIENT, day: "2027-01-05", time: "11:10", durationMinutes: "45",
      meetingType: "goal_review", rmId: RM, coAttendeeIds: [OPS],
    });
  });

  it("leaves a Teams link the CRM made behind, and keeps a typed one", () => {
    expect(meetingClone(meeting, { active, now }).locationOrLink).toBe("");
    expect(meetingClone({ ...meeting, teamsMeetingId: null }, { active, now }).locationOrLink).toBe("https://teams.example/x");
  });

  it("does not repeat a date that has passed", () => {
    const past = meetingClone({ ...meeting, meetingDate: "2026-12-01T05:30:00Z" }, { active, now });
    expect(past.day).toBeNull();
    expect(past.time).toBe("11:00");
  });

  it("knows a lead's meeting from one with someone else", () => {
    expect(meetingClone({ ...meeting, investorId: null, leadId: CLIENT }, { active, now }).kind).toBe("lead");
    expect(meetingClone({ ...meeting, investorId: null, withName: "A Bank" }, { active, now }).kind).toBe("other");
  });
});
