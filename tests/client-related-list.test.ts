/**
 * Client page Related List (We Care, flag clientRelatedList): which lines show,
 * where each one jumps.
 */
import { describe, expect, it } from "vitest";
import { relatedItems, type RelatedCounts } from "@/lib/investors/related-counts";

const zero: RelatedCounts = {
  openTasks: 0, closedTasks: 0, serviceRequests: 0, activity: 0, meetings: 0, notes: 0, opportunities: 0,
  holdings: 0, transactions: 0, sips: 0, businessEntries: 0, fixedDeposits: 0, expectedInflows: 0,
  insurance: 0, claims: 0, riskProfiles: 0, emails: 0, whatsapp: 0, documents: 0, familyMembers: 0,
};
const ID = "11111111-1111-4111-8111-111111111111";

describe("the Related List", () => {
  it("lists every kind of record, grouped, with its count", () => {
    const items = relatedItems(ID, { ...zero, openTasks: 4, transactions: 41 }, { nominees: 2, referrals: 1, nominates: true });
    expect(items.map((i) => i.group)).toEqual([...items.map((i) => i.group)].sort((a, b) =>
      ["Work", "Money", "Profile", "Contact"].indexOf(a) - ["Work", "Money", "Profile", "Contact"].indexOf(b)));
    expect(items.find((i) => i.key === "open_tasks")).toMatchObject({ count: 4, href: "#rel-tasks" });
    expect(items.find((i) => i.key === "transactions")).toMatchObject({ count: 41, href: "#rl-sec-transactions" });
    expect(items.find((i) => i.key === "nominees")?.count).toBe(2);
    expect(new Set(items.map((i) => i.key)).size).toBe(items.length);
  });
  it("drops Nominees for a client type that cannot nominate", () => {
    const items = relatedItems(ID, zero, { nominees: 0, referrals: 0, nominates: false });
    expect(items.some((i) => i.key === "nominees")).toBe(false);
  });
  it("opens records the client page does not list in their module, filtered to the client", () => {
    const items = relatedItems(ID, zero, { nominees: 0, referrals: 0, nominates: true });
    expect(items.find((i) => i.key === "closed_tasks")?.href).toContain(`investor=${ID}`);
    expect(items.find((i) => i.key === "insurance")?.href).toBe(`/dashboard/insurance?investor=${ID}`);
    expect(items.find((i) => i.key === "claims")?.href).toBe(`/dashboard/insurance-claims?investor=${ID}`);
    // Everything else is an anchor on the client page.
    expect(items.filter((i) => !i.href.startsWith("#")).map((i) => i.key).sort()).toEqual(["claims", "closed_tasks", "insurance"]);
  });
});
