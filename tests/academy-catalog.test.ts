import { describe, expect, it } from "vitest";
import { ALL_LESSON_KEYS, getLessonByKey, gradeQuiz, isForRoles, publicQuiz, TRACKS } from "@/lib/academy/catalog";

describe("AINA Academy catalog", () => {
  it("has unique track keys and lesson keys", () => {
    const tracks = TRACKS.map((t) => t.key);
    expect(new Set(tracks).size).toBe(tracks.length);
    expect(new Set(ALL_LESSON_KEYS).size).toBe(ALL_LESSON_KEYS.length);
  });

  it("gives every lesson the full anatomy and a valid quiz", () => {
    for (const t of TRACKS) {
      for (const l of t.lessons) {
        const at = `${t.key}.${l.slug}`;
        expect(l.slug, at).toMatch(/^[a-z0-9-]+$/);
        expect(l.why.length, at).toBeGreaterThanOrEqual(2);
        expect(l.example.body.length, at).toBeGreaterThan(0);
        expect(l.scenarios.length, at).toBeGreaterThanOrEqual(2);
        expect(l.steps.length, at).toBeGreaterThanOrEqual(3);
        expect(l.mistakes.length, at).toBeGreaterThan(0);
        expect(l.quiz.length, at).toBeGreaterThanOrEqual(3);
        for (const q of l.quiz) {
          expect(q.answer, `${at}: ${q.q}`).toBeGreaterThanOrEqual(0);
          expect(q.answer, `${at}: ${q.q}`).toBeLessThan(q.options.length);
          expect(q.why.length, at).toBeGreaterThan(10);
        }
        expect(l.terms?.length ?? 0, `${at} needs key terms`).toBeGreaterThan(0);
        if (l.openIn) expect(l.openIn.href, at).toMatch(/^\/dashboard(\/|$)/);
      }
    }
  });

  it("never sends answers to the browser", () => {
    const l = getLessonByKey("start-here.tasks")!.lesson;
    const pub = publicQuiz(l.quiz);
    expect(JSON.stringify(pub)).not.toContain('"answer"');
    expect(JSON.stringify(pub)).not.toContain('"why"');
  });

  it("grades a quiz, counting missing answers as wrong", () => {
    const quiz = getLessonByKey("start-here.tasks")!.lesson.quiz;
    const right = quiz.map((q) => q.answer);
    expect(gradeQuiz(quiz, right).pct).toBe(100);
    const oneMissing = [...right.slice(0, -1), null];
    expect(gradeQuiz(quiz, oneMissing).pct).toBe(Math.round(((quiz.length - 1) / quiz.length) * 100));
    expect(gradeQuiz(quiz, []).pct).toBe(0);
  });

  it("resolves lesson keys and role targeting", () => {
    expect(getLessonByKey("run-your-business.six-numbers")?.index).toBe(0);
    expect(getLessonByKey("nope.x")).toBeUndefined();
    expect(getLessonByKey("start-here")).toBeUndefined();
    const owner = TRACKS.find((t) => t.key === "run-your-business")!;
    expect(isForRoles(owner, ["owner"])).toBe(true);
    expect(isForRoles(owner, ["rm"])).toBe(false);
    expect(isForRoles(TRACKS[0], ["rm"])).toBe(true);
  });
});
