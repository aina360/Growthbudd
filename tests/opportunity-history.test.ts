/**
 * The opportunity Timeline (2026-12-04): the wording of its lines, and the wiring
 * that must not drift (the database writes the history; the page shows the button).
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  describeOpportunityChanges, describeStageMove, describeTaskChanges, describeTaskCreated, type OpportunityLookups,
} from "@/lib/opportunities/history-format";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

const lookups: OpportunityLookups = {
  users: new Map([["u1", "Hardip Saha"], ["u2", "Aditya Panchal"]]),
  meetings: new Map([["m1", "2026-12-10T10:00:00.000Z"]]),
};

describe("opportunity changes", () => {
  it("reads as field, from, to — with names, money and days", () => {
    const lines = describeOpportunityChanges({
      owner_id: { from: "u1", to: "u2" },
      expected_value: { from: null, to: 500000 },
      status: { from: "open", to: "lost" },
      lost_reason: { from: null, to: "Bought elsewhere" },
      investment_mode: { from: "sip", to: "lumpsum" },
    }, lookups);
    expect(lines.map((l) => l.field)).toEqual(["status", "lost_reason", "expected_value", "investment_mode", "owner_id"]);
    expect(lines[0]).toMatchObject({ label: "Status", from: "Open", to: "Lost" });
    expect(lines[2].from).toBeNull();
    expect(lines[2].to).toContain("5");
    expect(lines[4]).toMatchObject({ label: "Owner", from: "Hardip Saha", to: "Aditya Panchal" });
  });

  it("says when it went to Later and came back", () => {
    const parked = describeOpportunityChanges({
      parked_at: { from: null, to: "2026-12-04T06:00:00+00:00" },
      revisit_on: { from: null, to: "2027-01-05" },
    }, lookups);
    expect(parked[0]).toMatchObject({ to: "Moved to Later", kind: "event", topic: "Later" });
    expect(parked[1]).toMatchObject({ label: "Revisit Date", to: "5 Jan 2027" });
    expect(describeOpportunityChanges({ parked_at: { from: "x", to: null } }, lookups)[0].to).toBe("Taken out of Later");
  });

  it("names a meeting and itemises a needs analysis", () => {
    const [meeting, needs] = describeOpportunityChanges({
      meeting_id: { from: null, to: "m1" },
      needs_analysis: { from: { dependants: 1, recordedAt: "a" }, to: { dependants: 2, recordedAt: "b", notes: "Spouse" } },
    }, lookups);
    expect(meeting.to).toBe("meeting on 10 Dec 2026, 3:30 pm");
    expect(needs.lines).toEqual(["Dependants: 1 → 2", "Notes: Spouse"]);
    // Only who recorded it and when changed: nothing to say.
    expect(describeOpportunityChanges({ needs_analysis: { from: { recordedAt: "a" }, to: { recordedAt: "b" } } }, lookups)).toEqual([]);
  });

  it("describes what a journey step recorded, only with that action's own fields", () => {
    const [line] = describeOpportunityChanges({
      step_details: {
        from: {},
        // meetingId / outcome left over from an earlier action on the same step.
        to: { identified: { action: "log_call", outcome: "no_answer", on: "2026-12-04", meetingAt: "2026-12-10T10:00:00Z", by: "u1", at: "x" } },
      },
    }, lookups);
    expect(line).toMatchObject({ label: "Call logged", to: "no answer · on 4 Dec 2026", kind: "note", topic: "Step activity" });
  });

  it("shows a stage move with its remark", () => {
    expect(describeStageMove("identified", "discussion", "Spoke to the client")[0]).toMatchObject({
      label: "Stage", kind: "set", note: "Spoke to the client",
    });
  });
});

describe("the opportunity's tasks", () => {
  it("says what was added and for whom", () => {
    const [line] = describeTaskCreated({ id: "t1", title: "Talk to Aditya", due: "2026-12-06T00:00:00Z", assigneeId: "u2" }, lookups);
    expect(line).toMatchObject({ label: "Task added", to: "Talk to Aditya", note: "due 6 Dec 2026, for Aditya Panchal", topic: "Tasks" });
  });

  it("shows status, due date and assignee changes — never remarks or description", () => {
    const lines = describeTaskChanges("t1", "Talk to Aditya", {
      status: { from: "open", to: "completed" },
      remarks: { from: null, to: "private" },
      description: { from: "a", to: "b" },
      due_at: { from: "2026-12-06T00:00:00Z", to: "2026-12-08T00:00:00Z" },
    }, lookups);
    expect(lines.map((l) => l.label)).toEqual(["Task status", "Task due date"]);
    expect(lines.every((l) => l.note === "Talk to Aditya" && l.topic === "Tasks")).toBe(true);
  });
});

describe("wiring", () => {
  it("the database writes the history, and it goes with a deleted opportunity", () => {
    const sql = read("drizzle/migrations/0312_opportunity_history.sql");
    expect(sql).toContain("AFTER INSERT OR UPDATE ON client_opportunities");
    expect(sql).toContain("REFERENCES client_opportunities(id) ON DELETE CASCADE");
    expect(sql).toContain("FORCE ROW LEVEL SECURITY");
    expect(sql).toContain("RAISE WARNING"); // a history failure never fails the save
  });

  it("the opening line says where the opportunity came from", () => {
    expect(read("src/lib/opportunities/history.ts")).toContain("note: `Came from: ${OPPORTUNITY_SOURCE_LABELS");
    expect(read("src/app/dashboard/leads/new/page.tsx")).toContain("?opportunity=new&from=enquiry");
    expect(read("src/components/opportunities/OpportunitiesPanel.tsx")).toContain('fromEnquiry ? "lead_match"');
  });

  it("the page has the button and the route checks access to the opportunity", () => {
    expect(read("src/app/dashboard/opportunities/[id]/page.tsx")).toContain("<OpportunityTimelineButton");
    const route = read("src/app/api/opportunities/[id]/history/route.ts");
    expect(route).toContain("requireInvestorView(session)");
    expect(route).toContain("loadViewableOpportunity(tx, session, id)");
  });
});
