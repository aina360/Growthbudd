import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { countByMember, onlyTeamPeople } from "@/lib/review-meetings/team";

describe("meetings by team member (We Care)", () => {
  it("counts the meetings a person owns or attends", () => {
    const rows = [
      { rm_id: "a", attendees: [] },
      { rm_id: "b", attendees: [{ name: "x", kind: "user", refId: "a" }] },
      { rm_id: "b", attendees: null },
    ];
    expect([...countByMember(["a", "b", "c"], rows)]).toEqual([["a", 2], ["b", 2], ["c", 0]]);
  });

  it("offers the branch team alone in the Advanced filter", () => {
    const options = {
      rm_id: [{ value: "a", label: "Asha" }, { value: "z", label: "Zed" }],
      rm_name: [{ value: "Asha", label: "Asha" }, { value: "Zed", label: "Zed" }],
      meeting_mode: [{ value: "office", label: "Office" }],
    };
    expect(onlyTeamPeople(options, [{ id: "a", name: "Asha", status: "active", roles: ["rm"] }])).toEqual({
      rm_id: [{ value: "a", label: "Asha" }],
      rm_name: [{ value: "Asha", label: "Asha" }],
      meeting_mode: options.meeting_mode,
    });
  });

  it("is switched on for We Care alone, and the export follows it", () => {
    expect(readFileSync("drizzle/migrations/0497_wecare_meeting_team.sql", "utf8")).toContain("= '249212'");
    expect(readFileSync("src/lib/export/modules/work.ts", "utf8")).toContain('meetingTeam(tx, session, params.get("team"))');
  });
});
