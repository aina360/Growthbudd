/**
 * AINA Academy helpers: the lesson text's one inline mark, the watch counter
 * (only real play counts), lesson lookup, and the More menu entry.
 */

jest.mock("../../../lib/download", () => ({ downloadAndShare: jest.fn() }));
jest.mock("../../../api/client", () => ({ api: { get: jest.fn(), post: jest.fn() } }));

import { findLesson, richParts, trackMinutes, watchedDelta, type AcademyCatalog, type LessonDto, type TrackDto } from "../api";
import { MENU } from "../../../navigation/menu";

const lesson = (slug: string, minutes = 5): LessonDto => ({
  key: `start-here.${slug}`, slug, title: slug, minutes, hook: "", what: "", why: [], example: { title: "", body: [] },
  scenarios: [], steps: [], mistakes: [], openIn: null, terms: [], video: null, quiz: [],
});
const track: TrackDto = {
  key: "start-here", title: "Start here", audience: "Everyone", summary: "", icon: "Compass", forYou: true, upcoming: [],
  stats: { total: 2, passed: 0, started: false, done: false, nextSlug: "a" },
  lessons: [lesson("a", 4), lesson("b", 6)],
};
const cat: AcademyCatalog = { passPct: 70, resume: null, tracks: [track], progress: {}, certificates: [] };

describe("academy", () => {
  it("draws **bold** and leaves the rest as typed", () => {
    expect(richParts("Open **Leads**, then **Add**.")).toEqual([
      { text: "Open ", bold: false },
      { text: "Leads", bold: true },
      { text: ", then ", bold: false },
      { text: "Add", bold: true },
      { text: ".", bold: false },
    ]);
    expect(richParts("no marks")).toEqual([{ text: "no marks", bold: false }]);
  });

  it("counts only seconds actually played", () => {
    expect(watchedDelta(10, 11)).toBe(1);
    expect(watchedDelta(10, 40)).toBe(0); // a scrub forward
    expect(watchedDelta(40, 10)).toBe(0); // a jump back
  });

  it("finds a lesson and its neighbours", () => {
    const f = findLesson(cat, "start-here", "b")!;
    expect(f.index).toBe(1);
    expect(f.prev?.slug).toBe("a");
    expect(f.next).toBeNull();
    expect(findLesson(cat, "start-here", "zz")).toBeNull();
    expect(findLesson(undefined, "start-here", "a")).toBeNull();
    expect(trackMinutes(track)).toBe(10);
  });

  it("is in More for everyone, next to My pay", () => {
    const items = MENU.flatMap((g) => g.items);
    const academy = items.find((i) => i.key === "academy");
    const pay = items.find((i) => i.key === "my-pay");
    expect(academy?.route).toBe("/m/academy");
    expect(pay?.route).toBe("/m/my-pay");
    expect(academy?.anyCap).toBeUndefined();
    expect(pay?.anyCap).toBeUndefined();
  });
});
