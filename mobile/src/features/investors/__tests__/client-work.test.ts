/** The Overview tab's open tasks and upcoming meetings. */
import { canCompleteTask, isOverdue, istDayStart, openClientTasks, upcomingMeetings } from "../client-work";

// 3 Dec 2026, 09:00 in India.
const NOW = new Date("2026-12-03T03:30:00Z");

describe("open client tasks", () => {
  it("keeps open / in progress / blocked, drops completed and cancelled", () => {
    const rows = openClientTasks([
      { id: "a", status: "open" }, { id: "b", status: "completed" }, { id: "c", status: "in_progress" },
      { id: "d", status: "cancelled" }, { id: "e", status: "blocked" }, { id: "f", status: null },
    ]);
    expect(rows.map((t) => t.id).sort()).toEqual(["a", "c", "e", "f"]);
  });

  it("soonest due first, undated after (newest first)", () => {
    const rows = openClientTasks([
      { id: "undated-old", status: "open", createdAt: "2026-11-01T00:00:00Z" },
      { id: "later", status: "open", dueAt: "2026-12-10T04:30:00Z" },
      { id: "undated-new", status: "open", createdAt: "2026-12-01T00:00:00Z" },
      { id: "overdue", status: "open", dueAt: "2026-11-28T04:30:00Z" },
    ]);
    expect(rows.map((t) => t.id)).toEqual(["overdue", "later", "undated-new", "undated-old"]);
  });

  it("is overdue only with a due date in the past", () => {
    expect(isOverdue({ dueAt: "2026-12-02T04:30:00Z" }, NOW)).toBe(true);
    expect(isOverdue({ dueAt: "2026-12-04T04:30:00Z" }, NOW)).toBe(false);
    expect(isOverdue({ dueAt: null }, NOW)).toBe(false);
  });
});

describe("upcoming meetings", () => {
  it("starts at midnight India time", () => {
    expect(new Date(istDayStart(NOW)).toISOString()).toBe("2026-12-02T18:30:00.000Z");
  });

  it("today (even earlier today) to 30 days on, still to happen, soonest first", () => {
    const rows = upcomingMeetings([
      { id: "earlier-today", status: "scheduled", meetingDate: "2026-12-03T02:00:00Z" },
      { id: "yesterday", status: "scheduled", meetingDate: "2026-12-02T10:00:00Z" },
      { id: "next-week", status: "confirmed", meetingDate: "2026-12-10T05:00:00Z" },
      { id: "too-far", status: "scheduled", meetingDate: "2027-01-20T05:00:00Z" },
      { id: "cancelled", status: "cancelled", meetingDate: "2026-12-05T05:00:00Z" },
      { id: "done", status: "completed", meetingDate: "2026-12-03T06:00:00Z" },
      { id: "moved", status: "rescheduled", meetingDate: "2026-12-04T05:00:00Z" },
      { id: "undated", status: "scheduled", meetingDate: null },
    ], NOW);
    expect(rows.map((m) => m.id)).toEqual(["earlier-today", "moved", "next-week"]);
  });
});

describe("who may quick-complete", () => {
  const t = { assigneeId: "u1", createdById: "u2", collaboratorIds: ["u3"], meta: { checklist: [{ assigneeId: "u4" }] } };
  it("anyone with task.edit.all", () => {
    expect(canCompleteTask(t, "zz", ["task.edit.all"])).toBe(true);
  });
  it("an assigned-only editor on their own, created, shared or sub-task work", () => {
    for (const u of ["u1", "u2", "u3", "u4"]) expect(canCompleteTask(t, u, ["task.edit.assigned"])).toBe(true);
    expect(canCompleteTask(t, "u9", ["task.edit.assigned"])).toBe(false);
  });
  it("nobody without an edit capability", () => {
    expect(canCompleteTask(t, "u1", ["task.view.all"])).toBe(false);
    expect(canCompleteTask(t, "u1", undefined)).toBe(false);
  });
});
