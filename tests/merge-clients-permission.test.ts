/**
 * "Merge and unmerge clients" (investor.merge, 2026-12-21): one permission for every merge route and
 * screen. Owner always; Branch Head by default (as before); anyone else only when it is ticked.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { can } from "@/lib/auth/rbac";
import { CAPABILITY_CATALOG } from "@/lib/auth/capability-catalog";
import { canMergeClients } from "@/lib/investors/merge-access";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("investor.merge", () => {
  it("is in the permission picker under Clients & Households", () => {
    expect(CAPABILITY_CATALOG["investor.merge"].group).toBe("Clients & Households");
    expect(CAPABILITY_CATALOG["investor.merge"].label).toBe("Merge and unmerge clients");
  });

  it("keeps today's behaviour by default: owner and branch head merge, nobody else does", () => {
    expect(canMergeClients({ roles: ["owner"] })).toBe(true);
    expect(canMergeClients({ roles: ["branch_head"] })).toBe(true);
    for (const role of ["rm", "back_office", "ops", "compliance", "marketing", "team_member", "viewer"]) {
      expect(canMergeClients({ roles: [role] }), role).toBe(false);
    }
  });

  it("can be ticked for someone else, and unticked for a branch head", () => {
    expect(canMergeClients({ roles: ["back_office"], permissions: ["investor.view.all", "investor.merge"] })).toBe(true);
    expect(canMergeClients({ roles: ["branch_head"], permissions: ["investor.view.assigned"] })).toBe(false);
    expect(can(["owner"], "investor.merge", ["investor.view.assigned"])).toBe(true);
  });

  it("every merge route and screen asks the one function", () => {
    for (const f of [
      "src/app/api/investors/merge/route.ts",
      "src/app/api/investors/merge/auto/route.ts",
      "src/app/api/investors/merge/preview/route.ts",
      "src/app/api/investors/unmerge/route.ts",
      "src/app/api/investors/folio-transfer/route.ts",
      "src/app/api/duplicates/route.ts",
      "src/app/dashboard/duplicates/page.tsx",
      "src/app/dashboard/merge-clients/page.tsx",
      "src/app/dashboard/investors/[id]/page.tsx",
    ]) {
      const src = read(f);
      expect(src, f).toMatch(/canMergeClients\(|"investor.merge"/);
      expect(src, f).not.toMatch(/\["owner", "branch_head"\]\.includes/);
    }
    expect(read("src/app/dashboard/layout.tsx")).toContain('label: "Merge Clients", icon: Copy, caps: ["investor.merge"]');
  });

  it("the migration keeps it for branch heads who already have a custom list", () => {
    const m = read("drizzle/migrations/0394_investor_merge_permission.sql");
    expect(m).toContain("'branch_head' = ANY(roles)");
    expect(m).toContain('["investor.merge"]');
  });
});
