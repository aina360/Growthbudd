import { describe, expect, it } from "vitest";
import { classify, reconcile, reconKey, type ReconInput, type ReconPlan, type ReconTxn } from "@/lib/reports/systematic-recon-core";

const INV = "11111111-1111-1111-1111-111111111111";
const base = { curFrom: "2026-11-01", curTo: "2026-11-30", prevFrom: "2026-10-01" };

function t(p: Partial<ReconTxn>): ReconTxn {
  return {
    investorId: INV, folio: "123/45", scheme: "HSBC Small Cap Fund Reg (G)", type: "sip", direction: "in",
    date: "2026-11-10", month: "cur", amount: 10000, role: "instalment", reason: null, feed: "cams", ...p,
  };
}
const plan = (p: Partial<ReconPlan> = {}): ReconPlan => ({
  investorId: INV, folio: "123/45", scheme: "HSBC Small Cap Fund Reg (G)", amount: 10000,
  frequency: "monthly", startDate: "2025-01-01", endDate: null, status: "active", ...p,
});
const run = (i: Partial<ReconInput>) => reconcile({ txns: [], plans: [], bounces: [], seenBefore: new Set(), ...base, ...i });
const seen = (scheme = "HSBC Small Cap Fund Reg (G)") => new Set([reconKey("SIP", INV, "123/45", scheme)]);

