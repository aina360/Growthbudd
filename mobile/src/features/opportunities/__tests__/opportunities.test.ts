/**
 * The Opportunities board by journey step and the journey's step actions —
 * the app's copies of the CRM's lib/opportunities/board.ts boardColumns and
 * components/opportunities/StepActions specsFor, insurance journeys included.
 */
jest.mock("../../../api/client", () => ({ api: {} }));
import { oppBoardColumns, followUpChip, daysInStep, shortDay } from "../board";
import { specsFor, recordedQuotes, chosenQuote, cleanQuotes, yearOn, stepToast, numOrNull } from "../steps";

const keys = (cols: Array<{ key: string }>) => cols.map((c) => c.key);
const row = (column: string, stageName = "") => ({ column, stageName });

describe("oppBoardColumns — the web's board by journey step", () => {
  it("open: the five people steps, Processing, then Later — no Won / Lost", () => {
    expect(keys(oppBoardColumns(undefined, []))).toEqual(["identified", "discussion", "suitability", "proposal", "accepted", "processing", "later"]);
  });
  it("Won alone under the Won filter, Lost alone under Lost", () => {
    expect(keys(oppBoardColumns("won", [row("won")]))).toEqual(["won"]);
    expect(keys(oppBoardColumns("lost", []))).toEqual(["lost"]);
  });
  it("an insurance journey's column shows only when a card stands in it, in the web's place", () => {
    expect(keys(oppBoardColumns(undefined, [row("ins_quote"), row("ins_closing")]))).toEqual([
      "identified", "discussion", "suitability", "ins_quote", "proposal", "accepted", "processing", "ins_closing", "later",
    ]);
  });
  it("a column this build does not know is still drawn, before Later, named by its step", () => {
    const cols = oppBoardColumns(undefined, [row("new_col", "New step"), row("new_col", "New step")]);
    expect(keys(cols).slice(-2)).toEqual(["new_col", "later"]);
    expect(cols.find((c) => c.key === "new_col")?.label).toBe("New step");
  });
});

describe("the board card", () => {
  const open = { status: "open" as const, later: null };
  it("follow-up: red overdue, amber today or none, plain otherwise", () => {
    expect(followUpChip(open, "2026-12-01", "2026-12-03")).toEqual({ label: "Overdue · 1 Dec", tone: "danger" });
    expect(followUpChip(open, "2026-12-03", "2026-12-03")).toEqual({ label: "Follow up today", tone: "warning" });
    expect(followUpChip(open, null, "2026-12-03")).toEqual({ label: "No follow-up", tone: "warning" });
    expect(followUpChip(open, "2027-01-04", "2026-12-03")).toEqual({ label: "4 Jan 2027", tone: "neutral" });
  });
  it("no follow-up chip on a parked or closed one", () => {
    expect(followUpChip({ status: "open", later: { revisitOn: "2027-01-01", reason: null } }, null, "2026-12-03")).toBeNull();
    expect(followUpChip({ status: "won", later: null }, null, "2026-12-03")).toBeNull();
  });
  it("days in the step", () => {
    const now = Date.parse("2026-12-03T10:00:00Z");
    expect(daysInStep("2026-12-03T02:00:00Z", now)).toBe("today");
    expect(daysInStep("2026-11-30T09:00:00Z", now)).toBe("3d");
    expect(daysInStep(null, now)).toBeNull();
  });
  it("shortDay", () => {
    expect(shortDay("2026-12-09", "2026-12-03")).toBe("9 Dec");
    expect(shortDay("bad", "2026-12-03")).toBe("bad");
  });
});

const view = (current: string, extra: Record<string, unknown> = {}) => ({
  current: { key: current, name: current, enteredAt: "", slaDays: null, delayed: false },
  next: { key: "x", name: "Next step" },
  gate: [],
  meeting: null,
  previous: null,
  ...extra,
}) as any;
const actions = (o: any) => specsFor(o).map((s) => s.action);

