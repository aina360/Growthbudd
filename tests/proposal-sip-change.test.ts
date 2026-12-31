import { describe, expect, it } from "vitest";
import { buysNothing, itemAmountText, itemHeadline, itemSipRaised, itemSipReduced, proposalValue, sipDayText, totals } from "@/lib/proposals/items";
import { equityAfter, lineFit } from "@/lib/proposals/fit";
import { allocationAfter } from "@/lib/proposals/allocation";
import { lineHoldingNotes } from "@/lib/proposals/holdings-check";
import { draftSuitabilityNote } from "@/lib/proposals/suitability-note";
import { matchLines } from "@/lib/proposals/execution";
import { proposalTaskRows } from "@/lib/proposals/task-lines";
import { proposalRuleErrors } from "@/lib/proposals/prepare";
import { DEFAULT_PROPOSAL_SETTINGS } from "@/lib/proposals/settings-core";
import { lineProblem } from "@/lib/tasks/request-lines";

const HEAD = "11111111-1111-4111-8111-111111111111";
const mf = (o: Record<string, unknown>) => ({ kind: "mf", ...o }) as any;
const change = (o: Record<string, unknown> = {}) =>
  mf({ recommendationType: "sip_change", schemeName: "HDFC Mid Cap Fund", sipId: "s1", sipAmount: 5000, sipFrequency: "monthly", sipDayNow: 5, newSipAmount: 8000, folioNumber: "77", ...o });
const rules = (...lines: any[]) => proposalRuleErrors(DEFAULT_PROPOSAL_SETTINGS, lines);

describe("a changed SIP", () => {
  it("reads as from and to", () => {
    expect(itemAmountText(change({ sipDay: 10 }))).toBe("₹5,000 → ₹8,000/mo on the 10th");
    expect(itemAmountText(change({ newSipAmount: 5000, sipDay: 22 }))).toBe("₹5,000/mo on the 22nd");
    expect(itemAmountText(change({ sipAmount: undefined, newSipAmount: undefined }))).toBe("—");
    expect(itemHeadline(change())).toBe("Raise the SIP in HDFC Mid Cap Fund");
    expect(itemHeadline(change({ newSipAmount: 2000 }))).toBe("Reduce the SIP in HDFC Mid Cap Fund");
    expect(itemHeadline(change({ newSipAmount: 5000, sipDay: 9 }))).toBe("Change the SIP in HDFC Mid Cap Fund");
  });
  it("counts only the difference, a month", () => {
    expect(itemSipRaised(change({ sipFrequency: "quarterly" }))).toBe(1000);
    expect(itemSipReduced(change({ newSipAmount: 2000 }))).toBe(3000);
    expect(itemSipRaised(change({ newSipAmount: 5000 }))).toBeNull();
    const t = totals([change(), change({ newSipAmount: 1000 }), mf({ recommendationType: "sip", schemeName: "X", monthlyAmount: 2000 })]);
    expect(t).toMatchObject({ monthly: 2000, sipRaised: 3000, sipReduced: 4000, sipStopped: 0 });
    expect(proposalValue([change()])).toBe(36000);
    expect(proposalValue([change({ newSipAmount: 1000 })])).toBe(0);
  });
  it("is judged for risk only when more goes in", () => {
    expect(buysNothing(change())).toBe(false);
    expect(buysNothing(change({ newSipAmount: 2000 }))).toBe(true);
    expect(lineFit(change({ riskRating: "very_high" }), "conservative").status).toBe("above");
    expect(lineFit(change({ riskRating: "very_high", newSipAmount: 2000 }), "conservative").status).toBe("unknown");
    expect(lineHoldingNotes(0, [change()], [])).toEqual([]);
  });
  it("adds a year of the extra to the mix, and nothing for a cut", () => {
    expect(allocationAfter({ debt: 100000 }, [change()])!.after.equity).toBe(36000);
    expect(allocationAfter({ debt: 100000 }, [change({ newSipAmount: 1000 })])).toBeNull();
    const snap = { band: { ceiling: 100 }, holdings: { aum: 64000, equityValue: 0, equityPct: 0 } } as any;
    expect(equityAfter([change()], snap).pct).toBeCloseTo(36);
  });
  it("must say what changes", () => {
    expect(rules(change())).toEqual([]);
    expect(rules(change({ newSipAmount: 5000, sipDay: 12 }))).toEqual([]);
    expect(rules(change({ sipId: undefined }))[0]).toMatch(/pick the SIP to change/);
    expect(rules(change({ newSipAmount: undefined }))[0]).toMatch(/new SIP amount/);
    expect(rules(change({ newSipAmount: 5000 }))[0]).toMatch(/stays as it is/);
    expect(rules(change({ newSipAmount: 5000, sipDay: 5 }))[0]).toMatch(/stays as it is/);
    expect(rules(change(), mf({ recommendationType: "sip_stop", sipId: "s1", sipAmount: 5000 }))[0]).toMatch(/Line 2: this SIP is already on another line/);
  });
  it("needs a reason to put more into a scheme the firm rated Reject", () => {
    const s = { ...DEFAULT_PROPOSAL_SETTINGS, rejectNeedsReason: true };
    expect(proposalRuleErrors(s, [change({ firmVerdict: "reject" })])).toHaveLength(1);
    expect(proposalRuleErrors(s, [change({ firmVerdict: "reject", newSipAmount: 1000 })])).toEqual([]);
  });
  it("is written into the suitability note", () => {
    const note = (o = {}) => draftSuitabilityNote({ clientName: "Asha", riskProfile: "moderate", goals: [{ name: "Retirement" }], items: [change(o)] });
    expect(note()).toContain("raising the SIP in HDFC Mid Cap Fund from ₹5,000 to ₹8,000 a month");
    expect(note({ newSipAmount: 2000 })).toContain("reducing the SIP");
    expect(note({ newSipAmount: 5000, sipDay: 10 })).toContain("moving the SIP in HDFC Mid Cap Fund to the 10th");
  });
});