describe("systematic reconciliation", () => {
  it("same amount both months is OK", () => {
    const [r] = run({ txns: [t({ month: "prev", date: "2026-10-10" }), t({})], seenBefore: seen() });
    expect(r).toMatchObject({ kind: "SIP", prev: 10000, cur: 10000, diff: 0, reason: "same" });
  });

  it("a reversal this month is a bounce with the registrar's reason", () => {
    const [r] = run({
      txns: [t({ month: "prev", date: "2026-10-10" }), t({}), t({ role: "reversal", reason: "Insufficient funds" })],
      seenBefore: seen(),
    });
    expect(r).toMatchObject({ prev: 10000, cur: 0, reason: "bounced" });
    expect(r.detail).toBe("Bounced — insufficient balance");
  });

  it("an instalment booked as a purchase still counts when it is the SIP's amount", () => {
    const [r] = run({
      txns: [t({ month: "prev", date: "2026-10-10" }), t({ type: "purchase" })],
      plans: [plan()], seenBefore: seen(),
    });
    expect(r).toMatchObject({ prev: 10000, cur: 10000, reason: "same", extraPurchase: 0 });
  });

  it("a purchase of another amount is an additional purchase, not an instalment", () => {
    const [r] = run({
      txns: [t({ month: "prev", date: "2026-10-10" }), t({}), t({ type: "purchase", amount: 25000 })],
      plans: [plan()], seenBefore: seen(),
    });
    expect(r).toMatchObject({ cur: 10000, reason: "same", extraPurchase: 25000 });
  });

  it("a SIP IN leg paired with an STP OUT leg is an STP, with its source scheme", () => {
    const rows = run({
      txns: [
        t({ scheme: "Tata Flexi Cap Fund (G)", month: "prev", date: "2026-10-05" }),
        t({ type: "stp", direction: "out", scheme: "Tata Liquid Fund (G)", month: "prev", date: "2026-10-05" }),
        t({ scheme: "Tata Flexi Cap Fund (G)", date: "2026-11-05" }),
        t({ type: "stp", direction: "out", scheme: "Tata Liquid Fund (G)", date: "2026-11-05" }),
      ],
      seenBefore: new Set([reconKey("STP", INV, "123/45", "Tata Flexi Cap Fund (G)")]),
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "STP", scheme: "Tata Flexi Cap Fund (G)", source: "Tata Liquid Fund (G)", reason: "same" });
  });

  it("first instalment ever is a new SIP; one seen before is resumed", () => {
    expect(run({ txns: [t({})] })[0].reason).toBe("new");
    expect(run({ txns: [t({})], seenBefore: seen() })[0].reason).toBe("resumed");
  });

  it("nothing this month: stopped when the book says so, otherwise missing", () => {
    expect(run({ txns: [t({ month: "prev", date: "2026-10-10" })], plans: [plan({ status: "stopped" })], seenBefore: seen() })[0].reason).toBe("stopped");
    expect(run({ txns: [t({ month: "prev", date: "2026-10-10" })], plans: [plan({ endDate: "2026-10-31" })], seenBefore: seen() })[0].reason).toBe("stopped");
    expect(run({ txns: [t({ month: "prev", date: "2026-10-10" })], plans: [plan()], seenBefore: seen() })[0].reason).toBe("missing");
  });

  it("a quarterly SIP is not due, not missing", () => {
    expect(run({ txns: [t({ month: "prev", date: "2026-10-10" })], plans: [plan({ frequency: "quarterly" })], seenBefore: seen() })[0].reason).toBe("not_due");
  });

  it("a weekly SIP with a fifth week is explained by the count", () => {
    const prev = [0, 1, 2, 3].map((w) => t({ month: "prev", date: `2026-10-0${1 + w}`, amount: 1000 }));
    const cur = [0, 1, 2, 3, 4].map((w) => t({ date: `2026-11-0${1 + w}`, amount: 1000 }));
    const [r] = run({ txns: [...prev, ...cur], plans: [plan({ frequency: "weekly", amount: 1000 })], seenBefore: seen() });
    expect(r).toMatchObject({ prev: 4000, cur: 5000, reason: "instalments" });
    expect(r.detail).toMatch(/^Weekly SIP: 5 instalments/);
  });

  it("a live registration with no instalment in either month is reported as no record", () => {
    const [r] = run({ plans: [plan()] });
    expect(r).toMatchObject({ prev: 0, cur: 0, reason: "no_record" });
  });

  it("a bounce from the rejection register explains a missing instalment", () => {
    const [r] = run({
      txns: [t({ month: "prev", date: "2026-10-10" })],
      bounces: [{ investorId: INV, folio: "123/45", scheme: "HSBC Small Cap Fund Reg (G)", month: "cur", amount: 10000, reason: "Account blocked" }],
      plans: [plan()], seenBefore: seen(),
    });
    expect(r.reason).toBe("bounced");
    expect(r.detail).toBe("Bounced — account blocked or closed");
  });

  it("SWP OUT rows make SWP rows; STP OUT legs alone make none", () => {
    const rows = run({ txns: [t({ type: "swp", direction: "out", amount: 5000 }), t({ type: "stp", direction: "out" })] });
    expect(rows.map((r) => r.kind)).toEqual(["SWP"]);
  });

  it("a registrar file missing for last month is said, not read as a new SIP", () => {
    const [r] = run({ txns: [t({ feed: "kfintech" })], missingFiles: { kfintech: { prev: true, cur: false } } });
    expect(r.reason).toBe("no_file");
    expect(r.detail).toMatch(/^No KFintech transactions for last month/);
    expect(run({ txns: [t({ feed: "cams" })], missingFiles: { kfintech: { prev: true, cur: false } } })[0].reason).toBe("new");
  });

  it("an STP IN leg posted days after its OUT leg, a little short after stamp duty, is paired", () => {
    const out = t({ type: "stp", direction: "out", scheme: "ICICI Pru Balanced Advantage (G)", date: "2026-10-16", month: "prev" });
    const inn = t({ type: "stp", direction: "in", scheme: "ICICI Pru Multi Asset (G)", date: "2026-10-21", month: "prev", amount: 9999.5 });
    const [c] = classify([inn, out], []).filter((x) => x.kind === "STP");
    expect(c.source).toBe("ICICI Pru Balanced Advantage (G)");
    // An OUT leg after the IN leg, or more than a week before it, is not this STP.
    expect(classify([inn, { ...out, date: "2026-10-23" }], []).find((x) => x.kind === "STP")?.source).toBeNull();
    expect(classify([inn, { ...out, date: "2026-10-10" }], []).find((x) => x.kind === "STP")?.source).toBeNull();
  });

  it("classify leaves an unrelated purchase alone", () => {
    expect(classify([t({ type: "purchase" })], [])[0].kind).toBeNull();
  });
});
