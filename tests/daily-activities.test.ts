/**
 * Daily Activities (Khushi Wealth, 2026-12-17): its field rules, who may see
 * whose days, and that a firm without the switch cannot see or call any of it.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  flags: {} as Record<string, unknown>,
  roles: ["owner"] as string[],
  permissions: null as string[] | null,
  transactions: 0,
}));

vi.mock("@/lib/auth/session", () => {
  const session = async () => ({
    userId: "11111111-1111-4111-8111-111111111111",
    tenantId: "22222222-2222-4222-8222-222222222222",
    roles: state.roles,
    permissions: state.permissions,
    email: "x@t.in",
    name: "X",
  });
  return { requireSession: session, requirePageSession: session };
});
vi.mock("@/lib/auth/license", () => ({
  loadTenantLicense: async () => ({ featureFlags: state.flags }),
  assertActiveLicense: async () => {},
}));
// The database is never reached by a refused request; this counts any that is.
vi.mock("@/db/client", () => ({
  withTenant: async () => {
    state.transactions++;
    return { rows: [], total: 0, page: 1, totalPages: 1, hasAny: false };
  },
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

import { NextRequest } from "next/server";
import { FEATURE_FLAGS, sanitizeFeatureFlagOverride } from "@/config/feature-flags";
import { ALL_NAV_ITEMS, gatedNavKeyForPath } from "@/config/nav-access";
import { DAILY_ACTIVITIES_FLAG, activityViewer } from "@/lib/daily-activities/access";
import {
  ACTIVITY_LABELS, ACTIVITY_STATUSES, ActivityCreateBody, ActivityPatchBody, isFiltered, parseActivityFilter,
} from "@/lib/daily-activities/entry";
import { requireDailyActivityPage } from "@/lib/daily-activities/page";
import * as collection from "@/app/api/daily-activities/route";
import * as item from "@/app/api/daily-activities/[id]/route";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

const me = "11111111-1111-4111-8111-111111111111";

beforeEach(() => {
  state.flags = {};
  state.roles = ["owner"];
  state.permissions = null;
  state.transactions = 0;
});

describe("the fields", () => {
  it("are team member, date and the tasks done, each with a status", () => {
    expect(Object.values(ACTIVITY_LABELS)).toEqual(["Team Member", "Date", "Tasks done", "Status"]);
    expect([...ACTIVITY_STATUSES]).toEqual(["completed", "in_progress", "pending"]);
  });

  it("need a team member, a date and at least one task", () => {
    const tasks = [{ task: "Called Meera", status: "completed" }];
    expect(ActivityCreateBody.safeParse({ userId: me, activityDate: "2026-12-17", tasks }).success).toBe(true);
    expect(ActivityCreateBody.safeParse({ activityDate: "2026-12-17", tasks }).success).toBe(false);
    expect(ActivityCreateBody.safeParse({ userId: me, tasks }).success).toBe(false);
    expect(ActivityCreateBody.safeParse({ userId: me, activityDate: "2026-02-30", tasks }).success).toBe(false);
    for (const none of [undefined, [], [{ task: "   ", status: "pending" }]]) {
      const r = ActivityCreateBody.safeParse({ userId: me, activityDate: "2026-12-17", tasks: none });
      expect(r.success ? "" : r.error.issues[0].path[0]).toBe("tasks");
    }
  });

  it("drop blank lines and tidy spaces", () => {
    const parsed = ActivityCreateBody.parse({
      userId: me, activityDate: "2026-12-17",
      tasks: [{ task: "  KYC   for\nRohan ", status: "in_progress" }, { task: "", status: "completed" }],
    });
    expect(parsed.tasks).toEqual([{ task: "KYC for Rohan", status: "in_progress" }]);
  });

  it("refuse a status that is not in the list, a very long task and too many lines", () => {
    const body = (tasks: unknown) => ActivityCreateBody.safeParse({ userId: me, activityDate: "2026-12-17", tasks }).success;
    expect(body([{ task: "a", status: "done" }])).toBe(false);
    expect(body([{ task: "a" }])).toBe(false);
    expect(body([{ task: "x".repeat(501), status: "pending" }])).toBe(false);
    expect(body(Array.from({ length: 51 }, () => ({ task: "a", status: "pending" })))).toBe(false);
  });

  it("an edit changes only what it sends", () => {
    expect(ActivityPatchBody.parse({ activityDate: "2026-12-16" })).toEqual({ activityDate: "2026-12-16" });
    expect(ActivityPatchBody.safeParse({ tasks: [] }).success).toBe(false);
  });

  it("read the search and the filters from the URL", () => {
    expect(parseActivityFilter({
      q: " kyc ", activity_from: "2026-12-30", activity_to: "2026-12-01", member: `${me},junk`, status: "pending,done", page: "3",
    })).toEqual({ q: "kyc", from: "2026-12-01", to: "2026-12-30", members: [me], statuses: ["pending"], page: 3 });
    const junk = parseActivityFilter({ activity_from: "yesterday", member: "' OR 1=1", status: "x", page: "-2" });
    expect(junk).toEqual({ q: "", from: "", to: "", members: [], statuses: [], page: 1 });
    expect(isFiltered(junk)).toBe(false);
    expect(isFiltered(parseActivityFilter({ status: "completed" }))).toBe(true);
    expect(isFiltered(parseActivityFilter({ page: "4" }))).toBe(false);
  });
});

describe("whose days someone sees", () => {
  const seesAll = (roles: string[], permissions: string[] | null = null) =>
    activityViewer({ tenantId: "t", userId: me, roles, permissions }).seesAll;

  it("everyone's with the Tasks module's firm view, else only their own", () => {
    // A Viewer reads everything, and writes nothing (canEdit, below).
    for (const role of ["owner", "branch_head", "back_office", "ops", "compliance", "viewer"]) expect(seesAll([role])).toBe(true);
    for (const role of ["rm", "team_member", "insurance_team"]) expect(seesAll([role])).toBe(false);
  });

  it("follows a customised permission list", () => {
    expect(seesAll(["rm"], ["task.view.all"])).toBe(true);
    expect(seesAll(["back_office"], ["task.view.assigned"])).toBe(false);
  });
});

describe("the firm switch", () => {
  const url = "http://test/api/daily-activities";
  const ctx = { params: Promise.resolve({ id: me }) };
  const body = JSON.stringify({ userId: me, activityDate: "2026-12-17", tasks: [{ task: "a", status: "completed" }] });
  const calls: [string, () => Promise<Response>][] = [
    ["list", () => collection.GET(new NextRequest(url))],
    ["add", () => collection.POST(new NextRequest(url, { method: "POST", body }))],
    ["read", () => item.GET(new NextRequest(url), ctx)],
    ["edit", () => item.PATCH(new NextRequest(url, { method: "PATCH", body: "{}" }), ctx)],
    ["delete", () => item.DELETE(new NextRequest(url, { method: "DELETE" }), ctx)],
  ];

  it("is registered as a boolean flag", () => {
    expect(FEATURE_FLAGS.some((f) => f.key === DAILY_ACTIVITIES_FLAG && f.type === "boolean")).toBe(true);
    expect(sanitizeFeatureFlagOverride({ [DAILY_ACTIVITIES_FLAG]: true })).toEqual({ [DAILY_ACTIVITIES_FLAG]: true });
  });

  it("off: every API answers not found and no page opens, without touching the database", async () => {
    for (const flags of [{}, { [DAILY_ACTIVITIES_FLAG]: false }, { [DAILY_ACTIVITIES_FLAG]: "true" }, { visitorRegister: true }]) {
      state.flags = flags;
      for (const [name, call] of calls) expect([name, (await call()).status]).toEqual([name, 404]);
      await expect(requireDailyActivityPage()).rejects.toThrow("NEXT_NOT_FOUND");
    }
    expect(state.transactions).toBe(0);
  });

  it("on: a Viewer reads but cannot add, edit or delete", async () => {
    state.flags = { [DAILY_ACTIVITIES_FLAG]: true };
    state.roles = ["viewer"];
    expect((await calls[0][1]()).status).toBe(200);
    for (const i of [1, 3, 4]) expect((await calls[i][1]()).status).toBe(403);
    await expect(requireDailyActivityPage()).resolves.toMatchObject({ canEdit: false });
  });

  it.each(["owner", "rm", "team_member", "branch_head", "back_office", "insurance_team"])("on: a %s can record a day", async (role) => {
    state.flags = { [DAILY_ACTIVITIES_FLAG]: true };
    state.roles = [role];
    expect((await calls[1][1]()).status).toBe(201);
  });

  it("on: an invalid entry is refused before the database", async () => {
    state.flags = { [DAILY_ACTIVITIES_FLAG]: true };
    const res = await collection.POST(new NextRequest(url, { method: "POST", body: JSON.stringify({ tasks: [] }) }));
    expect(res.status).toBe(400);
    expect(state.transactions).toBe(0);
  });

  it("every page runs the gate itself", () => {
    const dir = "src/app/dashboard/daily-activities";
    const pages = (readdirSync(join(root, dir), { recursive: true }) as string[]).filter((f) => f.endsWith("page.tsx"));
    expect(pages).toHaveLength(4);
    for (const page of pages) expect(read(`${dir}/${page}`)).toContain("await requireDailyActivityPage()");
  });

  it("the menu item is drawn only with the flag, and no saved sidebar list can hide it", () => {
    expect(read("src/app/dashboard/layout.tsx")).toMatch(/href: "\/dashboard\/daily-activities",[^}]*flag: "dailyActivities"/);
    expect(ALL_NAV_ITEMS.some((i) => i.key.startsWith("/dashboard/daily-activities"))).toBe(false);
    expect(gatedNavKeyForPath("/dashboard/daily-activities/new")).toBeNull();
  });
});

describe("migration 0371", () => {
  const sqlText = read("drizzle/migrations/0371_daily_activities.sql");
  it("forces row-level security with the tenant_isolation policy", () => {
    expect(sqlText).toContain("ALTER TABLE daily_activities ENABLE ROW LEVEL SECURITY");
    expect(sqlText).toContain("ALTER TABLE daily_activities FORCE ROW LEVEL SECURITY");
    expect(sqlText).toContain("CREATE POLICY tenant_isolation ON daily_activities");
  });

  it("switches the module on for ARN 195636 only, under the platform-admin context the RLS needs", () => {
    expect(sqlText).toContain(`'{"${DAILY_ACTIVITIES_FLAG}": true}'::jsonb`);
    expect(sqlText).toContain("regexp_replace(t.arn, '[^0-9]', '', 'g') = '195636'");
    expect(sqlText).toContain("app.is_platform_admin");
  });
});
