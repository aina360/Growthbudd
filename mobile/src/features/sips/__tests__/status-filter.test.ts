/** The client page's SIP chips — the CRM's own cases (tests/sip-status-filter.test.ts). */
import { defaultSipFilter, filterSips, sipStatusCounts, sipStatusLabel } from "../status-filter";

const sips = (...s: (string | null)[]) => s.map((status, i) => ({ id: String(i), status }));

describe("client SIP status filter", () => {
  const list = sips("stopped", "active", "stopped", "paused", "active", "weird");

  it("counts each status present, live first, unknown ones last", () => {
    expect(sipStatusCounts(list)).toEqual([
      { status: "active", count: 2 },
      { status: "paused", count: 1 },
      { status: "stopped", count: 2 },
      { status: "weird", count: 1 },
    ]);
  });

  it("opens on Active when any is live, else on All", () => {
    expect(defaultSipFilter(list)).toBe("active");
    expect(defaultSipFilter(sips("stopped", "rejected"))).toBe("all");
    expect(defaultSipFilter([])).toBe("all");
  });

  it("filters by status, and All returns everything", () => {
    expect(filterSips(list, "active")).toHaveLength(2);
    expect(filterSips(list, "stopped")).toHaveLength(2);
    expect(filterSips(list, "all")).toHaveLength(6);
    expect(filterSips(list, "expired")).toHaveLength(0);
  });

  it("the chips' counts add up to All", () => {
    expect(sipStatusCounts(list).reduce((a, c) => a + c.count, 0)).toBe(list.length);
  });

  it("a SIP with no status is counted and filtered as unknown", () => {
    const withNull = sips(null, "active");
    expect(sipStatusCounts(withNull)).toEqual([{ status: "active", count: 1 }, { status: "unknown", count: 1 }]);
    expect(filterSips(withNull, "unknown")).toHaveLength(1);
    expect(sipStatusLabel("unknown")).toBe("Unknown");
    expect(sipStatusLabel("on_hold")).toBe("On hold");
  });

  it("a status in an odd shape never throws", () => {
    const odd = [{ status: 3 as any }, { status: "" }, { status: "active" }];
    expect(sipStatusLabel(3 as any)).toBe("3");
    expect(sipStatusCounts(odd)).toEqual([{ status: "active", count: 1 }, { status: "3", count: 1 }, { status: "unknown", count: 1 }]);
    expect(filterSips(odd, "unknown")).toHaveLength(1);
  });
});
