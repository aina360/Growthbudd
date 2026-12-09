import { describe, expect, it } from "vitest";
import { defaultSipFilter, filterSips, sipStatusCounts } from "@/lib/investors/sip-status-filter";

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
  });

  it("filters by status, and All returns everything", () => {
    expect(filterSips(list, "active")).toHaveLength(2);
    expect(filterSips(list, "stopped")).toHaveLength(2);
    expect(filterSips(list, "all")).toHaveLength(6);
    expect(filterSips(list, "expired")).toHaveLength(0);
  });

  it("the buttons' counts add up to All", () => {
    expect(sipStatusCounts(list).reduce((a, c) => a + c.count, 0)).toBe(list.length);
  });
});
