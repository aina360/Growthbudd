import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FEATURE_FLAG_KEYS } from "@/config/feature-flags";
import { TASK_ASSIGN_TO_FLAG } from "@/lib/tasks/form-layout";

describe("We Care's New task layout switch", () => {
  const sql = readFileSync("drizzle/migrations/0454_wecare_task_form_assign_to.sql", "utf8");

  it("is registered and switched on for ARN-249212 alone", () => {
    expect(FEATURE_FLAG_KEYS.has(TASK_ASSIGN_TO_FLAG)).toBe(true);
    expect(sql).toContain(`"${TASK_ASSIGN_TO_FLAG}": true`);
    expect(sql).toContain("= '249212'");
  });

  it("is handed to the web forms by the dashboard layout", () => {
    expect(readFileSync("src/app/dashboard/layout.tsx", "utf8")).toContain("[TASK_ASSIGN_TO_FLAG]:");
  });
});
