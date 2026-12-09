import { dayLabel, groupByDay, istDayKey } from "../group";

// 3 Dec 2026, 10:00 India time.
const NOW = new Date("2026-12-03T04:30:00.000Z");

describe("notifications by India day", () => {
  it("reads a moment on India's calendar, not the phone's", () => {
    expect(istDayKey("2026-12-02T18:30:00.000Z")).toBe("2026-12-03"); // midnight IST
    expect(istDayKey("2026-12-02T18:29:59.000Z")).toBe("2026-12-02");
    expect(istDayKey("2026-12-02 20:00:00+00")).toBe("2026-12-03"); // Postgres text
    expect(istDayKey(null)).toBe("");
    expect(istDayKey("not a date")).toBe("");
  });

  it("labels today, yesterday, this year and earlier years", () => {
    expect(dayLabel("2026-12-03", NOW)).toBe("Today");
    expect(dayLabel("2026-12-02", NOW)).toBe("Yesterday");
    expect(dayLabel("2026-11-28", NOW)).toBe("28 Nov");
    expect(dayLabel("2025-11-28", NOW)).toBe("28 Nov 2025");
    expect(dayLabel("", NOW)).toBe("Earlier");
  });

  it("groups newest day first, keeps order inside a day, undated last", () => {
    const rows = [
      { id: "a", createdAt: "2026-12-03T03:00:00.000Z" },
      { id: "x", createdAt: null },
      { id: "b", createdAt: "2026-12-02T19:00:00.000Z" }, // 3 Dec 00:30 IST
      { id: "c", createdAt: "2026-12-02T10:00:00.000Z" },
      { id: "d", createdAt: "2026-11-01T10:00:00.000Z" },
    ];
    const g = groupByDay(rows, NOW);
    expect(g.map((x) => x.label)).toEqual(["Today", "Yesterday", "1 Nov", "Earlier"]);
    expect(g[0].items.map((r) => r.id)).toEqual(["a", "b"]);
    expect(g[1].items.map((r) => r.id)).toEqual(["c"]);
    expect(g[3].items.map((r) => r.id)).toEqual(["x"]);
  });
});
