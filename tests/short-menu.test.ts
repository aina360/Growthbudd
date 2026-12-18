import { describe, expect, it } from "vitest";
import {
  cleanMenu, DEFAULT_ROLE_MENUS, MENU_CHOICES, MENU_HREFS, shortMenuFor,
} from "@/lib/nav/short-menu";
import { workingDaysIn } from "@/lib/team-usage/load";

describe("short menu by role", () => {
  it("gives the owner the full menu", () => {
    expect(shortMenuFor(["owner"], null)).toBeNull();
    expect(shortMenuFor(["owner", "rm"], null)).toBeNull();
  });

  it("gives an RM 8–10 items, Dashboard always among them", () => {
    const m = shortMenuFor(["rm"], null)!;
    expect(m.has("/dashboard")).toBe(true);
    expect(m.size).toBeGreaterThanOrEqual(8);
    expect(m.size).toBeLessThanOrEqual(11);
    expect(m.has("/dashboard/rta-imports")).toBe(false);
  });

  it("adds the lists of every role a person holds", () => {
    const m = shortMenuFor(["rm", "compliance"], null)!;
    expect(m.has("/dashboard/opportunities")).toBe(true);
    expect(m.has("/dashboard/risk-profiles")).toBe(true);
  });

  it("treats ops as back office", () => {
    expect(shortMenuFor(["ops"], null)!.has("/dashboard/rta-imports")).toBe(true);
  });

  it("uses the firm's own list, and the full menu when the firm switched it off", () => {
    const firm = { enabled: true, menus: { rm: ["/dashboard/tasks"] } };
    expect([...shortMenuFor(["rm"], firm)!].sort()).toEqual(["/dashboard", "/dashboard/tasks"]);
    // A role the firm did not touch keeps its default.
    expect(shortMenuFor(["compliance"], firm)!.has("/dashboard/risk-profiles")).toBe(true);
    expect(shortMenuFor(["rm"], { enabled: false, menus: {} })).toBeNull();
  });

  it("gives platform staff (no menu role) the full menu", () => {
    expect(shortMenuFor(["platform_admin"], null)).toBeNull();
  });

  it("only stores known items, once each", () => {
    expect(cleanMenu(["/dashboard/tasks", "/dashboard/tasks", "/evil", 3])).toEqual(["/dashboard/tasks"]);
    expect(cleanMenu("nope")).toEqual([]);
  });

  it("defaults only name items the settings page offers", () => {
    for (const list of Object.values(DEFAULT_ROLE_MENUS)) for (const h of list) expect(MENU_HREFS.has(h), h).toBe(true);
    const all = MENU_CHOICES.flatMap((g) => g.items.map((i) => i.href));
    expect(new Set(all).size).toBe(all.length);
  });
});

describe("team usage working days", () => {
  it("skips Sundays", () => {
    // Wed 16 Dec 2026, looking back 7 days: one Sunday (13 Dec).
    expect(workingDaysIn(7, new Date("2026-12-16T00:00:00Z"))).toBe(6);
    expect(workingDaysIn(1, new Date("2026-12-13T00:00:00Z"))).toBe(0);
  });
});
