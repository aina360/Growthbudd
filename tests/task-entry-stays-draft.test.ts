/**
 * A firm with `taskEntryStaysDraft` (Akshar Invest) keeps the Business entry a
 * task booked in draft when the task is completed; every other firm's is
 * confirmed, and cancelling the task cancels it either way.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/business/journey", () => ({ syncJourneyWithEntry: vi.fn() }));
vi.mock("@/lib/audit", () => ({ recordAudit: vi.fn() }));

import { syncTaskBusinessEntry } from "@/lib/business/create-entry";

/** Just enough of a transaction: the firm's switch, then the one entry. */
function fakeTx(switchOn: boolean, entryStatus: string) {
  const written: string[] = [];
  let executes = 0;
  let selects = 0;
  const rowsOf = (rows: unknown[]) => {
    const q = Object.assign(Promise.resolve(rows), {
      from: () => q, where: () => q, limit: () => q, orderBy: () => q, for: () => q, leftJoin: () => q, innerJoin: () => q,
    });
    return q;
  };
  const tx = {
    execute: async () => ({ rows: executes++ === 0 && switchOn ? [{}] : [] }),
    select: () => rowsOf(selects++ === 0 ? [{ id: "e1", status: entryStatus, investorId: "i1", productType: "mutual_fund" }] : []),
    update: () => ({ set: (v: { status: string }) => ({ where: async () => void written.push(v.status) }) }),
  };
  return { tx: tx as never, written };
}

const run = async (
  switchOn: boolean,
  event: "completed" | "cancelled" | "reopened",
  entryStatus: string,
  taskStatus = "completed",
) => {
  const { tx, written } = fakeTx(switchOn, entryStatus);
  await syncTaskBusinessEntry(tx, { tenantId: "t", userId: "u" }, { id: "k", status: taskStatus, meta: { businessEntryIds: ["e1"] } }, event);
  return written;
};

describe("a task's Business entry and the stays-draft switch", () => {
  it("is confirmed on completion where the switch is off", async () => {
    expect(await run(false, "completed", "draft")).toEqual(["confirmed"]);
  });
  it("stays a draft on completion where the switch is on", async () => {
    expect(await run(true, "completed", "draft")).toEqual([]);
  });
  it("comes back as a draft when a completed task is restored", async () => {
    expect(await run(true, "reopened", "cancelled")).toEqual(["draft"]);
    expect(await run(false, "reopened", "cancelled")).toEqual(["confirmed"]);
  });
  it("is cancelled with the task either way", async () => {
    expect(await run(true, "cancelled", "draft", "cancelled")).toEqual(["cancelled"]);
    expect(await run(false, "cancelled", "draft", "cancelled")).toEqual(["cancelled"]);
  });
});
