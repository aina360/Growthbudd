/** Leads as production sends them: nulls, numbers as text, missing keys. */
jest.mock("../../../api/client", () => ({ api: {} }));
jest.mock("../../../lib/offlineQueue", () => ({ queuedPost: jest.fn() }));
import { normalizeLead, normalizeLeadPage, normalizeLeadFull, normalizeCanAdvance, leadAmountValue } from "../normalize";
import { leadAmountLabel } from "../leadRow";
import { flattenLeads, nextLeadPage } from "../api";

describe("normalizeLeadPage", () => {
  it("a page with no leads key, or junk rows, is an empty / clean list", () => {
    expect(normalizeLeadPage(undefined)).toEqual({ leads: [], total: 0, page: undefined, limit: undefined });
    const p = normalizeLeadPage({ leads: [null, { name: "no id" }, { id: "a", name: "  " }], total: "7" });
    expect(p.leads.map((l) => l.id)).toEqual(["a"]);
    expect(p.leads[0].name).toBeNull();
    expect(p.total).toBe(7);
  });
  it("a missing total falls back to the rows it has", () => {
    expect(normalizeLeadPage({ leads: [{ id: "a" }, { id: "b" }] }).total).toBe(2);
  });
});

describe("normalizeLead", () => {
  it("lists that are null or hold objects become string lists", () => {
    const l = normalizeLead({ id: "a", interestProducts: null, tags: ["x", { label: "Y" }, 3, null] })!;
    expect(l.interestProducts).toEqual([]);
    expect(l.tags).toEqual(["x", "Y", "3"]);
  });
  it("score as text is a number; a band is lower-case; no score stays null", () => {
    expect(normalizeLead({ id: "a", leadScore: "42", scoreBand: "HOT" })).toMatchObject({ leadScore: 42, scoreBand: "hot" });
    expect(normalizeLead({ id: "a" })!.leadScore).toBeNull();
  });
});

describe("normalizeLeadFull", () => {
  it("no lead → null (the screen shows its error, not a crash)", () => {
    expect(normalizeLeadFull({ owner: null })).toBeNull();
    expect(normalizeLeadFull(null)).toBeNull();
  });
  it("missing tasks / comms / stats are filled; counts come from the lists", () => {
    const d = normalizeLeadFull({ lead: { id: "a" }, tasks: [{ id: "t", status: "open" }, null], communications: "nope" })!;
    expect(d.tasks).toHaveLength(1);
    expect(d.communications).toEqual([]);
    expect(d.stats).toEqual({ daysAsLead: null, messages: 0, openTasks: 1 });
  });
});

describe("normalizeCanAdvance", () => {
  it("no items → an empty checklist; ok needs every item satisfied", () => {
    expect(normalizeCanAdvance({ ok: true })).toEqual({ ok: true, items: [], missingFields: [] });
    expect(normalizeCanAdvance({ ok: true, items: [{ label: "KYC", satisfied: false }] }).ok).toBe(false);
  });
  it("field options that are not text are dropped; a field with no key is dropped", () => {
    const r = normalizeCanAdvance({ ok: true, missingFields: [{ key: "source", options: ["web", null, 4] }, { label: "x" }] });
    expect(r.missingFields).toEqual([{ key: "source", label: "source", type: "text", options: ["web", "4"] }]);
  });
});

describe("the lead's amount — a null is not a zero", () => {
  it.each([
    [{ intendedAmount: "5-10 lakh", expectedBusinessAmount: null }, null],
    [{ intendedAmount: "5-10 lakh", expectedBusinessAmount: "250000.00" }, 250000],
    [{ intendedAmount: "₹1,00,000", expectedBusinessAmount: null }, 100000],
    [{ intendedAmount: "0", expectedBusinessAmount: "0.00" }, null],
  ])("%j → %s", (v, out) => expect(leadAmountValue(v)).toBe(out));
  it("free text reads '—' on the row, never ₹5", () => {
    expect(leadAmountLabel({ intendedAmount: "5-10 lakh", expectedBusinessAmount: null } as any)).toBe("—");
  });
});

describe("paging survives a malformed page", () => {
  it("flattenLeads / nextLeadPage do not throw on a page with no leads", () => {
    const pages = [{ leads: [{ id: "a" }], total: 3 }, { total: 3 } as any];
    expect(flattenLeads({ pages } as any).leads).toHaveLength(1);
    expect(nextLeadPage({ total: 3 } as any, pages as any, 2)).toBeUndefined();
  });
});
