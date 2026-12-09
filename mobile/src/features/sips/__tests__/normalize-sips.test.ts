import { normalizeSips, bucketSips, failureCount, sumAmount } from "../normalize";

describe("normalizeSips", () => {
  test("drops rows without an id and anything that is not a list", () => {
    expect(normalizeSips(null)).toEqual([]);
    expect(normalizeSips({ id: "x" })).toEqual([]);
    expect(normalizeSips([null, { amount: 5 }, { id: "a" }]).map((s) => s.id)).toEqual(["a"]);
  });

  test("numerics as strings, junk counts as zero, blank amount stays unknown", () => {
    const [s] = normalizeSips([{ id: "a", amount: "2500.00", consecutiveFailures: "abc", failedCount: "2", status: "active" }]);
    expect(s.amount).toBe(2500);
    expect(s.consecutiveFailures).toBe(0);
    expect(failureCount(s)).toBe(2);
    const [b] = normalizeSips([{ id: "b", amount: "" }]);
    expect(b.amount).toBeNull();
  });

  test("buckets and totals work on the cleaned rows", () => {
    const rows = normalizeSips([
      { id: "a", amount: "1000", status: "active", failedCount: 1 },
      { id: "b", amount: "500", status: "active" },
      { id: "c", amount: null, status: "stopped" },
    ]);
    const b = bucketSips(rows);
    expect(b.atRisk.map((s) => s.id)).toEqual(["a"]);
    expect(b.live.map((s) => s.id)).toEqual(["b"]);
    expect(b.stopped.map((s) => s.id)).toEqual(["c"]);
    expect(sumAmount(b.atRisk)).toBe(1000);
  });
});
