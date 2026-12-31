/**
 * "Add new schemes" (scheme.add, 2026-12-31): one permission for adding to the Scheme Master,
 * by hand or by "Sync from AMFI". Changing a scheme stays with compliance.edit.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { can } from "@/lib/auth/rbac";
import { CAPABILITY_CATALOG } from "@/lib/auth/capability-catalog";

const read = (f: string) => readFileSync(join(process.cwd(), f), "utf8");

describe("scheme.add", () => {
  it("is offered under Settings in Customize Access Permissions", () => {
    expect(CAPABILITY_CATALOG["scheme.add"].group).toBe("Settings");
    expect(CAPABILITY_CATALOG["scheme.add"].label).toBe("Add new schemes");
  });

  it("is held by default by those who could add before", () => {
    expect(can(["owner"], "scheme.add")).toBe(true);
    expect(can(["compliance"], "scheme.add")).toBe(true);
    for (const role of ["rm", "back_office", "ops", "branch_head", "viewer"]) {
      expect(can([role], "scheme.add"), role).toBe(false);
    }
  });

  it("can be ticked for one person and unticked for another", () => {
    expect(can(["back_office"], "scheme.add", ["scheme.add"])).toBe(true);
    expect(can(["compliance"], "scheme.add", ["compliance.view", "compliance.edit"])).toBe(false);
    expect(can(["owner"], "scheme.add", ["compliance.view"])).toBe(true);
  });

  it("guards both ways of adding", () => {
    for (const f of ["src/app/api/schemes/route.ts", "src/app/api/schemes/sync/route.ts"]) {
      const src = read(f);
      expect(src, f).toContain('requireCap(session.roles, "scheme.add", session.permissions)');
      expect(src, f).not.toContain('"compliance.edit"');
    }
  });

  it("hides both buttons from those without it", () => {
    expect(read("src/app/dashboard/schemes/page.tsx")).toContain("{canAdd && <SyncSchemesButton />}");
    expect(read("src/components/schemes/SchemesCatalog.tsx")).toContain('{canAdd && <button onClick={() => setEdit({ mode: "new"');
  });

  it("shows the Scheme Master to a person it is ticked for", () => {
    for (const f of ["src/app/dashboard/layout.tsx", "src/app/dashboard/settings/page.tsx"]) {
      expect(read(f), f).toContain('roles: DATA_ADMIN_ROLES, orTicked: "scheme.add"');
    }
  });

  it("is added to the custom lists that could already add", () => {
    const sql = read("drizzle/migrations/0438_scheme_add_permission.sql");
    expect(sql).toContain("permissions ? 'compliance.edit'");
    expect(sql).toContain('["scheme.add"]');
  });
});
