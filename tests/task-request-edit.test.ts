import { describe, expect, it } from "vitest";
import { applyRequestLines, requestAllowed, requestClientId, requestMark, rowMark, setRowStatus, storedLines } from "@/lib/tasks/request-edit";
import { bookableLines, hasTxnStatus, txnStatusOf } from "@/lib/tasks/request-table-rules";
import { emptyLine, lineValuesOf, tableLinesOf } from "@/lib/tasks/line-values";
import { RequestEdit } from "@/lib/tasks/request-line-input";
import type { TableLine } from "@/lib/tasks/request-table-rules";

const A = "11111111-1111-4111-8111-111111111111";
const client = { id: A, name: "Asha Patel" };
const who = { clientId: A, clientName: "Asha Patel", members: [client] };
const sip = (schemeName: string, amount: number): TableLine => ({ investorId: A, investorName: "Asha Patel", requestKey: "sip_registration", schemeName, amount, sipDay: "5", frequency: "monthly" });

describe("a saved task's requests as table rows", () => {
  it("reads the request table as it is", () => {
    const lines = [sip("X", 1000), sip("Y", 2000)];
    expect(storedLines("sip_registration", { request: { lines } }, client)).toEqual(lines);
  });

  it("reads the older one-request rows, each for the task's client", () => {
    const got = storedLines("redemption", { boChannel: "offline", request: { rows: [{ schemeName: "X", allUnits: true, folio: "F1" }, { schemeName: "Y", amount: 500 }] } }, client);
    expect(got).toEqual([
      { investorId: A, investorName: "Asha Patel", requestKey: "redemption", mode: "offline", schemeName: "X", allUnits: true, folio: "F1" },
      { investorId: A, investorName: "Asha Patel", requestKey: "redemption", mode: "offline", schemeName: "Y", amount: 500 },
    ]);
  });

  it("reads the first flat shape: scheme is the FROM scheme when there is a to-scheme", () => {
    const got = storedLines("switch", { boValue: 9000, request: { scheme: "Old", toScheme: "New", folio: "F2" } }, client);
    expect(got).toEqual([{ investorId: A, investorName: "Asha Patel", requestKey: "switch", schemeName: "New", fromSchemeName: "Old", amount: 9000, folio: "F2" }]);
  });

  it("gives a request task with nothing typed one row to fill", () => {
    expect(storedLines("purchase", null, client)).toEqual([{ investorId: A, investorName: "Asha Patel", requestKey: "purchase" }]);
    expect(storedLines("financial", null, client)).toEqual([{ investorId: A, investorName: "Asha Patel" }]);
  });

  it("finds the client through either link", () => {
    expect(requestClientId({ relatedInvestorId: "a", subjectType: "investor", subjectId: "b" })).toBe("a");
    expect(requestClientId({ subjectType: "investor", subjectId: "b" })).toBe("b");
    expect(requestClientId({ subjectType: "lead", subjectId: "b" })).toBeNull();
  });
});

