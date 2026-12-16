/**
 * A Financial task's work status (We Care, flag taskFinancialWorkStatus) and the
 * PAN / CAN shown in the business entry's client search (flag clientPickerIds).
 */
import { describe, expect, it } from "vitest";
import {
  WORK_STATUSES, isFinancialTask, statusForWorkStatus, workStatusLabel, workStatusNeedsReason, workStatusOf, workStatusPicked,
} from "@/lib/tasks/work-status";
import { TASK_STATUS } from "@/lib/imports/zoho/modules";
import { mapTask, type MapCtx, type TaskRow } from "@/lib/integrations/zoho/writeback/maps";
import { clientPickerIds } from "@/lib/investors/picker-ids";

describe("work steps", () => {
  it("are the firm's seven, in its order", () => {
    expect(WORK_STATUSES.map((w) => w.label)).toEqual([
      "Started", "In Process", "Link Sent", "Link Approved", "Link Not Approved", "Not Solved", "Rejected",
    ]);
  });
  it("ask for a reason only on Link Not Approved, Not Solved and Rejected", () => {
    expect(WORK_STATUSES.filter((w) => workStatusNeedsReason(w.key)).map((w) => w.key)).toEqual(["link_not_approved", "not_solved", "rejected"]);
  });
  it("set the task's status the way the Zoho import reads the same word", () => {
    for (const w of WORK_STATUSES) {
      const imported = TASK_STATUS[w.label.toLowerCase()];
      // The importer files Started under in progress; both are "still being worked".
      if (w.key === "started") expect(statusForWorkStatus(w.key)).toBe("open");
      else expect(statusForWorkStatus(w.key)).toBe(imported);
    }
    expect(statusForWorkStatus("link_approved")).toBe("completed");
  });
});

describe("which tasks are Financial", () => {
  it("a financial request, several, the old bare word, or a Zoho Financial task", () => {
    expect(isFinancialTask({ type: "sip_registration" })).toBe(true);
    expect(isFinancialTask({ type: "multi_financial" })).toBe(true);
    expect(isFinancialTask({ type: "financial" })).toBe(true);
    expect(isFinancialTask({ type: "custom", meta: { zohoType: "Financial" } })).toBe(true);
  });
  it("not a service request, a general task or another Zoho type", () => {
    expect(isFinancialTask({ type: "nominee_update" })).toBe(false);
    expect(isFinancialTask({ type: "multi_service" })).toBe(false);
    expect(isFinancialTask({ type: "custom", meta: { zohoType: "Non Financial" } })).toBe(false);
    expect(isFinancialTask({ type: null })).toBe(false);
  });
});

describe("the step a task reads as", () => {
  it("is the one picked in Aina while it agrees with the status", () => {
    expect(workStatusOf({ status: "in_progress", meta: { workStatus: "link_sent" } })).toBe("link_sent");
    expect(workStatusOf({ status: "cancelled", meta: { workStatus: "rejected" } })).toBe("rejected");
    expect(workStatusPicked({ status: "cancelled", meta: { workStatus: "rejected" } })).toBe(true);
  });
  it("is Zoho's word for an imported task", () => {
    expect(workStatusOf({ status: "in_progress", meta: { zohoStatus: "Link Sent" } })).toBe("link_sent");
    expect(workStatusOf({ status: "in_progress", meta: { zohoStatus: "Started" } })).toBe("started");
    expect(workStatusPicked({ status: "in_progress", meta: { zohoStatus: "Link Sent" } })).toBe(false);
  });
  it("follows the status once the task is completed or closed some other way", () => {
    expect(workStatusOf({ status: "completed", meta: { workStatus: "link_sent" } })).toBe("completed");
    expect(workStatusLabel("completed")).toBe("Completed");
    expect(workStatusOf({ status: "cancelled", meta: { zohoStatus: "Link Sent" } })).toBe("not_solved");
    expect(workStatusOf({ status: "open", meta: {} })).toBe("started");
    expect(workStatusOf({ status: "blocked", meta: null })).toBe("in_process");
  });
});

describe("Zoho write-back Status", () => {
  const ctx: MapCtx = { user: () => undefined, contact: () => undefined, lead: () => undefined, scheme: () => undefined };
  const same = (m: ReturnType<typeof mapTask>) => ("same" in m && m.same ? m.same : {}) as Record<string, (t: Record<string, unknown>) => boolean>;
  const task = (status: string, meta: Record<string, unknown> = {}): TaskRow => ({
    id: "t", title: "SIP — Asha", type: "custom", description: null, remarks: null, priority: "normal", status, department: null,
    assignee_id: null, created_by_id: null, started_at: null, due_at: null, created_at: "2026-12-10T05:00:00Z", investor_id: null, lead_id: null,
    meta: { zohoType: "Financial", ...meta },
  });
  it("is the same as before for a task with no step", () => {
    expect(mapTask(task("open"), ctx).data?.Status).toBe("Started");
    expect(mapTask(task("in_progress"), ctx).data?.Status).toBe("In Process");
    expect(mapTask(task("completed"), ctx).data?.Status).toBe("Completed");
    expect(mapTask(task("cancelled"), ctx).data?.Status).toBe("Not Solved");
  });
  it("is the step picked in Aina, and a different closing word is a change", () => {
    const m = mapTask(task("cancelled", { workStatus: "rejected", zohoStatus: "Not Solved" }), ctx);
    expect(m.data?.Status).toBe("Rejected");
    expect(same(m).Status({ Status: "Not Solved" })).toBe(false);
    expect(same(m).Status({ Status: "Rejected" })).toBe(true);
  });
  it("keeps Zoho's own word on an imported task nobody changed", () => {
    const m = mapTask(task("in_progress", { zohoStatus: "Link Sent" }), ctx);
    expect(m.data?.Status).toBe("Link Sent");
    expect(same(m).Status({ Status: "Link Sent" })).toBe(true);
  });
});

describe("PAN and CAN in the client search", () => {
  it("shows the client's own PAN and the CAN codes", () => {
    expect(clientPickerIds({ pan: "ABCDE1234F", nseCanCode: "CAN1", uccCodes: ["can1", "IIN9", "X3"] }, true)).toEqual({ pan: "ABCDE1234F", can: "CAN1, IIN9" });
  });
  it("never an import key, a guardian's PAN, or a PAN the licence hides", () => {
    expect(clientPickerIds({ pan: "NOPAN:ASHA" }, true).pan).toBeNull();
    expect(clientPickerIds({ pan: "MINOR:ABCDE1234F:RIYA" }, true).pan).toBeNull();
    expect(clientPickerIds({ pan: "ABCDE1234F" }, false).pan).toBeNull();
    expect(clientPickerIds({ pan: null, uccCodes: null }, true)).toEqual({ pan: null, can: null });
  });
});
