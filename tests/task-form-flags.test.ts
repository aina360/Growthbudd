/** The task forms' switches come with the page (lib/tasks/request-flags), so a list opened at once is the whole one. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TASK_FORM_FLAGS } from "@/lib/tasks/request-flags";
import { LEAD_REQUESTS_FLAG, SERVICE_ROW_STATUS_FLAG } from "@/lib/tasks/lead-requests";
import { ROW_STATUSES_FLAG, txnStatusChoices } from "@/lib/tasks/request-table-rules";
import { sanitizeFeatureFlagOverride } from "@/config/feature-flags";

const read = (f: string) => readFileSync(f, "utf8");

describe("the task forms' switches", () => {
  it("are all real switches, each handed over once", () => {
    expect(new Set(TASK_FORM_FLAGS).size).toBe(TASK_FORM_FLAGS.length);
    const all = Object.fromEntries(TASK_FORM_FLAGS.map((k) => [k, true]));
    expect(sanitizeFeatureFlagOverride(all)).toEqual(all);
    for (const k of ["taskFinancialWorkStatus", "taskAllWorkStatus", ROW_STATUSES_FLAG, SERVICE_ROW_STATUS_FLAG, LEAD_REQUESTS_FLAG]) expect(TASK_FORM_FLAGS).toContain(k);
  });
  it("come from the layout, not from a later call", () => {
    expect(read("src/app/dashboard/layout.tsx")).toContain("TASK_FORM_FLAGS.map");
    expect(read("src/components/tasks/TaskRequestEditor.tsx")).not.toContain("/api/me");
    expect(read("src/app/dashboard/tasks/new/page.tsx")).not.toContain("license?.featureFlags");
  });
  it("a row's status offers every step", () => {
    expect(txnStatusChoices(true, "started").map(([, l]) => l)).toEqual(["Started", "In Process", "Link Sent", "Link Approved", "Link Not Approved", "Not Solved", "Completed", "Rejected"]);
  });
  it("Business Entry is offered only with its switch, or on a row that holds it", () => {
    const has = (...a: Parameters<typeof txnStatusChoices>) => txnStatusChoices(...a).some(([k]) => k === "business_entry");
    expect([has(true, "started"), has(false, "pending")]).toEqual([false, false]);
    expect([has(true, "started", true), has(false, "pending", true), has(true, "business_entry"), has(false, "business_entry")]).toEqual([true, true, true, true]);
  });
});
