/** Opportunities as an older or messier server sends them. */
jest.mock("../../../api/client", () => ({ api: {} }));
import { normalizeOpportunity, normalizeBoard, normalizeBoardRow, dayOrNull } from "../normalize";
import { istDayOf } from "../api";
import { specsFor } from "../steps";
import { oppBoardColumns } from "../board";

describe("normalizeOpportunity", () => {
  it("an older server's view (no stepTasks, gate, stages, current) is drawable", () => {
    const o = normalizeOpportunity({ id: "o1", product: "life_insurance", status: "open" })!;
    expect(o.stepTasks).toEqual([]);
    expect(o.gate).toEqual([]);
    expect(o.stages).toEqual([]);
    expect(o.current).toMatchObject({ key: "", delayed: false });
    expect(o.productLabel).toBe("Life Insurance");
    expect(o.pipeline).toBe("insurance");
    expect(() => specsFor(o)).not.toThrow();
  });
  it("money as text is a number; no value stays null", () => {
    expect(normalizeOpportunity({ id: "o", expectedValue: "125000.00" })!.expectedValue).toBe(125000);
    expect(normalizeOpportunity({ id: "o", expectedValue: null })!.expectedValue).toBeNull();
  });
  it("an unknown journey reads as none; a stage with an unknown status is upcoming", () => {
    const o = normalizeOpportunity({ id: "o", journey: "ins_motor", stages: [{ key: "x", status: "weird" }, null, { name: "no key" }] })!;
    expect(o.journey).toBeNull();
    expect(o.stages).toEqual([{ key: "x", name: "X", status: "upcoming", note: null }]);
  });
  it("a parked one keeps its day; a bad date does not throw", () => {
    const o = normalizeOpportunity({ id: "o", status: "open", later: { revisitOn: "2027-01-10T00:00:00.000Z", count: "2", money: { amount: "5000" } }, followUpAt: "not a date" })!;
    expect(o.later).toMatchObject({ revisitOn: "2027-01-10", count: 2, money: { amount: 5000, expectedOn: "" } });
    expect(o.followUpAt).toBeNull();
  });
  it("no id → null", () => expect(normalizeOpportunity({ product: "nps" })).toBeNull());
});

describe("the board", () => {
  it("rows without a column land by status; kpis missing stay null (shown as —)", () => {
    const b = normalizeBoard({ rows: [{ id: "a", status: "won" }, { id: "b" }, null], kpis: { open: "4" } });
    expect(b.rows.map((r) => r.column)).toEqual(["won", "identified"]);
    expect(b.kpis).toMatchObject({ open: 4, overdue: null });
    expect(() => oppBoardColumns(undefined, b.rows)).not.toThrow();
  });
  it("no body at all is an empty board", () => {
    expect(normalizeBoard(null)).toEqual({ rows: [], kpis: null, canWork: false });
  });
  it("a row's name falls back, money as text is a number", () => {
    expect(normalizeBoardRow({ id: "a", expectedValue: "10.5" })).toMatchObject({ investorName: "Client", expectedValue: 10.5 });
  });
});

describe("dates never throw", () => {
  it("istDayOf: null / junk → null; an instant → its India day", () => {
    expect(istDayOf(null)).toBeNull();
    expect(istDayOf("garbage")).toBeNull();
    expect(istDayOf("2026-12-03T20:00:00Z")).toBe("2026-12-04");
  });
  it("dayOrNull keeps a calendar day as it is", () => {
    expect(dayOrNull("2026-12-03")).toBe("2026-12-03");
    expect(dayOrNull(undefined)).toBeNull();
  });
});
