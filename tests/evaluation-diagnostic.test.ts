import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import {
  BAND_CUTS, OPTION_LETTERS, QUESTIONS, TOTAL_QUESTIONS,
  bandOf, blankAnswers, cleanAnswers, positionInParam, questionsOf, scoreDiagnostic,
  type Answers,
} from "@/lib/evaluation/diagnostic";
import { diagnosticBlankPayload, diagnosticFilledPayload, diagnosticSummary } from "@/lib/evaluation/pdf-blocks";
import { renderCalcPdf } from "@/lib/calculators/calc-pdf";

const all = (pick: (qIndex: number) => number): Answers => QUESTIONS.map((_, i) => pick(i));

describe("Diagnostic Level 1: the questions", () => {
  it("has 20 scenarios split 7 / 7 / 6 over the three parts, in order", () => {
    expect(TOTAL_QUESTIONS).toBe(20);
    expect(questionsOf("cms")).toHaveLength(7);
    expect(questionsOf("tms")).toHaveLength(7);
    expect(questionsOf("bdes")).toHaveLength(6);
    expect(QUESTIONS.map((q) => q.n)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    // The parts run one after the other: 01 first, then 02, then 03.
    expect(QUESTIONS.map((q) => q.param)).toEqual([
      ...Array(7).fill("cms"), ...Array(7).fill("tms"), ...Array(6).fill("bdes"),
    ]);
  });

  it("gives every question four distinct options and four point values from 0 to 3", () => {
    for (const q of QUESTIONS) {
      expect(q.title.trim()).not.toBe("");
      expect(q.prompt.trim()).not.toBe("");
      expect(q.options).toHaveLength(4);
      expect(new Set(q.options).size).toBe(4);
      expect([...q.points].sort()).toEqual([0, 1, 2, 3]);
    }
  });

  it("reports a question's place inside its own part", () => {
    expect(positionInParam(QUESTIONS[0])).toEqual({ at: 1, of: 7 });
    expect(positionInParam(QUESTIONS[7])).toEqual({ at: 1, of: 7 });
    expect(positionInParam(QUESTIONS[19])).toEqual({ at: 6, of: 6 });
  });

  it("matches the wording of the screens it was copied from", () => {
    expect(QUESTIONS[0].title).toBe("The “Call Me Later” Blackhole");
    expect(QUESTIONS[0].options[3]).toBe("The prospect enters my LMS automated drip sequence and flags me exactly when to call them back.");
    expect(QUESTIONS[10].title).toBe("The Key Person Dependency");
    expect(QUESTIONS[18].title).toBe("The Plan vs. Actual Gap");
  });
});

describe("Diagnostic Level 1: scoring", () => {
  it("scores 100% automatic when every answer is the best one, 0% when every answer is the worst", () => {
    const best = all((i) => QUESTIONS[i].points.indexOf(3));
    const worst = all((i) => QUESTIONS[i].points.indexOf(0));
    const hi = scoreDiagnostic(best);
    const lo = scoreDiagnostic(worst);
    expect(hi.max).toBe(60);
    expect(hi.pct).toBe(100);
    expect(hi.band).toBe("automatic");
    expect(lo.pct).toBe(0);
    expect(lo.band).toBe("memory");
    expect(hi.byParam.every((p) => p.pct === 100)).toBe(true);
    expect(hi.complete).toBe(true);
  });

  it("treats the key-person question differently: a team that runs without you is best, 'only me' is not", () => {
    const q = QUESTIONS[10]; // Q11
    expect(q.points[2]).toBe(3); // C
    expect(q.points[3]).toBeLessThan(q.points[2]); // D, clients only speak to me
    expect(q.points[0]).toBe(0); // A, complete chaos
  });

  it("in every other question D is the best answer", () => {
    for (const q of QUESTIONS) {
      if (q.n === 11) continue;
      expect(q.points[3]).toBe(3);
    }
  });

  it("works the parts out separately", () => {
    // Best answers in part 01 only.
    const a = all((i) => (QUESTIONS[i].param === "cms" ? QUESTIONS[i].points.indexOf(3) : QUESTIONS[i].points.indexOf(0)));
    const r = scoreDiagnostic(a);
    expect(r.byParam.map((p) => p.pct)).toEqual([100, 0, 0]);
    expect(r.points).toBe(21);
    expect(r.pct).toBe(35); // 21 of 60
    expect(r.band).toBe("memory");
  });

  it("uses the band cut-offs 75 and 40", () => {
    expect(BAND_CUTS).toEqual({ automatic: 75, partial: 40 });
    expect(bandOf(100)).toBe("automatic");
    expect(bandOf(75)).toBe("automatic");
    expect(bandOf(74)).toBe("partial");
    expect(bandOf(40)).toBe("partial");
    expect(bandOf(39)).toBe("memory");
    expect(bandOf(0)).toBe("memory");
  });

  it("lists the scenarios answered with 0 or 1 point as the weak spots, in order", () => {
    const a = all((i) => QUESTIONS[i].points.indexOf(3));
    a[0] = 0; // Q1 option A
    a[4] = 1; // Q5 option B
    const r = scoreDiagnostic(a);
    expect(r.weakSpots.map((w) => w.q.n)).toEqual([1, 5]);
    expect(r.weakSpots.map((w) => OPTION_LETTERS[w.chosen])).toEqual(["A", "B"]);
  });

  it("is not complete, and says how far you got, until every scenario is answered", () => {
    const a = blankAnswers();
    a[0] = 3;
    a[1] = 3;
    const r = scoreDiagnostic(a);
    expect(r.complete).toBe(false);
    expect(r.answered).toBe(2);
    expect(r.byParam[0].answered).toBe(2);
    expect(diagnosticFilledPayload(a, { name: "", firm: "" })).toBeNull();
    expect(diagnosticSummary(a, { name: "", firm: "" })).toBeNull();
  });

  it("keeps only a well-formed list from storage", () => {
    expect(cleanAnswers(null)).toEqual(blankAnswers());
    expect(cleanAnswers("x")).toEqual(blankAnswers());
    const dirty = cleanAnswers([0, 1, 2, 3, 4, -1, 1.5, "2", null, ...Array(30).fill(3)]);
    expect(dirty).toHaveLength(20);
    expect(dirty.slice(0, 10)).toEqual([0, 1, 2, 3, null, null, null, null, null, 3]);
  });
});

describe("Diagnostic Level 1: the PDF", () => {
  const best = all((i) => QUESTIONS[i].points.indexOf(3));

  it("the blank copy lists all 20 scenarios with nothing ticked and no score", () => {
    const p = diagnosticBlankPayload();
    const qs = p.blocks.filter((b) => b.type === "question");
    expect(qs).toHaveLength(20);
    expect(qs.every((b) => b.type === "question" && (b.chosen ?? null) === null && b.options.length === 4)).toBe(true);
    expect(p.blocks.some((b) => b.type === "stat")).toBe(false);
    expect(p.blocks.filter((b) => b.type === "section")).toHaveLength(3);
  });

  it("the filled copy ticks the chosen option and leads with the result", () => {
    const p = diagnosticFilledPayload(best, { name: "Nikhil", firm: "We Care" })!;
    expect(p.blocks[0]).toMatchObject({ type: "stat", label: "Overall" });
    const stats = p.blocks.filter((b) => b.type === "stat");
    expect(stats).toHaveLength(4); // overall + three parts
    expect(stats[0]).toMatchObject({ label: "Overall", value: "100%  Automatic" });
    const qs = p.blocks.filter((b) => b.type === "question");
    expect(qs.map((b) => (b.type === "question" ? b.chosen : null))).toEqual(best);
    expect(p.inputs).toEqual([
      { group: "Taken by", label: "Name", value: "Nikhil" },
      { group: "Taken by", label: "Practice / firm", value: "We Care" },
    ]);
  });

  it("the summary names the band for each part", () => {
    const t = diagnosticSummary(best, { name: "Nikhil", firm: "We Care" })!;
    expect(t).toContain("Diagnostic Level 1: Nikhil, We Care");
    expect(t).toContain("Overall: 100% (Automatic)");
    expect(t).toContain("Client Management System: 100% (Automatic)");
    expect(t).toContain("Nothing depends only on memory.");
  });

  it("both copies draw through the real renderer into a PDF that runs over several pages", async () => {
    const common = { firmName: "Test Firm", arn: "ARN-123456", preparedBy: "Owner", primaryHex: "#0e2557", generatedAt: "12 Dec 2026" };
    for (const payload of [diagnosticBlankPayload(), diagnosticFilledPayload(best, { name: "Nikhil", firm: "We Care" })!]) {
      const buf = await renderCalcPdf({
        ...common, clientName: "Nikhil", calcName: payload.calcName, inputs: payload.inputs,
        blocks: payload.blocks, labels: payload.labels ?? null,
      });
      expect(buf.subarray(0, 5).toString()).toBe("%PDF-");
      const doc = await PDFDocument.load(buf);
      expect(doc.getPageCount()).toBeGreaterThanOrEqual(4);
      expect(doc.getPageCount()).toBeLessThan(14);
    }
  });
});