describe("specsFor — what each step asks for", () => {
  it("MF steps are unchanged", () => {
    expect(actions(view("identified"))).toEqual(["schedule_meeting", "log_call"]);
    expect(actions(view("mf_transaction"))).toEqual(["order_placed", "assign_ops"]);
    expect(actions(view("txn_review"))).toEqual([]);
  });
  it("an insurance step asks for its own details, never a bare 'Move to'", () => {
    const insurance = ["gi_documents", "gi_quotation", "gi_review", "gi_boe", "gi_payment", "gi_insurer", "gi_verify", "gi_sent",
      "li_documents", "li_quotation", "li_submitted", "li_medicals", "li_decision", "li_post_issue"];
    for (const k of insurance) expect(actions(view(k))).not.toContain("move");
    expect(actions(view("gi_insurer"))).toEqual(["policy_issued", "declined", "assign_ops"]);
    expect(actions(view("li_decision"))).toEqual(["policy_issued", "postponed", "declined", "withdrawn", "assign_ops"]);
    expect(specsFor(view("gi_payment"))[0].fields).toEqual(["payment", "on"]);
    expect(specsFor(view("gi_sent"))[0]).toMatchObject({ action: "policy_sent", fields: ["policyFile", "on"], followUp: false });
  });
  it("adds Move back on an insurance journey (it never moves the journey on, so the gate does not stop it)", () => {
    const s = specsFor(view("gi_review", { previous: { key: "gi_quotation", name: "Quotation prepared" } }));
    expect(s[s.length - 1]).toMatchObject({ action: "move_back", moves: false, title: 'Move back to "Quotation prepared"' });
  });
  it("a step this build does not know still moves on with a date", () => {
    expect(specsFor(view("brand_new_step"))).toEqual([expect.objectContaining({ action: "move", label: "Move to: Next step", fields: ["on"] })]);
    expect(specsFor(view("brand_new_step", { next: { key: "won", name: "Won" } }))[0]).toMatchObject({ label: "Mark won", followUp: false });
    expect(specsFor(view("brand_new_step", { next: null }))).toEqual([]);
  });
  it("closing actions carry the web's reasons", () => {
    expect(specsFor(view("gi_insurer"))[1].reasons).toEqual(["Not qualified", "Insurer refused", "Client changed mind", "Other"]);
  });
});

describe("what earlier steps recorded", () => {
  const o = { stepDetails: {
    gi_quotation: { quotes: [{ insurer: "HDFC Ergo", plan: "Optima", premium: 18000, sumAssured: 1000000 }, { insurer: "Niva", premium: 16500 }] },
    gi_review: { chosen: { insurer: "Niva", plan: null, premium: 16500 } },
  } } as any;
  it("reads the quotes as form strings", () => {
    expect(recordedQuotes(o)).toEqual([
      { insurer: "HDFC Ergo", plan: "Optima", premium: "18000", sumAssured: "1000000" },
      { insurer: "Niva", plan: "", premium: "16500", sumAssured: "" },
    ]);
    expect(recordedQuotes({ stepDetails: undefined } as any)).toEqual([]);
  });
  it("the chosen quote: general's pick, else life's quotation", () => {
    expect(chosenQuote(o)?.insurer).toBe("Niva");
    expect(chosenQuote({ stepDetails: { li_quotation: { chosen: { insurer: "LIC" } } } } as any)?.insurer).toBe("LIC");
    expect(chosenQuote({} as any)).toBeUndefined();
  });
  it("sends quotes as the server takes them", () => {
    expect(cleanQuotes([
      { insurer: " Star ", plan: " ", premium: "12000", sumAssured: "" },
      { insurer: "", plan: "x", premium: "1", sumAssured: "1" },
    ])).toEqual([{ insurer: "Star", plan: null, premium: 12000, sumAssured: null }]);
    expect(numOrNull("")).toBeNull();
    expect(numOrNull("1.5")).toBe(1.5);
  });
  it("a general policy renews a year on, less a day", () => {
    expect(yearOn("2026-12-03")).toBe("2027-12-02");
    expect(yearOn("2028-02-29")).toBe("2029-02-28");
  });
  it("the toast after a step", () => {
    expect(stepToast({ moved: true, stage: "lost" }, "declined")).toBe("Closed as lost");
    expect(stepToast({ moved: false, stage: "li_decision" }, "postponed")).toBe("Parked — you'll be reminded before the date");
    expect(stepToast({ moved: false }, "docs_requested")).toBe("Saved");
    expect(stepToast({ moved: true, stage: "won" }, "policy_sent")).toBe("Marked won");
    expect(stepToast({ moved: true, stage: "gi_review", skipped: ["a"] }, "quotes_ready")).toBe("Moved on — 1 step already on file");
  });
});