describe("editing them", () => {
  const before = [sip("X", 1000)];
  const task = { type: "sip_registration", meta: { checklist: [{ id: "1" }], boValue: 1000, boChannel: "online", request: { lines: before } } };

  it("opening and saving without a change stores the same rows", () => {
    const full: TableLine = { ...sip("X", 1000), mode: "online", note: "n", folio: "F", startDate: "2027-01-05", preferredBank: "HDFC" };
    const r = tableLinesOf([lineValuesOf(full)], who, { sipStartDate: true, bankChoice: true });
    expect(r).toEqual({ lines: [full] });
    expect(RequestEdit.safeParse({ ...r, mark: "x" }).success).toBe(true);
  });

  it("adds a scheme: the total follows and the rest of the task's meta stays", () => {
    const { type, meta } = applyRequestLines(task, before, [...before, sip("Y", 2500)]);
    expect(type).toBe("sip_registration");
    expect(meta.boValue).toBe(3500);
    expect(meta.checklist).toEqual([{ id: "1" }]);
    expect((meta.request as { lines: TableLine[] }).lines).toHaveLength(2);
  });

  it("a different request makes it a mixed task, and removing it makes it one again", () => {
    const redeem: TableLine = { investorId: A, investorName: "Asha Patel", requestKey: "redemption", schemeName: "Z", allUnits: true };
    const mixed = applyRequestLines(task, before, [...before, redeem]);
    expect(mixed.type).toBe("multi_financial");
    const back = applyRequestLines(mixed, [...before, redeem], [redeem]);
    expect(back.type).toBe("redemption");
    expect(back.meta.boValue).toBeUndefined(); // the only amount went with its row
  });

  it("an older task's rows become table rows, once", () => {
    const old = { type: "purchase", meta: { boValue: 5, request: { rows: [{ schemeName: "X", amount: 5 }], folio: "F" } } };
    const { meta } = applyRequestLines(old, storedLines(old.type, old.meta, client), [{ ...sip("X", 5), requestKey: "purchase" }]);
    expect(Object.keys(meta.request as object)).toEqual(["lines"]);
  });

  it("says what a row lacks, and never saves an empty table", () => {
    expect(tableLinesOf([emptyLine(A, "purchase")], who)).toEqual({ error: "Row 1: pick the scheme." });
    expect(tableLinesOf([emptyLine(A)], who)).toEqual({ error: "Add at least one request." });
    expect(RequestEdit.safeParse({ lines: [], mark: "x" }).success).toBe(false);
  });

  it("keeps a task to its own kind of request, except one it already holds", () => {
    expect(requestAllowed("sip_registration", before, "redemption")).toBe(true);
    expect(requestAllowed("sip_registration", before, "nominee_update")).toBe(false);
    expect(requestAllowed("multi_financial", [{ requestKey: "nominee_update" }], "nominee_update")).toBe(true);
    expect(requestAllowed("sip_registration", before, "nonsense")).toBe(false);
  });

  it("the mark ignores key order and sees any change to the rows", () => {
    const m = requestMark("purchase", { request: { lines: [{ a: 1, b: 2 }] }, boValue: 5 });
    expect(requestMark("purchase", { boValue: 5, request: { lines: [{ b: 2, a: 1 }] } })).toBe(m);
    expect(requestMark("purchase", { boValue: 5, checklist: [1], request: { lines: [{ b: 2, a: 1 }] } })).toBe(m);
    expect(requestMark("purchase", { boValue: 5, request: { lines: [{ b: 3, a: 1 }] } })).not.toBe(m);
  });
});

describe("a row's transaction status", () => {
  const lines = [sip("X", 1000), sip("Y", 2000)];

  it("is Pending until marked, and Pending again stores nothing", () => {
    const meta = setRowStatus({ boValue: 3000, request: { lines } }, 1, "rejected");
    const got = storedLines("sip_registration", meta, client);
    expect(got.map(txnStatusOf)).toEqual(["pending", "rejected"]);
    expect(bookableLines(got).map((l) => l.schemeName)).toEqual(["X"]);
    expect(setRowStatus(meta, 1, "pending")).toEqual({ boValue: 3000, request: { lines } });
  });

  it("is kept on the older shapes too", () => {
    const rows = setRowStatus({ request: { rows: [{ schemeName: "X" }, { schemeName: "Y" }] } }, 0, "completed");
    expect(storedLines("redemption", rows, client).map(txnStatusOf)).toEqual(["completed", "pending"]);
    const flat = setRowStatus({ request: { scheme: "X" } }, 0, "completed");
    const held = storedLines("redemption", flat, client);
    expect(held.map(txnStatusOf)).toEqual(["completed"]);
    // Saving through Edit requests moves it onto the row.
    expect(applyRequestLines({ type: "redemption", meta: flat }, held, held).meta.request).not.toHaveProperty("txnStatus");
  });

  it("survives Edit requests, and only a Financial row has one", () => {
    const marked: TableLine = { ...sip("X", 1000), txnStatus: "completed" };
    expect(tableLinesOf([lineValuesOf(marked)], who)).toEqual({ lines: [marked] });
    expect(RequestEdit.parse({ lines: [marked], mark: "x" }).lines[0].txnStatus).toBe("completed");
    expect(hasTxnStatus("redemption", "financial")).toBe(true);
    expect(hasTxnStatus("nominee_update", "non_financial")).toBe(false);
  });

  it("marking one row leaves the rows' marks, and a changed row gets a new one", () => {
    const after = storedLines("sip_registration", setRowStatus({ request: { lines } }, 0, "completed"), client);
    expect(rowMark(after[0])).toBe(rowMark(lines[0]));
    expect(rowMark(after[1])).toBe(rowMark(lines[1]));
    expect(rowMark(sip("X", 1001))).not.toBe(rowMark(lines[0]));
  });
});
