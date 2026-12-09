/**
 * "Other" on the New meeting form: a meeting with someone who is not a client, a
 * lead or a family, named in `with_name`.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { meetingTaskSubject } from "@/lib/review-meetings/subject";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("what a meeting's tasks are about", () => {
  it("follows the lead, else the client", () => {
    expect(meetingTaskSubject({ leadId: "l1" })).toEqual({ subjectType: "lead", subjectId: "l1" });
    expect(meetingTaskSubject({ investorId: "i1", leadId: null })).toEqual({ subjectType: "investor", subjectId: "i1" });
  });

  it("is internal for a meeting with someone else — never a client task with no client", () => {
    expect(meetingTaskSubject({ investorId: null, leadId: null })).toEqual({ subjectType: "internal", subjectId: null });
  });
});

describe("wiring", () => {
  it("the database allows a meeting with only a typed name, and never a blank one", () => {
    const sql = read("drizzle/migrations/0313_meeting_with_other.sql");
    expect(sql).toContain("ADD COLUMN IF NOT EXISTS with_name TEXT");
    expect(sql).toContain("NULLIF(btrim(with_name), '') IS NOT NULL");
  });

  it("the form offers Other and sends the name", () => {
    const form = read("src/components/review-meetings/ScheduleMeetingForm.tsx");
    expect(form).toContain('{ k: "other", label: "Other", Icon: PenLine }');
    expect(form).toContain('subjectKind === "other") body.withName = form.withName.trim()');
  });

  it("the API takes exactly one of client, lead or name, and raises no client event for Other", () => {
    const route = read("src/app/api/review-meetings/route.ts");
    expect(route).toContain("[b.investorId, b.leadId, b.withName].filter(Boolean).length === 1");
    expect(route).toContain("if (!recordOnly && subjectId) await tx.insert(eventsOutbox)");
  });

  it("the list, the meeting page and the export show the typed name", () => {
    expect(read("src/app/dashboard/review-meetings/page.tsx")).toContain("COALESCE(i.name, l.name, m.with_name) AS party_name");
    expect(read("src/app/dashboard/review-meetings/[id]/page.tsx")).toContain("data.meeting.withName");
    expect(read("src/lib/export/modules/work.ts")).toContain("COALESCE(i.name, l.name, m.with_name)");
  });
});
