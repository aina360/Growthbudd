import { describe, expect, it } from "vitest";
import { bookableLines, STORED_TXN_STATUS_KEYS, TRANSACT_THROUGH_OPTIONS, txnStatusChoices, txnStatusOf, txnStatusShown } from "@/lib/tasks/request-table-rules";
import { RequestLineInput, RowStatus } from "@/lib/tasks/request-line-input";

const labels = (more: boolean, held: Parameters<typeof txnStatusChoices>[1]) => txnStatusChoices(more, held).map(([, label]) => label);

describe("a Financial row's extra statuses", () => {
  it("are offered only with the switch on", () => {
    expect(labels(false, "pending")).toEqual(["Pending", "Completed", "Rejected"]);
    expect(labels(true, "pending")).toEqual(["Started", "In Process", "Link Sent", "Link Approved", "Link Not Approved", "Not Solved", "Completed", "Rejected"]);
  });

  it("read Started where nothing is stored, with no Pending to pick", () => {
    expect(txnStatusShown(true, txnStatusOf({}))).toBe("started");
    expect(txnStatusShown(false, txnStatusOf({}))).toBe("pending");
    expect(txnStatusShown(true, "completed")).toBe("completed");
  });

  it("keep showing on a row that holds one after the switch goes off", () => {
    expect(labels(false, "link_sent")).toEqual(["Pending", "Completed", "Rejected", "Link Sent"]);
  });

  it("save and read back", () => {
    for (const s of STORED_TXN_STATUS_KEYS) {
      expect(txnStatusOf({ txnStatus: s })).toBe(s);
      expect(RequestLineInput.shape.txnStatus.parse(s)).toBe(s);
      expect(RowStatus.parse({ row: 0, status: s, mark: "m" }).status).toBe(s);
    }
    expect(txnStatusOf({ txnStatus: "something" })).toBe("pending");
  });

  it("only Rejected keeps a row out of the Business entry", () => {
    const rows = STORED_TXN_STATUS_KEYS.map((txnStatus) => ({ txnStatus }));
    expect(bookableLines(rows)).toHaveLength(rows.length - 1);
  });

  it("Transact Through is the firm's list in its order", () => {
    expect(TRANSACT_THROUGH_OPTIONS).toEqual(["MFU", "NSE", "AMC", "CAMS", "KFintech", "Physical"]);
  });
});
