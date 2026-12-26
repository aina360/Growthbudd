/**
 * Team Trainings — the rules, who may see what, and the list's conditions.
 * Nothing here needs a database (tests/trainings-db.test.ts does).
 */
import { describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { gatedNavKeyForPath, isGatableNav } from "@/config/nav-access";
import { mayEditTraining, trainingScope } from "@/lib/trainings/access";
import { AttendanceBody, durationText, joiningLink, NewTrainingBody, repeatLabel, TRAINING_CATEGORIES, TRAINING_MODES, TRAINING_STATUSES } from "@/lib/trainings/entry";
import { trainingConditions } from "@/lib/trainings/list-filter";
import { trainingCatalog } from "@/lib/filter/catalogs/training";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const BRANCH = "33333333-3333-4333-8333-333333333333";
const base = { title: "SEBI circular update", category: "regulatory", mode: "online", startsAt: "2026-12-20T15:30", attendeeIds: [A] };
const firstError = (v: unknown) => {
  const r = NewTrainingBody.safeParse(v);
  return r.success ? null : r.error.issues[0].message;
};

describe("a training", () => {
  it("is stored at its India time, with blanks as nothing and each person once", () => {
    const t = NewTrainingBody.parse({ ...base, title: "  SEBI   circular update ", durationHours: "1.5", trainer: " ", repeatMonths: "12", attendeeIds: [A, B, A], previousId: "" });
    expect(t).toMatchObject({
      title: "SEBI circular update", startsAt: "2026-12-20T10:00:00.000Z", durationHours: 1.5, trainer: null, repeatMonths: 12,
      attendeeIds: [A, B], isMandatory: false, allAttended: false, previousId: null,
    });
  });

  it("says what is missing or wrong", () => {
    expect(firstError({ ...base, title: " " })).toBe("Enter what the training is about.");
    expect(firstError({ ...base, startsAt: "" })).toBe("Choose the date and time.");
    expect(firstError({ ...base, attendeeIds: [] })).toBe("Choose who the training is for.");
    expect(firstError({ ...base, category: "party" })).toBe("Choose the type of training.");
    expect(firstError({ ...base, durationHours: "two" })).toBe("Duration must be a number.");
    expect(firstError({ ...base, durationHours: "0" })).toContain("Duration must be between");
    expect(firstError({ ...base, repeatMonths: "1.5" })).toBe("Choose how often it repeats.");
  });

  it("takes a score only between 0 and 100", () => {
    const row = { userId: A, attendance: "attended", score: "101", certificateNo: "", remarks: "" };
    expect(AttendanceBody.safeParse({ rows: [row] }).success).toBe(false);
    expect(AttendanceBody.parse({ rows: [{ ...row, score: "" }] }).rows[0]).toMatchObject({ score: null, certificateNo: null });
    expect(AttendanceBody.parse({ rows: [{ ...row, score: 0 }] }).rows[0].score).toBe(0);
  });

  it("reads well", () => {
    expect(durationText(45)).toBe("45 min");
    expect(durationText(60)).toBe("1 hour");
    expect(durationText(90)).toBe("1.5 hours");
    expect(durationText(null)).toBeNull();
    expect(repeatLabel(12)).toBe("Every year");
    expect(repeatLabel(5)).toBe("Every 5 months");
    expect(joiningLink("https://meet.example.com/abc")).toBe("https://meet.example.com/abc");
    expect(joiningLink("javascript:alert(1)")).toBeNull();
    expect(joiningLink("Head office, 2nd floor")).toBeNull();
  });
});

describe("who keeps the record", () => {
  const who = (roles: string[], extra: Record<string, unknown> = {}) =>
    trainingScope({ userId: A, tenantId: "t", branchId: null, roles, permissions: null, ...extra } as never);

  it("is the owner and compliance for the firm, a branch head for the branch, and everyone else for themselves", () => {
    expect(who(["owner"]).kind).toBe("firm");
    expect(who(["compliance"]).kind).toBe("firm");
    expect(who(["branch_head"], { branchId: BRANCH })).toMatchObject({ kind: "branch", branchId: BRANCH });
    expect(who(["rm"], { branchId: BRANCH }).kind).toBe("self");
    expect(who(["ops"]).kind).toBe("self");
  });

  it("lets a branch head change only what they set up", () => {
    const branch = who(["branch_head"], { branchId: BRANCH });
    expect(mayEditTraining(branch, { createdBy: A })).toBe(true);
    expect(mayEditTraining(branch, { createdBy: B })).toBe(false);
    expect(mayEditTraining(who(["owner"]), { createdBy: B })).toBe(true);
    expect(mayEditTraining(who(["rm"]), { createdBy: A })).toBe(false);
  });
});

describe("the list's conditions", () => {
  const render = (params: string, scope = { kind: "firm", userId: A } as Parameters<typeof trainingConditions>[1]) =>
    new PgDialect().sqlToQuery(sql.join(trainingConditions(B, scope, new URLSearchParams(params)), sql` AND `));

  it("binds what is typed, takes % literally and drops values it does not know", () => {
    const q = render("q=50%25&category=regulatory,party&held_from=2026-12-31&held_to=2026-12-01");
    expect(q.params).toContain("%50\\%%");
    expect(q.params).toContain("regulatory");
    expect(q.params).not.toContain("party");
    // A range picked backwards is read the way it was meant.
    expect(q.params.indexOf("2026-12-01")).toBeLessThan(q.params.indexOf("2026-12-31"));
  });

  it("limits someone who only attends to the trainings they are on", () => {
    expect(render("", { kind: "self", userId: A }).sql).toContain("team_training_attendees va");
    expect(render("").sql).not.toContain("team_training_attendees va");
  });
});

describe("the rest of the CRM knows it", () => {
  it("is one Sidebar Access item, with its own pages", () => {
    expect(isGatableNav("/dashboard/trainings")).toBe(true);
    expect(gatedNavKeyForPath("/dashboard/trainings/people")).toBe("/dashboard/trainings");
  });

  it("offers the same choices in the Advanced filter as on the form", () => {
    const enumOf = (key: string) => trainingCatalog.fields.find((f) => f.key === key)?.enumValues;
    expect(enumOf("category")).toEqual(TRAINING_CATEGORIES.map((o) => o.value));
    expect(enumOf("mode")).toEqual(TRAINING_MODES.map((o) => o.value));
    expect(enumOf("status")).toEqual(TRAINING_STATUSES.map((o) => o.value));
  });
});
