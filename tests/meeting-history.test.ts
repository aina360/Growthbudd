/**
 * The meeting Timeline (2026-12-18): the wording of its lines, and the wiring that
 * must not drift (the database writes the history; the page shows the button).
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describeMeetingChanges, type MeetingLookups } from "@/lib/review-meetings/history-format";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

const lookups: MeetingLookups = {
  users: new Map([["u1", "Nimesh Jariwala"], ["u2", "Aditya Panchal"]]),
  records: new Map([["c1", "Dhyani Vashi"]]),
};

describe("meeting changes", () => {
  it("reads as field, from, to — with names, modes and statuses", () => {
    const lines = describeMeetingChanges({
      rm_id: { from: "u1", to: "u2" },
      status: { from: "scheduled", to: "completed" },
      meeting_mode: { from: "office", to: "client_place" },
      duration_minutes: { from: "30", to: "45" },
      investor_id: { from: null, to: "c1" },
    }, lookups);
    expect(lines.map((l) => l.field)).toEqual(["status", "duration_minutes", "meeting_mode", "investor_id", "rm_id"]);
    expect(lines[0]).toMatchObject({ label: "Status", from: "Scheduled", to: "Completed" });
    expect(lines[1]).toMatchObject({ from: "30 minutes", to: "45 minutes" });
    expect(lines[2]).toMatchObject({ from: "Office", to: "Client place" });
    expect(lines[3]).toMatchObject({ label: "Client", from: null, to: "Dhyani Vashi" });
    expect(lines[4]).toMatchObject({ label: "RM", from: "Nimesh Jariwala", to: "Aditya Panchal" });
  });

  it("shows the date and time in India time, and skips a change that reads the same", () => {
    const lines = describeMeetingChanges({
      meeting_date: { from: "2026-12-03T12:00:00+00:00", to: "2026-12-04T10:00:00+00:00" },
      subject: { from: "Hi", to: "Hi" },
    }, lookups);
    expect(lines).toHaveLength(1);
    expect(lines[0].from).toBe("3 Dec 2026, 5:30 pm");
    expect(lines[0].to).toBe("4 Dec 2026, 3:30 pm");
  });

  it("lists attendees, action items and files added and removed", () => {
    const lines = describeMeetingChanges({
      attendees: {
        from: [{ name: "Asha", kind: "guest" }],
        to: [{ name: "Asha", kind: "guest" }, { name: "Nimesh Jariwala", kind: "user" }],
      },
      action_items: {
        from: [{ title: "Send KYC form", assigneeId: null, dueAt: null }, { title: "Old item", assigneeId: null, dueAt: null }],
        to: [{ title: "Send KYC form", assigneeId: "u1", dueAt: "2026-12-20" }, { title: "Book SIP", assigneeId: null, dueAt: null }],
      },
      attachments: { from: [], to: ["notes.pdf"] },
    }, lookups);
    expect(lines.map((l) => l.kind)).toEqual(["lines", "lines", "lines"]);
    expect(lines[0].lines).toEqual(["Added Nimesh Jariwala (team member)"]);
    expect(lines[1].lines).toEqual([
      "Changed “Send KYC form” — Nimesh Jariwala, due 20 Dec 2026",
      "Added “Book SIP”",
      "Removed “Old item”",
    ]);
    expect(lines[2].lines).toEqual(["Added “notes.pdf”"]);
  });

  it("never says an unchanged list changed", () => {
    expect(describeMeetingChanges({
      attendees: { from: [{ name: "A", kind: "guest" }], to: [{ name: "a", kind: "guest" }] },
    }, lookups)).toEqual([]);
  });
});

describe("meeting Timeline wiring", () => {
  const sql = read("drizzle/migrations/0380_meeting_history.sql");
  it("the database writes the history, under row-level security", () => {
    expect(sql).toContain("CREATE TRIGGER review_meetings_record_history");
    expect(sql).toContain("FORCE ROW LEVEL SECURITY");
    expect(sql).toContain("CREATE POLICY tenant_isolation ON meeting_history");
    expect(sql).toContain("RAISE WARNING");
  });
  it("application code never writes meeting_history", () => {
    for (const f of ["src/lib/review-meetings/history.ts", "src/app/api/review-meetings/[id]/history/route.ts"]) {
      expect(read(f)).not.toMatch(/INSERT INTO meeting_history|insert\(meetingHistory\)/);
    }
  });
  it("the meeting page has the View Timeline button, over the same access as opening the meeting", () => {
    expect(read("src/app/dashboard/review-meetings/[id]/page.tsx")).toContain("<MeetingTimelineButton");
    expect(read("src/app/api/review-meetings/[id]/history/route.ts")).toContain("canSeeMeeting");
  });
});
