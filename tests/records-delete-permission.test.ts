import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { can } from "@/lib/auth/rbac";
import { CAPABILITY_GROUPS } from "@/lib/auth/capability-catalog";
import { needsRecordDelete, requireRecordDelete } from "@/lib/auth/record-delete";
import { SESSION_COOKIE, signSession } from "@/lib/auth/jwt";
import { middleware } from "@/middleware";

/** "Delete records": one permission for deleting in every module (2026-12-16). */

const API = join(process.cwd(), "src", "app", "api");
function routes(dir = API): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? routes(p) : name === "route.ts" ? [p] : [];
  });
}
/** "…/api/tasks/[id]/route.ts" → "/api/tasks/abc" */
const urlOf = (file: string) =>
  "/api/" + file.slice(API.length + 1).replace(/\\/g, "/").replace(/\/?route\.ts$/, "").replace(/\[[^\]]+\]/g, "abc");

const who = (roles: string[], permissions: string[] = []) => ({ roles, permissions });

describe("who may delete records", () => {
  it("every working role keeps it by default; a viewer does not", () => {
    for (const r of ["owner", "rm", "back_office", "ops", "marketing", "compliance", "branch_head", "team_member", "insurance_team", "service_team"]) {
      expect(can([r], "records.delete"), r).toBe(true);
    }
    expect(can(["viewer"], "records.delete")).toBe(false);
  });

  it("a custom list without it takes it away; the owner always has it", () => {
    expect(can(["rm"], "records.delete", ["task.edit.all"])).toBe(false);
    expect(can(["rm"], "records.delete", ["task.edit.all", "records.delete"])).toBe(true);
    expect(can(["owner"], "records.delete", ["task.edit.all"])).toBe(true);
    expect(() => requireRecordDelete(who(["rm"], ["task.edit.all"]))).toThrow(/permission to delete/);
  });

  it("is offered on the Team Members permissions screen", () => {
    const keys = CAPABILITY_GROUPS.flatMap((g) => g.items.map((i) => i.key));
    expect(keys).toContain("records.delete");
    expect(CAPABILITY_GROUPS[0].group).toBe("Deleting Records");
  });
});

describe("which requests need it", () => {
  // No record is deleted: access, links, settings, or only a status changes.
  // business-entries / proposals / service-requests ask only for their delete form; masters asks inside the route.
  const exempt = [
    "/api/ai/chats/abc",
    "/api/amc-empanelments/abc",
    "/api/business-entries/abc",
    "/api/campaigns/abc",
    "/api/devices",
    "/api/employees/abc",
    "/api/families/abc/members",
    "/api/goals/abc",
    "/api/insurance/abc",
    "/api/integrations/nse-mf",
    "/api/investors/abc/portal-access",
    "/api/legal-registrations/abc",
    "/api/masters/abc",
    "/api/me/devices/abc",
    "/api/onboarding/abc",
    "/api/payroll/incentives/plans/abc",
    "/api/product-offerings/abc",
    "/api/proposals/abc",
    "/api/review-meetings/abc",
    "/api/risk-profiles/draft",
    "/api/saved-filters/abc",
    "/api/service-requests/abc",
    "/api/settings/dashboard-thresholds",
    "/api/settings/email-sender",
    "/api/settings/integrations/mailbox",
    "/api/settings/integrations/msg91",
    "/api/settings/integrations/vartify",
    "/api/settings/ui-layout",
    "/api/sip-rejections/abc",
    "/api/sop-links",
    "/api/sub-distributors/abc",
    "/api/tasks/abc/watchers",
    "/api/templates/abc",
  ];

  it("asks for the delete form of a route that can also cancel or close", () => {
    const asks = (path: string, query = "") => needsRecordDelete("DELETE", path, new URLSearchParams(query));
    for (const [path, del] of [
      ["/api/business-entries/abc", "mode=delete"],
      ["/api/proposals/abc", "mode=delete"],
      ["/api/service-requests/abc", "permanent=1"],
    ] as const) {
      expect(asks(path, del), path).toBe(true);
      expect(asks(path), path).toBe(false);
    }
    // Both forms of a task delete take it out of the lists.
    expect(asks("/api/tasks/abc")).toBe(true);
    expect(asks("/api/review-meetings/abc/purge")).toBe(true);
  });

  it("every DELETE route, except the ones that delete no record", () => {
    const deleting = routes()
      .filter((f) => /export\s+(async\s+function|const)\s+DELETE\b/.test(readFileSync(f, "utf8")))
      .map(urlOf)
      .filter((u) => !u.startsWith("/api/super-admin/"));
    expect(deleting.length).toBeGreaterThan(50);
    expect(deleting.filter((u) => !needsRecordDelete("DELETE", u)).sort()).toEqual(exempt);
  });

  it("asks only about DELETE under /api", () => {
    expect(needsRecordDelete("PATCH", "/api/tasks/abc")).toBe(false);
    expect(needsRecordDelete("DELETE", "/api/tasks/abc/")).toBe(true);
    expect(needsRecordDelete("DELETE", "/dashboard/tasks")).toBe(false);
  });

  it("every bulk route that can delete checks it", () => {
    const bulk = routes()
      // Goals' "delete" is Archive and meetings' is cancel.
      .filter((f) => /[\\/]bulk[\\/]route\.ts$/.test(f) && !/super-admin|[\\/](goals|review-meetings)[\\/]/.test(f))
      .filter((f) => /z\.(enum\(\[[^\]]*|literal\()"(delete|purge|trash)"/.test(readFileSync(f, "utf8")));
    expect(bulk.length).toBeGreaterThanOrEqual(8);
    for (const f of bulk) expect(readFileSync(f, "utf8"), urlOf(f)).toMatch(/requireRecordDelete\(session\)/);
    expect(readFileSync(join(API, "families", "cleanup-empty", "route.ts"), "utf8")).toMatch(/requireRecordDelete\(session\)/);
    expect(readFileSync(join(API, "masters", "[type]", "route.ts"), "utf8")).toMatch(/requireRecordDelete\(session\)/);
  });
});

describe("the middleware", () => {
  beforeAll(() => {
    process.env.NEXTAUTH_SECRET ||= "test-secret-test-secret-test-secret-123";
  });

  const call = async (method: string, path: string, permissions: string[], roles = ["rm"]) => {
    const token = await signSession({ userId: "u1", tenantId: "t1", roles, permissions, email: "a@b.in", name: "A", sid: "s1" } as any);
    return middleware(new NextRequest(`http://localhost${path}`, { method, headers: { cookie: `${SESSION_COOKIE}=${token}` } }));
  };

  it("refuses a delete without the permission", async () => {
    const res = await call("DELETE", "/api/tasks/abc", ["task.edit.all"]);
    expect(res.status).toBe(403);
    expect((await res.json()).error).toMatch(/permission to delete/);
  });

  it("lets it through with the permission, on role defaults, and for the owner", async () => {
    expect((await call("DELETE", "/api/tasks/abc", ["records.delete"])).status).toBe(200);
    expect((await call("DELETE", "/api/tasks/abc", [])).status).toBe(200);
    expect((await call("DELETE", "/api/tasks/abc", ["task.edit.all"], ["owner"])).status).toBe(200);
  });

  it("leaves editing and exempt routes alone", async () => {
    expect((await call("PATCH", "/api/tasks/abc", ["task.edit.all"])).status).toBe(200);
    expect((await call("DELETE", "/api/tasks/abc/watchers", ["task.edit.all"])).status).toBe(200);
  });
});
