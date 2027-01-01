import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { can } from "@/lib/auth/rbac";
import { CAPABILITY_GROUPS } from "@/lib/auth/capability-catalog";
import { mayUseEquityDesk } from "@/lib/equity/access";

/** "Equity desk" opens the desk for one person without the firm's business reports (2027-01-01). */

const person = (roles: string[], permissions?: string[]) => ({ tenantId: "t", roles, permissions });

describe("who may use the Equity desk", () => {
  it("nobody gains or loses it by default", () => {
    for (const r of ["owner", "rm", "branch_head", "team_member", "back_office", "ops", "compliance", "service_team", "marketing", "insurance_team"]) {
      expect(mayUseEquityDesk(person([r])), r).toBe(can([r], "reports.business") || can([r], "reports.manage"));
    }
    expect(mayUseEquityDesk(person(["rm"]))).toBe(false);
    expect(mayUseEquityDesk(person(["rm"], ["reports.business"]))).toBe(true);
  });

  it("the tick opens the desk and no firm report", () => {
    const p = person(["rm"], ["investor.view.assigned", "equity.desk"]);
    expect(mayUseEquityDesk(p)).toBe(true);
    expect(can(p.roles, "reports.business", p.permissions)).toBe(false);
    expect(can(p.roles, "reports.manage", p.permissions)).toBe(false);
  });

  it("is offered on the permissions screen, and the menu and every desk route accept it", () => {
    expect(CAPABILITY_GROUPS.flatMap((g) => g.items.map((i) => i.key))).toContain("equity.desk");
    const menu = readFileSync("src/app/dashboard/layout.tsx", "utf8");
    expect(menu.slice(menu.indexOf('"/dashboard/equity"'), menu.indexOf('"/dashboard/equity"') + 260)).toContain('"equity.desk"');
    for (const f of ["brokerage-days/route.ts", "brokerage-days/[id]/route.ts", "dmat/route.ts", "dmat/[id]/route.ts"]) {
      const gates = readFileSync(`src/app/api/equity/${f}`, "utf8").match(/requireAny\(.*/g) ?? [];
      expect(gates.length, f).toBeGreaterThan(0);
      for (const g of gates) expect(g, f).toContain('"equity.desk"');
    }
  });
});
