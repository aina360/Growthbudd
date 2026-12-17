/**
 * Timeline popups (tasks, opportunities, clients): one entry for what one person
 * changed in one minute, under the day, in India time.
 */
import { describe, expect, it } from "vitest";
import { groupByDayAndPerson } from "@/lib/timeline/group";

const item = (key: string, at: string, actor: string) => ({ key, at, actor });
const shape = (items: ReturnType<typeof item>[]) =>
  groupByDayAndPerson(items).map((d) => ({ day: d.day, entries: d.groups.map((g) => `${g.time} ${g.actor}: ${g.items.map((i) => i.key).join(" ")}`) }));

describe("timeline grouping", () => {
  it("puts one person's changes of one minute in one entry", () => {
    // 08:26 UTC is 1:56 PM in India; the second write of a save lands a moment later.
    expect(shape([
      item("a", "2026-12-17T08:26:41.900Z", "Aditya"),
      item("b", "2026-12-17T08:26:41.900Z", "Aditya"),
      item("c", "2026-12-17T08:26:05.000Z", "Aditya"),
      item("d", "2026-12-17T08:25:59.000Z", "Aditya"),
    ])).toEqual([{ day: "17 Dec 2026", entries: ["01:56 PM Aditya: a b c", "01:55 PM Aditya: d"] }]);
  });

  it("keeps another person's changes of the same minute apart", () => {
    expect(shape([
      item("a", "2026-12-17T08:26:50.000Z", "Aditya"),
      item("b", "2026-12-17T08:26:30.000Z", "Priya"),
      item("c", "2026-12-17T08:26:10.000Z", "Aditya"),
    ])).toEqual([{ day: "17 Dec 2026", entries: ["01:56 PM Aditya: a c", "01:56 PM Priya: b"] }]);
  });

  it("never joins the same clock time on two days", () => {
    expect(shape([
      item("a", "2026-12-17T08:26:00.000Z", "Aditya"),
      item("b", "2026-12-16T08:26:00.000Z", "Aditya"),
    ])).toEqual([
      { day: "17 Dec 2026", entries: ["01:56 PM Aditya: a"] },
      { day: "16 Dec 2026", entries: ["01:56 PM Aditya: b"] },
    ]);
  });
});
