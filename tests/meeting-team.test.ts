import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { countByMember } from "@/lib/review-meetings/team";

describe("meetings by team member (We Care)", () => {
  it("counts the meetings a person owns or attends", () => {
    const rows = [
      { rm_id: "a", attendees: [] },
      { rm_id: "b", attendees: [{ name: "x", kind: "user", refId: "a" }] },
      { rm_id: "b", attendees: null },
    ];
    expect([...countByMember(["a", "b", "c"], rows)]).toEqual([["a", 2], ["b", 2], ["c", 0]]);
  });

  it("is switched on for We Care alone, and the export follows it", () => {
    expect(readFileSync("drizzle/migrations/0497_wecare_meeting_team.sql", "utf8")).toContain("= '249212'");
    expect(readFileSync("src/lib/export/modules/work.ts", "utf8")).toContain('meetingTeam(tx, session, params.get("team"))');
  });
});
