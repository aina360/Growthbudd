import { expect, it } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { mobileActivityScope, mobileMeetingScope, mobileMetricScope, mobileSeesAll, mobileTaskScope } from "../src/lib/mobile/access";
import { canViewAllLeads, canEditAllLeads, leadScopeSql, loadEditableLead, loadViewableLead } from "../src/lib/leads/access";
const base = { userId: "11111111-1111-4111-8111-111111111111", tenantId: "22222222-2222-4222-8222-222222222222", email: "test@example.test", name: "Test", roles: ["rm"] };
const compile = (roles: string[], branchId?: string) => new PgDialect().sqlToQuery(mobileActivityScope({ ...base, roles, branchId }));
it("limits RMs to their own activities and branch heads to their branch", () => {
  expect(compile(["rm"]).params).toEqual([base.userId]);
  expect(compile(["branch_head"], base.tenantId).params).toEqual([base.tenantId]);
  // A branch head with no branch sees their own work, never nothing (2026-12-16).
  expect(compile(["branch_head"]).params).toEqual([base.userId]);
});
it("allows Owners and Operations firm access within the surrounding tenant transaction", () => {
  expect(compile(["owner"]).sql).toBe("TRUE");
  expect(compile(["ops"]).sql).toBe("TRUE");
});

it("keeps mobile RMs assigned-only by role, but honours a ticked view / edit all (2026-12-16)", () => {
  const plain = { ...base, mobile: true };
  expect(canViewAllLeads(plain)).toBe(false);
  expect(canEditAllLeads(plain)).toBe(false);
  expect(new PgDialect().sqlToQuery(leadScopeSql(plain)).params).toEqual([base.userId]);
  const ticked = { ...base, mobile: true, permissions: ["lead.view.assigned", "lead.view.all", "lead.edit.all"] };
  expect(canViewAllLeads(ticked)).toBe(true);
  expect(canEditAllLeads(ticked)).toBe(true);
  expect(new PgDialect().sqlToQuery(leadScopeSql(ticked)).sql).toBe("TRUE");
});

it("gives a mobile branch head with no branch their own leads, never the firm", () => {
  const session = { ...base, mobile: true, roles: ["branch_head"] };
  expect(new PgDialect().sqlToQuery(leadScopeSql(session)).params).toEqual([base.userId]);
  void loadViewableLead; void loadEditableLead;
});

it("an unticked capability takes the firm view away from ops; a ticked one widens an RM", () => {
  expect(mobileSeesAll({ ...base, roles: ["ops"] }, "task.view.all")).toBe(true);
  expect(mobileSeesAll({ ...base, roles: ["ops"], permissions: ["lead.view.all"] }, "task.view.all")).toBe(false);
  expect(mobileSeesAll({ ...base, roles: ["rm"] }, "task.view.all")).toBe(false);
  expect(mobileSeesAll({ ...base, roles: ["rm"], permissions: ["task.view.all"] }, "task.view.all")).toBe(true);
  expect(new PgDialect().sqlToQuery(mobileTaskScope({ ...base, roles: ["rm"], permissions: ["task.view.all"] })).sql).toBe("TRUE");
  // A role default kept in a customised list is not a step up: a branch head stays on their branch.
  expect(mobileSeesAll({ ...base, roles: ["branch_head"], branchId: base.tenantId, permissions: ["review_meeting.manage.all"] }, "review_meeting.manage.all")).toBe(false);
  expect(mobileMetricScope({ ...base, roles: ["rm"], permissions: ["investor.view.all"] })).toEqual({ tenantId: base.tenantId });
  expect(mobileMetricScope({ ...base, roles: ["rm"] })).toEqual({ tenantId: base.tenantId, rmIds: [base.userId] });
});

it("an RM's escalated task and an attended meeting are theirs in the app", () => {
  const t = new PgDialect().sqlToQuery(mobileTaskScope({ ...base, roles: ["rm"] }, "t"));
  expect(t.sql).toContain("'escalation'");
  const m = new PgDialect().sqlToQuery(mobileMeetingScope({ ...base, roles: ["rm"] }, "m"));
  expect(m.sql).toContain("m.attendees");
});

it("allows a configured branch head to assign leads while retaining branch-scoped reads", () => {
  const session = { ...base, mobile: true, roles: ["branch_head"], branchId: base.tenantId };
  expect(canEditAllLeads(session)).toBe(true);
  expect(new PgDialect().sqlToQuery(leadScopeSql(session)).params).toEqual([base.tenantId]);
});
