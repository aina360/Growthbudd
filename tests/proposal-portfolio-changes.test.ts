import { describe, expect, it } from "vitest";
import { itemAmountText, itemHeadline, itemKindLabel, itemSipStopped, totals } from "@/lib/proposals/items";
import { groupByMember, namesMembers, peopleOnLines, riskRuleFor, snapshotFor } from "@/lib/proposals/members-core";
import { aboveAppetite, equityAfter, lineFit } from "@/lib/proposals/fit";
import { proposalAllocation } from "@/lib/proposals/allocation";
import { differentAmc, lineHoldingNotes } from "@/lib/proposals/holdings-check";
import { draftNoteForPeople } from "@/lib/proposals/suitability-note";
import { matchLines } from "@/lib/proposals/execution";
import { proposalTaskRows } from "@/lib/proposals/task-lines";
import { lineProblem } from "@/lib/tasks/request-lines";
import { lineValuesOf, tableLinesOf } from "@/lib/tasks/line-values";

const HEAD = "11111111-1111-4111-8111-111111111111";
const WIFE = "22222222-2222-4222-8222-222222222222";
const mf = (o: Record<string, unknown>) => ({ kind: "mf", ...o }) as any;
const snap = (id: string, name: string, rule: string, schemes: any[] = []) => ({
  kind: "investor", subjectId: id, name, riskExempt: false,
  risk: { category: rule, ruleProfile: rule, status: "Completed" },
  holdings: { aum: schemes.reduce((s, h) => s + h.value, 0), sipBook: 0, equityPct: 0, equityValue: 0, schemes, sips: [], allocation: { debt: schemes.reduce((s, h) => s + h.value, 0) } },
  band: { floor: 0, ceiling: 100 }, goals: [], family: null, rm: null, hasEmail: true, hasPhone: true, stage: null,
}) as any;

const stop = mf({ recommendationType: "sip_stop", schemeName: "Old Mid Cap Fund", sipId: "s1", sipAmount: 6000, sipFrequency: "quarterly", folioNumber: "99" });
const rep = mf({ recommendationType: "redeem_repurchase", schemeName: "HDFC Liquid Fund", schemeCode: "1", folioNumber: "77", category: "Liquid", amount: 100000, toSchemeName: "SBI Small Cap Fund", toSchemeCode: "2", toCategory: "Small Cap", riskRating: "very_high" });

describe("stop SIP and redeem & repurchase lines", () => {
  it("are named and priced in words", () => {
    expect(itemKindLabel(stop)).toBe("Stop SIP");
    expect(itemSipStopped(stop)).toBe(2000); // ₹6,000 a quarter
    expect(itemHeadline(stop)).toMatch(/Stop the SIP in Old Mid Cap Fund/);
    expect(itemHeadline(rep)).toContain("SBI Small Cap Fund");
    expect(itemAmountText(rep)).toMatch(/1,00,000/);
  });
  it("are never new money", () => {
    const t = totals([stop, rep, mf({ recommendationType: "sip", schemeName: "X", monthlyAmount: 5000 })]);
    expect(t).toMatchObject({ monthly: 5000, oneTime: 0, sipStopped: 2000, transfers: 100000, redemptions: 0 });
  });
  it("a repurchase is judged by the new scheme, a stopped SIP by nothing", () => {
    expect(lineFit(rep, "conservative").status).toBe("above");
    expect(lineFit(stop, "conservative").status).toBe("unknown");
    expect(aboveAppetite([stop, rep], "conservative")).toEqual([{ index: 1, name: "SBI Small Cap Fund", risk: "Very high" }]);
  });
  it("move the mix without adding to the book", () => {
    const people = { main: snap(HEAD, "Harshad", "aggressive", [{ schemeCode: "1", schemeName: "HDFC Liquid Fund", folioNumber: "77", category: "Liquid", value: 400000 }]), members: {} };
    const a = proposalAllocation(people, [rep, stop])!;
    expect(a.afterTotal).toBe(a.beforeTotal);
    expect(a.after.equity).toBe(100000);
    expect(equityAfter([rep], people.main).pct).toBeCloseTo(25);
  });
  it("know a switch cannot leave the AMC", () => {
    expect(differentAmc("HDFC Mutual Fund", "SBI Mutual Fund")).toBe(true);
    expect(differentAmc("HDFC Mutual Fund", "HDFC Asset Management Company")).toBe(false);
    expect(differentAmc("HDFC Mutual Fund", null)).toBe(false);
  });
});