describe("did the SIP change?", () => {
  const debit = (id: string, amount: number, o = {}) => ({ id, scheme_name: "HDFC Mid Cap Fund - Growth", amount, order_date: "2026-12-10", type: "sip", outflow: false, ...o });
  const run = (it: any, txns: any[], now: any[] = []) => matchLines([it], null, txns, [], now)[0];
  it("by the SIP itself", () => {
    expect(run(change(), [], [{ id: "s1", amount: "8000.00", day: "5" }])).toMatchObject({ done: true, proposed: 36000, invested: 0 });
    expect(run(change(), [], [{ id: "s1", amount: "5000.00", day: "5" }]).done).toBe(false);
    expect(run(change({ sipDay: 10 }), [], [{ id: "s1", amount: "8000", day: "5" }]).done).toBe(false);
    expect(run(change({ newSipAmount: 5000, sipDay: 10 }), [], [{ id: "s1", amount: "5000", day: "10" }]).done).toBe(true);
  });
  it("by an instalment of the new amount, counting only the extra", () => {
    expect(run(change(), [debit("a", 7999.6), debit("b", 7999.6), debit("c", 5000)])).toMatchObject({ done: true, invested: 6000, transactionIds: ["a", "b"] });
    expect(run(change({ newSipAmount: 2000 }), [debit("a", 2000)])).toMatchObject({ done: true, invested: 0 });
    expect(run(change(), [debit("a", 5000)])).toMatchObject({ done: false, invested: 0 });
    expect(run(change(), [debit("a", 8000, { type: "purchase" })]).done).toBe(false);
  });
});

describe("the SIP day reaches the task", () => {
  const rows = (it: any) => proposalTaskRows([it], { clientId: HEAD }).financial;
  it("for a new SIP, STP and SWP", () => {
    expect(itemAmountText(mf({ recommendationType: "sip", monthlyAmount: 5000, sipDay: 3 }))).toBe("₹5,000/mo on the 3rd");
    for (const it of [
      mf({ recommendationType: "sip", schemeName: "A Fund", monthlyAmount: 5000, sipDay: 7 }),
      mf({ recommendationType: "swp", schemeName: "A Fund", monthlyWithdrawal: 5000, sipDay: 7 }),
      mf({ recommendationType: "stp", schemeName: "A Fund", toSchemeName: "B Fund", monthlyTransfer: 5000, sipDay: 7 }),
    ]) {
      expect(rows(it)[0].sipDay).toBe("7");
      expect(lineProblem(rows(it)[0] as any, 0)).toBeNull();
    }
    expect(rows(mf({ recommendationType: "sip", schemeName: "A Fund", monthlyAmount: 5000 }))[0].sipDay).toBeUndefined();
  });
  it("as a SIP modification for a changed SIP", () => {
    const [r] = rows(change({ sipDay: 10 }));
    expect(r).toMatchObject({ requestKey: "sip_modification", amount: 8000, sipDay: "10", frequency: "monthly", folio: "77" });
    expect(r.note).toBe("Now ₹5,000, change to ₹8,000 · Move to day 10 from day 5");
    expect(lineProblem(r as any, 0)).toBeNull();
    expect(rows(change())[0]).toMatchObject({ sipDay: "5", note: "Now ₹5,000, change to ₹8,000" });
    // The task table takes neither the 30th nor a fortnightly SIP: left to pick, never guessed.
    const odd = rows(change({ sipDayNow: 30, sipFrequency: "fortnightly" }))[0];
    expect(odd.sipDay).toBeUndefined();
    expect(odd.frequency).toBeUndefined();
  });
  it("words", () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 28].map(sipDayText)).toEqual(["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "23rd", "28th"]);
    expect([0, 32, "", null, undefined, 1.5].map(sipDayText)).toEqual([null, null, null, null, null, null]);
  });
});
