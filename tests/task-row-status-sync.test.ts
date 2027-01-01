/** A task's Status and its rows' follow each other (We Care, flag taskRowStatusSync). */
import { describe, expect, it } from "vitest";
import { rowSyncScope, rowsAfterTask, rowsRead, taskFromRows, taskMoveForRows, taskMoveTo, taskWord, metaWithStatuses } from "@/lib/tasks/row-status-sync";
import type { TableLine, TxnStatus } from "@/lib/tasks/request-table-rules";

const flags = { taskRowStatusSync: true, taskRowWorkStatuses: true, taskServiceRowStatus: true, taskFinancialWorkStatus: true, taskAllWorkStatus: true };
const line = (requestKey: string, txnStatus?: string) => ({ investorId: "c", investorName: "x", requestKey, ...(txnStatus ? { txnStatus } : {}) }) as TableLine;
const task = (status: string, type = "purchase", meta: object = {}) => ({ type, status, meta });

describe("the switch", () => {
  it("is off without it, or without the words it joins", () => {
    expect(rowSyncScope(flags)).toBe("all");
    expect(rowSyncScope({ ...flags, taskRowStatusSync: false })).toBeNull();
    expect(rowSyncScope({ ...flags, taskRowWorkStatuses: false })).toBeNull();
    expect(rowSyncScope({ ...flags, taskFinancialWorkStatus: false })).toBeNull();
    expect(taskMoveForRows(task("open"), [line("purchase")], [line("purchase", "completed")], {}, "completed")).toBeNull();
  });
});

describe("outside → inside", () => {
  it("one row is the task: every status goes in, for Financial and Non-financial", () => {
    for (const now of ["started", "in_process", "link_sent", "link_approved", "link_not_approved", "not_solved", "completed", "rejected"] as const)
      for (const was of ["started", "completed", "rejected"] as const) expect(rowsAfterTask([was], was, now)).toEqual([now]);
    expect(taskWord(task("in_progress", "nf_bank_details"), "all")).toBe("in_process");
    expect(taskWord(task("cancelled", "nf_bank_details"), "all")).toBe("not_solved");
    expect(taskWord(task("in_progress", "purchase", { workStatus: "link_sent" }), "all")).toBe("link_sent");
  });
  it("with several rows, a finished one keeps its own", () => {
    expect(rowsAfterTask(["completed", "in_process", "rejected", null], "in_process", "completed")).toEqual(["completed", "completed", "rejected", null]);
    expect(rowsAfterTask(["completed", "started"], "in_process", "rejected")).toEqual(["completed", "rejected"]);
  });
  it("reopening takes the rows finished with the task, or all when none was", () => {
    expect(rowsAfterTask(["completed", "rejected"], "completed", "started")).toEqual(["started", "rejected"]);
    expect(rowsAfterTask(["rejected", "not_solved"], "completed", "in_process")).toEqual(["in_process", "in_process"]);
  });
  it("leaves a row in Business Entries there, and finishes it as Completed", () => {
    expect(rowsAfterTask(["business_entry"], "started", "in_process")).toEqual(["business_entry"]);
    expect(rowsAfterTask(["business_entry"], "in_process", "link_approved")).toEqual(["completed"]);
    expect(rowsAfterTask(["business_entry"], "in_process", "rejected")).toEqual(["rejected"]);
  });
  it("never pulls a booked row back to an earlier step", () => {
    for (const now of ["started", "link_sent", "in_process"] as const) {
      expect(rowsAfterTask(["business_entry"], "in_process", now)).toEqual(["business_entry"]);
      expect(rowsAfterTask(["completed", "completed"], "completed", now, [true, false])).toEqual(["business_entry", now]);
    }
  });
});

describe("inside → outside", () => {
  const to = (rows: TxnStatus[], picked?: TxnStatus, was: Parameters<typeof taskFromRows>[1] = "started") => taskFromRows(rows, was, picked);
  it("all alike is that status; some left is In Process; all finished is Completed", () => {
    expect(to(["link_sent"])).toBe("link_sent");
    expect(to(["link_sent", "link_sent"])).toBe("link_sent");
    expect(to(["completed", "started"])).toBe("in_process");
    expect(to(["completed", "rejected"])).toBe("completed");
    expect(to(["link_approved", "rejected"])).toBe("link_approved");
    expect(to(["link_approved", "completed"])).toBe("completed");
    expect(to(["rejected", "not_solved"], "not_solved")).toBe("not_solved");
    expect(to(["business_entry"])).toBe("in_process");
    expect(to(["business_entry"], "business_entry", "completed")).toBe("completed");
    expect(taskFromRows([null], "started")).toBeNull();
  });
  it("a row marked moves the task; an edit of anything else does not", () => {
    const a = [line("nf_bank_details")];
    expect(taskMoveForRows(task("open", "nf_bank_details"), a, [line("nf_bank_details", "link_sent")], flags, "link_sent")).toBe("link_sent");
    expect(taskMoveForRows(task("open", "nf_bank_details"), a, [line("nf_bank_details", "completed")], flags, "completed")).toBe("completed");
    expect(taskMoveForRows(task("in_progress"), [line("purchase")], [line("purchase"), line("purchase")], flags)).toBeNull();
    // Saved before the two were joined, and apart: correcting its amount moves nothing.
    expect(taskMoveForRows(task("completed"), [line("purchase", "in_process")], [line("purchase", "in_process")], flags)).toBeNull();
  });
  it("gives the task's own status, and asks a reason only on the closing ones", () => {
    expect(taskMoveTo("link_sent")).toEqual({ status: "in_progress", workStatus: "link_sent", reason: false });
    expect(taskMoveTo("completed")).toEqual({ status: "completed", workStatus: "", reason: false });
    expect(taskMoveTo("rejected")).toEqual({ status: "cancelled", workStatus: "rejected", reason: true });
  });
  it("is read back by the box as the same word", () => {
    for (const type of ["purchase", "nf_bank_details"])
      for (const w of ["started", "in_process", "link_sent", "link_approved", "link_not_approved", "not_solved", "completed", "rejected"] as const) {
        const m = taskMoveTo(w);
        expect(taskWord(task(m.status, type, { workStatus: m.workStatus }), "all")).toBe(w);
      }
  });
});

describe("what a row reads", () => {
  it("the task's status when unmarked, or when a lone row disagrees on whether it is finished", () => {
    expect(rowsRead(task("completed"), [line("purchase"), line("purchase", "rejected"), line("ins_new_policy")], flags)).toEqual(["completed", "rejected", null]);
    expect(rowsRead(task("completed"), [line("purchase", "in_process")], flags)).toEqual(["completed"]);
    expect(rowsRead(task("open"), [line("purchase", "link_sent")], flags)).toEqual(["link_sent"]);
  });
  it("writes each row in the shape the task keeps", () => {
    expect(metaWithStatuses({ request: { lines: [{ a: 1 }, { a: 2 }] } }, ["completed", null])).toEqual({ request: { lines: [{ a: 1, txnStatus: "completed" }, { a: 2 }] } });
    expect(metaWithStatuses({ request: { scheme: "F" } }, ["rejected"])).toEqual({ request: { scheme: "F", txnStatus: "rejected" } });
  });
});