describe("a family proposal", () => {
  const a = mf({ recommendationType: "sip", schemeName: "SBI Small Cap Fund", schemeCode: "2", category: "Small Cap", monthlyAmount: 5000, riskRating: "very_high", memberId: WIFE, memberName: "Urja" });
  const b = mf({ recommendationType: "sip", schemeName: "HDFC Flexi Cap Fund", schemeCode: "3", category: "Flexi Cap", monthlyAmount: 9000, riskRating: "very_high", memberId: HEAD, memberName: "Harshad" });
  const people = { main: snap(HEAD, "Harshad", "very_aggressive"), members: { [WIFE]: snap(WIFE, "Urja", "conservative", [{ schemeCode: "2", schemeName: "SBI Small Cap Fund", folioNumber: "5", category: "Small Cap", value: 50000 }]) } };
  it("judges each line against its own member", () => {
    expect(riskRuleFor(a, people)).toBe("conservative");
    expect(snapshotFor(b, people)!.name).toBe("Harshad");
    expect(peopleOnLines([a, b], people).map((s) => s.name)).toEqual(["Urja", "Harshad"]);
    expect(aboveAppetite([a, b], (it) => riskRuleFor(it, people)).map((x) => x.member)).toEqual(["Urja"]);
    expect(lineHoldingNotes(0, [a, b], snapshotFor(a, people)!.holdings!.schemes)[0].text).toMatch(/Already holds/);
  });
  it("groups lines by member and keeps their numbers", () => {
    expect(namesMembers([a, b])).toBe(true);
    expect(groupByMember([a, b, a]).map((g) => [g.name, g.rows.map((r) => r.index)])).toEqual([["Urja", [0, 2]], ["Harshad", [1]]]);
  });
  it("writes a suitability paragraph per member", () => {
    const note = draftNoteForPeople("Harshad Family", people, [a, b]);
    expect(note).toMatch(/Urja's confirmed risk profile is Conservative/);
    expect(note).toMatch(/Harshad's confirmed risk profile is Very aggressive/);
  });
});

describe("execution", () => {
  const txns = [
    { id: "o", scheme_name: "HDFC LIQUID FUND", amount: 100000, order_date: "2026-12-01", outflow: true, investor_id: HEAD, type: "redemption" },
    { id: "i", scheme_name: "SBI SMALL CAP FUND", amount: 99990, order_date: "2026-12-04", investor_id: HEAD, type: "purchase" },
    { id: "n", scheme_name: "SBI SMALL CAP FUND", amount: 5000, order_date: "2026-12-05", investor_id: WIFE, type: "sip" },
  ];
  it("a repurchase is moved money, and never settles a new SIP", () => {
    const sip = mf({ recommendationType: "sip", schemeName: "SBI Small Cap Fund", monthlyAmount: 5000, memberId: WIFE });
    const lines = matchLines([sip, { ...rep, memberId: HEAD }, stop], null, txns, [{ id: "s1", stopped_on: null }]);
    expect(lines.map((l) => l.index)).toEqual([0, 1, 2]);
    expect(lines[0]).toMatchObject({ invested: 5000, transactionIds: ["n"] });
    expect(lines[1]).toMatchObject({ invested: 0, moved: 99990, done: true, transactionIds: ["o", "i"] });
    expect(lines[2].done).toBe(true);
  });
  it("redeemed but not yet reinvested is not done", () => {
    expect(matchLines([rep], null, [txns[0]])[0].done).toBe(false);
  });
});

describe("proposal lines as task rows", () => {
  const held = [{ schemeCode: "2", schemeName: "SBI Small Cap Fund - Growth", folioNumber: "555", category: "Small Cap", value: 1 }];
  const all = [
    mf({ recommendationType: "sip", schemeName: "A Fund", monthlyAmount: 5000, lumpsum: 20000, sipTermYears: 10, memberId: WIFE }),
    mf({ recommendationType: "lumpsum", schemeName: "B Fund", lumpsum: 50000 }),
    mf({ recommendationType: "swp", schemeName: "C Fund", monthlyWithdrawal: 3000 }),
    mf({ recommendationType: "stp", schemeName: "D Fund", toSchemeName: "E Fund", monthlyTransfer: 4000, numInstallments: 12 }),
    mf({ recommendationType: "switch", schemeName: "F Fund", toSchemeName: "G Fund", allUnits: true, folioNumber: "1" }),
    mf({ recommendationType: "redeem", schemeName: "H Fund", amount: 7000 }),
    rep, stop,
    { kind: "pms", strategyName: "P", manager: "M", proposedAmount: 5000000 },
    { kind: "insurance", policyName: "Click 2 Protect", insurer: "HDFC Life", policyType: "term", annualPremium: 12000 },
    { kind: "other", productName: "Bajaj FD", amount: 100000 },
  ];
  const rows = proposalTaskRows(all, { clientId: HEAD, heldOf: () => held });
  it("covers every line", () => {
    expect(rows.financial.map((r) => r.requestKey)).toEqual([
      "sip_registration", "purchase", "purchase", "swp", "stp", "switch", "redemption", "redemption", "additional_purchase", "sip_stop", "pms",
    ]);
    expect(rows.financial[0]).toMatchObject({ investorId: WIFE, amount: 5000, note: "10 years" });
    expect(rows.financial[1].investorId).toBe(WIFE);
    expect(rows.financial[5]).toMatchObject({ fromSchemeName: "F Fund", schemeName: "G Fund", allUnits: true, folio: "1" });
    expect(rows.financial[8]).toMatchObject({ schemeName: "SBI Small Cap Fund - Growth", folio: "555", amount: 100000 });
    expect(rows.financial[8].note).toMatch(/Step 2 of 2/);
    expect(rows.insurance[0]).toMatchObject({ requestKey: "ins_new_policy", insuranceType: "term", amount: 12000 });
    expect(rows.other[0]).toMatch(/Bajaj FD/);
  });
  it("saves as it is: the user only picks who does it", () => {
    for (const [i, r] of rows.financial.entries()) expect(lineProblem(r as any, i)).toBeNull();
    const t = tableLinesOf(rows.financial.map(lineValuesOf), { clientId: HEAD, clientName: "Harshad", members: [{ id: HEAD, name: "Harshad" }, { id: WIFE, name: "Urja" }] });
    expect("lines" in t && t.lines.length).toBe(rows.financial.length);
    expect("lines" in t && t.lines[0].investorName).toBe("Urja");
  });
  it("takes only what the client accepted", () => {
    expect(proposalTaskRows(all, { clientId: HEAD, acceptedItems: [1, 7] }).financial.map((r) => r.requestKey)).toEqual(["purchase", "sip_stop"]);
  });
});
