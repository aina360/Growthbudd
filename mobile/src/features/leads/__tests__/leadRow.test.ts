/**
 * The two-line lead row and the paged Leads list: a null is not a zero,
 * follow-ups are India days, and the pages add up to the server's total.
 */
jest.mock("../../../api/client", () => ({ api: {} }));
jest.mock("../../../lib/offlineQueue", () => ({ queuedPost: jest.fn() }));
import { leadAmountLabel, leadFollowUp, leadStagePill, leadSubLine, leadA11yLabel } from "../leadRow";
import { flattenLeads, nextLeadPage, type Lead } from "../api";

const lead = (over: Partial<Lead>) => ({ id: Math.random().toString(36).slice(2), name: "Asha Rao", stage: "new", ...over }) as Lead;
// 3 Dec 2026, 09:00 in India.
const NOW = Date.parse("2026-12-03T03:30:00Z");

describe("leadAmountLabel — no amount is '—', never ₹0", () => {
  it.each([
    [{ intendedAmount: null, expectedBusinessAmount: null }, "—"],
    [{ intendedAmount: "", expectedBusinessAmount: null }, "—"],
    [{ intendedAmount: "0", expectedBusinessAmount: null }, "—"],
    [{ intendedAmount: "abc", expectedBusinessAmount: null }, "—"],
    [{ intendedAmount: "500000", expectedBusinessAmount: null }, "₹5L"],
    [{ intendedAmount: null, expectedBusinessAmount: "25000000" }, "₹2.5Cr"],
  ])("%j → %s", (v, out) => {
    expect(leadAmountLabel(v as any)).toBe(out);
  });
  it("prefers the intended amount over the expected business", () => {
    expect(leadAmountLabel({ intendedAmount: "100000", expectedBusinessAmount: "900000" })).toBe("₹1L");
  });
});

describe("leadStagePill", () => {
  it("shows the call-loop outcome when there is one", () => {
    expect(leadStagePill("call_back_later")).toBe("Call back later");
    expect(leadStagePill("follow_up")).toBe("Contact in future");
  });
  it("else the column, legacy values folded in", () => {
    expect(leadStagePill("proposal_shared")).toBe("Proposal Sent");
    expect(leadStagePill("meeting_scheduled")).toBe("Meeting Scheduled");
    expect(leadStagePill(null)).toBe("New");
  });
});

describe("leadSubLine", () => {
  it("is phone · source · RM, skipping what is missing", () => {
    expect(leadSubLine({ phone: "98765 43210", source: "existing_client", ownerName: "Priya" })).toBe("98765 43210 · Client Referral · RM Priya");
    expect(leadSubLine({ phone: " ", source: null, ownerName: "Priya" })).toBe("RM Priya");
    expect(leadSubLine({ phone: null, source: null, ownerName: null })).toBe("");
  });
});

describe("leadFollowUp — India days", () => {
  it("is null with no follow-up, or once converted", () => {
    expect(leadFollowUp({ nextFollowUpAt: null, convertedAt: null }, NOW)).toBeNull();
    expect(leadFollowUp({ nextFollowUpAt: "2026-12-01T05:00:00Z", convertedAt: "2026-12-02T05:00:00Z" }, NOW)).toBeNull();
  });
  it("a time earlier today is today, not overdue", () => {
    expect(leadFollowUp({ nextFollowUpAt: "2026-12-02T19:00:00Z", convertedAt: null }, NOW)).toEqual({ label: "Today", overdue: false, today: true }); // 00:30 IST on 3 Dec
  });
  it("late last night in UTC terms can already be tomorrow in India", () => {
    expect(leadFollowUp({ nextFollowUpAt: "2026-12-03T20:00:00Z", convertedAt: null }, NOW)?.label).toBe("Tomorrow"); // 01:30 IST on 4 Dec
  });
  it("is overdue only once its India day has ended", () => {
    const y = leadFollowUp({ nextFollowUpAt: "2026-12-02T18:00:00Z", convertedAt: null }, NOW); // 23:30 IST on 2 Dec
    expect(y).toEqual({ label: "Yesterday", overdue: true, today: false });
    expect(leadFollowUp({ nextFollowUpAt: "2026-11-28T06:00:00Z", convertedAt: null }, NOW)).toEqual({ label: "28 Nov", overdue: true, today: false });
  });
  it("names the year only outside this one", () => {
    expect(leadFollowUp({ nextFollowUpAt: "2026-12-20T06:00:00Z", convertedAt: null }, NOW)?.label).toBe("20 Dec");
    expect(leadFollowUp({ nextFollowUpAt: "2027-01-05T06:00:00Z", convertedAt: null }, NOW)?.label).toBe("5 Jan 2027");
  });
  it("reads the server's space-separated timestamps", () => {
    expect(leadFollowUp({ nextFollowUpAt: "2026-12-05 04:30:00+00", convertedAt: null }, NOW)?.label).toBe("5 Dec");
  });
});

describe("leadA11yLabel", () => {
  it("says the whole row, overdue in words", () => {
    const l = lead({ phone: "9876543210", source: "website", ownerName: "Priya", intendedAmount: null, expectedBusinessAmount: null, nextFollowUpAt: "2026-11-28T06:00:00Z", convertedAt: null });
    expect(leadA11yLabel(l, NOW)).toBe("Asha Rao, New, Intended —, 9876543210 · Website · RM Priya, Follow-up overdue, 28 Nov");
  });
});

describe("paging through the Leads list (GET /api/leads ?page&limit)", () => {
  const page = (ids: string[], total: number) => ({ leads: ids.map((id) => lead({ id })), total });

  it("asks for the next page until the total is in", () => {
    const p1 = page(["a", "b"], 5);
    const p2 = page(["c", "d"], 5);
    expect(nextLeadPage(p1, [p1], 1)).toBe(2);
    expect(nextLeadPage(p2, [p1, p2], 2)).toBe(3);
    const p3 = page(["e"], 5);
    expect(nextLeadPage(p3, [p1, p2, p3], 3)).toBeUndefined();
  });
  it("stops on an empty page even if the total says more (a lead was deleted meanwhile)", () => {
    const p1 = page(["a", "b"], 5);
    const p2 = page([], 5);
    expect(nextLeadPage(p2, [p1, p2], 2)).toBeUndefined();
  });
  it("flattens in order, drops a lead that shifted onto a second page, and reports the latest total", () => {
    const { leads, total } = flattenLeads({ pages: [page(["a", "b"], 4), page(["b", "c"], 3)] });
    expect(leads.map((l) => l.id)).toEqual(["a", "b", "c"]);
    expect(total).toBe(3);
  });
  it("is empty before the first page", () => {
    expect(flattenLeads(undefined)).toEqual({ leads: [], total: 0 });
  });
});
