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

  it("gives every question four distinct options and four point values from 1 to 4", () => {
    for (const q of QUESTIONS) {
      expect(q.title.trim()).not.toBe("");
      expect(q.prompt.trim()).not.toBe("");
      expect(q.options).toHaveLength(4);
      expect(new Set(q.options).size).toBe(4);
      expect([...q.points].sort()).toEqual([1, 2, 3, 4]);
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
    expect(QUESTIONS[19].title).toBe("The SIP Health Check");
    expect(QUESTIONS[19].prompt).toBe("How do you track the volume of your “Live SIPs” versus missed or rejected SIP mandates each month?");
    expect(QUESTIONS[19].options[3]).toBe("We run a dedicated monthly SIP Reconciliation block (Live, Step-Up, Ceased).");
  });
});

describe("Diagnostic Level 1: scoring", () => {
  const worstIdx = (i: number) => QUESTIONS[i].points.indexOf(1);
  const bestIdx = (i: number) => QUESTIONS[i].points.indexOf(4);

  it("scores 100% fully automated when every answer is the best one, 0% when every answer is the worst", () => {
    const hi = scoreDiagnostic(all(bestIdx));
    const lo = scoreDiagnostic(all(worstIdx));
    expect(hi.max).toBe(80);
    expect(hi.points).toBe(80);
    expect(hi.pct).toBe(100);
    expect(hi.band).toBe("automatic");
    expect(lo.points).toBe(20);
    expect(lo.pct).toBe(0);
    expect(lo.band).toBe("memory");
    expect(hi.byParam.map((p) => `${p.points}/${p.max}`)).toEqual(["28/28", "28/28", "24/24"]);
    expect(hi.complete).toBe(true);
  });

  it("matches the sample result the firm sent: 25 of 28 points is 86% automated, and 92% overall at 75 of 80", () => {
    // Part 02 with the best answer everywhere except Q14 answered A: 4 x 6 + 1 = 25 of 28.
    const a = all(bestIdx);
    a[13] = 0;
    const r = scoreDiagnostic(a);
    expect(r.byParam[1].points).toBe(25);
    expect(r.byParam[1].pct).toBe(86);
    expect(r.byParam[0].pct).toBe(100);
    // The overall figure counts the points above the minimum over all 20 scenarios: 55 / 60 is 92%.
    const b = all(bestIdx);
    b[13] = 0;
    b[14] = 1; // Q15 B = 2 points: 28 + 25 + 22 = 75 of 80
    const t = scoreDiagnostic(b);
    expect(t.points).toBe(75);
    expect(t.pct).toBe(92);
    expect(t.band).toBe("automatic");
  });

  it("treats the key-person question differently: a team that runs without you is best, 'only me' is not", () => {
    const q = QUESTIONS[10]; // Q11
    expect(q.points[2]).toBe(4); // C
    expect(q.points[3]).toBeLessThan(q.points[2]); // D, clients only speak to me
    expect(q.points[0]).toBe(1); // A, complete chaos
  });

  it("in every other question D is the best answer", () => {
    for (const q of QUESTIONS) {
      if (q.n === 11) continue;
      expect(q.points[3]).toBe(4);
    }
  });

  it("works the parts out separately", () => {
    // Best answers in part 01 only.
    const a = all((i) => (QUESTIONS[i].param === "cms" ? bestIdx(i) : worstIdx(i)));
    const r = scoreDiagnostic(a);
    expect(r.byParam.map((p) => p.pct)).toEqual([100, 0, 0]);
    expect(r.points).toBe(28 + 7 + 6);
    expect(r.pct).toBe(35); // 21 of the 60 points that can be added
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

  it("lists the scenarios answered with 1 or 2 points as the weak spots, in order and grouped by part", () => {
    const a = all(bestIdx);
    a[0] = 0; // Q1 option A
    a[4] = 1; // Q5 option B
    a[13] = 0; // Q14 option A
    const r = scoreDiagnostic(a);
    expect(r.weakSpots.map((w) => w.q.n)).toEqual([1, 5, 14]);
    expect(r.weakSpots.map((w) => OPTION_LETTERS[w.chosen])).toEqual(["A", "B", "A"]);
    expect(r.weakByParam.map((g) => [g.param.key, g.spots.map((w) => w.q.n)])).toEqual([["cms", [1, 5]], ["tms", [14]]]);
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
  const best = all((i) => QUESTIONS[i].points.indexOf(4));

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
    expect(p.blocks.filter((b) => b.type === "stat")).toHaveLength(1);
    expect(p.blocks[0]).toMatchObject({ label: "Overall", value: "100%  Fully automated" });
    const table = p.blocks.find((b) => b.type === "table");
    expect(table).toMatchObject({
      head: ["System", "% automated", "Points"],
      rows: [
        ["Client Management System", "100%", "28 / 28"],
        ["Task Management System", "100%", "28 / 28"],
        ["Business Data Evaluation System", "100%", "24 / 24"],
        ["All three", "100%", "80 / 80"],
      ],
    });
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
    expect(t).toContain("Overall: 100% automated (Fully automated), 80 / 80 points");
    expect(t).toContain("Client Management System: 100% automated (Fully automated), 28 / 28 points");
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
