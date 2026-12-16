/**
 * Client page Related List (every firm since Design B; cards are design B1 of
 * 2026-12-16): which lines show, where each one jumps, that every line has a
 * loader behind its card, and the viewer's arrangement.
 */
import { describe, expect, it } from "vitest";
import { relatedItems, type RelatedCounts } from "@/lib/investors/related-counts";
import { isRelatedListKey, statusCell } from "@/lib/investors/related-lists";
import { arrangeItems } from "@/lib/investors/related-arrange";
import { lastKindLabel } from "@/lib/investors/last-next";
import { sendCounts } from "@/lib/investors/client-page-tidy";

const zero: RelatedCounts = {
  openTasks: 0, closedTasks: 0, serviceRequests: 0, activity: 0, calls: 0, meetings: 0, openMeetings: 0,
  closedMeetings: 0, lateTasks: 0, notes: 0, opportunities: 0, holdings: 0, transactions: 0, sips: 0,
  businessEntries: 0, fixedDeposits: 0, expectedInflows: 0, insurance: 0, claims: 0, riskProfiles: 0,
  emails: 0, whatsapp: 0, documents: 0, familyMembers: 0,
};
const ID = "11111111-1111-4111-8111-111111111111";

describe("the Related List", () => {
  it("lists every kind of record, grouped, with its count", () => {
    const items = relatedItems(ID, { ...zero, openTasks: 4, lateTasks: 1, transactions: 41 }, { nominees: 2, referrals: 1, nominates: true });
    expect(items.map((i) => i.group)).toEqual([...items.map((i) => i.group)].sort((a, b) =>
      ["Work", "Money", "Profile", "Contact"].indexOf(a) - ["Work", "Money", "Profile", "Contact"].indexOf(b)));
    expect(items.find((i) => i.key === "open_tasks")).toMatchObject({ count: 4, alert: 1, href: "#rp-open_tasks" });
    expect(items.find((i) => i.key === "transactions")).toMatchObject({ count: 41, href: "#rp-transactions" });
    expect(items.find((i) => i.key === "nominees")?.count).toBe(2);
    expect(new Set(items.map((i) => i.key)).size).toBe(items.length);
  });

  it("keeps meetings apart from calls, split open and closed like Zoho", () => {
    const items = relatedItems(ID, { ...zero, calls: 12, openMeetings: 1, closedMeetings: 8 }, { nominees: 0, referrals: 0, nominates: true });
    expect(items.find((i) => i.key === "calls")?.count).toBe(12);
    expect(items.find((i) => i.key === "open_meetings")?.count).toBe(1);
    expect(items.find((i) => i.key === "closed_meetings")?.count).toBe(8);
    expect(items.some((i) => i.key === "meetings")).toBe(false);
  });

  it("drops Nominees for a client type that cannot nominate", () => {
    const items = relatedItems(ID, zero, { nominees: 0, referrals: 0, nominates: false });
    expect(items.some((i) => i.key === "nominees")).toBe(false);
  });

  it("opens every list on the client page, each with rows to load", () => {
    const items = relatedItems(ID, zero, { nominees: 0, referrals: 0, nominates: true });
    for (const i of items) {
      expect(i.href).toBe(`#rp-${i.key}`);
      expect(isRelatedListKey(i.key)).toBe(true);
    }
  });

  it("fills the client into New where the form takes it", () => {
    const items = relatedItems(ID, zero, { nominees: 0, referrals: 0, nominates: true });
    expect(items.find((i) => i.key === "open_tasks")?.newHref).toContain(`investorId=${ID}`);
    expect(items.find((i) => i.key === "open_meetings")?.newHref).toContain(`investorId=${ID}`);
    expect(items.find((i) => i.key === "business_entries")?.newHref).toContain(`investorId=${ID}`);
  });
});

describe("statusCell", () => {
  it("colours a status by what it means", () => {
    expect(statusCell("completed").tone).toBe("success");
    expect(statusCell("in_process").tone).toBe("warning");
    expect(statusCell("rejected").tone).toBe("danger");
    expect(statusCell("Not Solved").tone).toBe("danger");
    expect(statusCell("").muted).toBe(true);
  });
});

describe("arrangeItems", () => {
  const items = relatedItems(ID, zero, { nominees: 0, referrals: 0, nominates: true });
  it("keeps the default order until the viewer arranges", () => {
    expect(arrangeItems(items, { order: [], hidden: [] }).map((i) => i.key)).toEqual(items.map((i) => i.key));
  });
  it("puts the viewer's order first and leaves hidden lists out", () => {
    const keys = items.map((i) => i.key);
    const order = ["documents", ...keys.filter((k) => k !== "documents")];
    const out = arrangeItems(items, { order, hidden: ["calls"] }).map((i) => i.key);
    expect(out[0]).toBe("documents");
    expect(out).not.toContain("calls");
    expect(arrangeItems(items, { order, hidden: ["calls"] }, true).map((i) => i.key)).toContain("calls");
  });
});

describe("the client page (Design B)", () => {
  it("sends Notes to the page's own Notes card, so notes are not listed twice", () => {
    const items = relatedItems(ID, zero, { nominees: 0, referrals: 0, nominates: true, notesInline: true });
    expect(items.find((i) => i.key === "notes")?.href).toBe("#rl-sec-notes");
    expect(items.find((i) => i.key === "calls")?.href).toBe("#rp-calls");
  });
  it("names the last touch the way a person would", () => {
    expect(lastKindLabel("call")).toBe("Call");
    expect(lastKindLabel("meeting")).toBe("Meeting");
    expect(lastKindLabel("in_whatsapp")).toBe("WhatsApp from client");
    expect(lastKindLabel("whatever")).toBe("Contact");
  });
  it("counts a send as contact only once it left or is queued", () => {
    expect(sendCounts("sent")).toBe(true);
    expect(sendCounts("queued")).toBe(true);
    expect(sendCounts("skipped")).toBe(false);
    expect(sendCounts("failed")).toBe(false);
  });
});

describe("Needs attention (client page Design B)", async () => {
  const { needsAttention } = await import("../src/lib/investors/needs-attention");
  const base = {
    investorId: "c1", risk: "ok" as const, kyc: true, nominee: true, bank: true,
    emailVerified: true, phoneVerified: true, missingFields: [], lateTasks: 0,
    reviewOverdueSince: null, sipWithoutValue: false, healthFactors: [], formatDate: (s: string) => s.slice(0, 10),
  };

  it("is empty when nothing is wrong", () => {
    expect(needsAttention(base)).toEqual([]);
  });

  it("puts blockers first, then late work, then record gaps", () => {
    const items = needsAttention({
      ...base, risk: "expired", kyc: false, nominee: false, lateTasks: 2, sipWithoutValue: true,
      reviewOverdueSince: "2026-12-01T00:00:00.000Z",
      healthFactors: [{ key: "contact", label: "No contact recorded" }, { key: "kyc", label: "KYC pending" }],
    });
    expect(items.map((i) => i.key)).toEqual(["risk", "kyc", "tasks", "review", "sip_value", "contact", "nominee"]);
    expect(items[0].text).toBe("Risk profile is due for review");
    expect(items[2].text).toBe("2 tasks overdue");
  });

  it("never asks for what the client type or the firm does not track", () => {
    const items = needsAttention({ ...base, nominee: null, bank: null, kyc: null, risk: null, emailVerified: null, phoneVerified: false });
    expect(items.map((i) => i.key)).toEqual(["verify"]);
    expect(items[0].text).toBe("Phone not verified");
  });
});
