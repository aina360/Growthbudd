import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import {
  BAND_LABEL, bandOf, blankAnswers, cleanAnswers, positionInParam, questionsOf, scoreDiagnostic, type Answers,
} from "@/lib/evaluation/diagnostic";
import { QUESTIONS_L2 as QS } from "@/lib/evaluation/diagnostic-level2";
import {
  diagnosticBlankPayload, diagnosticFilledPayload, diagnosticSummary, questionsFor,
} from "@/lib/evaluation/pdf-blocks";
import { renderCalcPdf } from "@/lib/calculators/calc-pdf";

const best: Answers = QS.map((q) => q.points.indexOf(Math.max(...q.points)));
const worst: Answers = QS.map((q) => q.points.indexOf(1));

describe("Diagnostic Level 2: the questions", () => {
  it("has 60 scenarios, 20 in each part, numbered in order", () => {
    expect(QS).toHaveLength(60);
    expect(QS.map((q) => q.n)).toEqual(Array.from({ length: 60 }, (_, i) => i + 1));
    expect(questionsOf("cms", QS)).toHaveLength(20);
    expect(questionsOf("tms", QS)).toHaveLength(20);
    expect(questionsOf("bdes", QS)).toHaveLength(20);
    expect(QS.map((q) => q.param)).toEqual([
      ...Array(20).fill("cms"), ...Array(20).fill("tms"), ...Array(20).fill("bdes"),
    ]);
  });

  it("gives every question four distinct options and the points 1 to 4 once each, or three of them for a scenario with a tie", () => {
    for (const q of QS) {
      expect(q.title.trim()).not.toBe("");
      expect(q.prompt.trim()).not.toBe("");
      expect(new Set(q.options).size).toBe(4);
      expect(q.points).toHaveLength(4);
      for (const p of q.points) expect([1, 2, 3, 4]).toContain(p);
      // Every scenario has a worst answer (1) a person can pick.
      expect(q.points).toContain(1);
    }
    // Only "The Missing Metric" has no 4: each of its first three options names one thing still missing.
    expect(QS.filter((q) => !q.points.includes(4)).map((q) => q.title)).toEqual(["The Missing Metric"]);
  });

  it("has no repeated scenario title inside a part", () => {
    for (const k of ["cms", "tms", "bdes"] as const) {
      const titles = questionsOf(k, QS).map((q) => q.title);
      expect(new Set(titles).size).toBe(titles.length);
    }
  });

  it("reads Q41 and Q60 as the first and last of the business-data part", () => {
    expect(QS[40].title).toBe("The Pulse Check");
    expect(QS[58].title).toBe("The SIP Health Check");
    expect(QS[59].title).toBe("The Expansion Compass");
    expect(positionInParam(QS[40], QS)).toEqual({ at: 1, of: 20 });
    expect(positionInParam(QS[59], QS)).toEqual({ at: 20, of: 20 });
  });

  it("covers the Level 1 scenarios too, word for word in the titles", () => {
    const l2 = new Set(QS.map((q) => q.title));
    for (const q of questionsFor(1)) expect(l2.has(q.title)).toBe(true);
  });
});

describe("Diagnostic Level 2: scoring", () => {
  it("scores the best answers 100% and the worst 0%, with 80 points a part at most", () => {
    const top = scoreDiagnostic(best, QS);
    expect(top.complete).toBe(true);
    expect(top.total).toBe(60);
    expect(top.max).toBe(240);
    expect(top.points).toBe(240 - 1); // "The Missing Metric" tops out at 3
    expect(top.byParam.map((p) => p.max)).toEqual([80, 80, 80]);
    expect(top.pct).toBeGreaterThanOrEqual(99);
    const low = scoreDiagnostic(worst, QS);
    expect(low.pct).toBe(0);
    expect(low.points).toBe(60);
    expect(low.band).toBe("memory");
    expect(low.weakSpots).toHaveLength(60);
  });

  it("works out each part from its own twenty answers", () => {
    // Best in the client part, worst in the other two.
    const mixed = QS.map((q, i) => (i < 20 ? q.points.indexOf(Math.max(...q.points)) : q.points.indexOf(1)));
    const r = scoreDiagnostic(mixed, QS);
    expect(r.byParam.map((p) => p.pct)).toEqual([100, 0, 0]);
    expect(r.byParam.map((p) => p.points)).toEqual([80, 20, 20]);
    expect(r.pct).toBe(33);
    expect(r.band).toBe("memory");
    expect(r.weakByParam.map((g) => g.param.key)).toEqual(["tms", "bdes"]);
  });

  it("counts only what was answered, and is not complete until all 60 are", () => {
    const a = blankAnswers(QS);
    a[0] = 3;
    const r = scoreDiagnostic(a, QS);
    expect(r.complete).toBe(false);
    expect(r.answered).toBe(1);
    expect(r.points).toBe(4);
  });

  it("keeps the same cut-offs as Level 1", () => {
    expect([bandOf(75), bandOf(74), bandOf(40), bandOf(39)]).toEqual(["automatic", "partial", "partial", "memory"]);
    expect(BAND_LABEL[scoreDiagnostic(best, QS).band]).toBe("Fully automated");
  });

  it("pins a hand-worked case: the best answer everywhere except the second-best on the first 12", () => {
    // Above the minimum, the best answers give 179 of 180 ("The Missing Metric" tops out at 3, not 4).
    // The second-best on 12 scenarios is worth 1 point less each: 167 of 180 = 92.8%, which reads 93%.
    const a = best.map((v, i) => (i < 12 ? QS[i].points.indexOf(3) : v));
    const r = scoreDiagnostic(a, QS);
    expect(r.points - 60).toBe(167);
    expect(r.pct).toBe(93);
    expect(r.band).toBe("automatic");
  });

  it("drops a stored answer that is not a 0 to 3, and one saved for the wrong length", () => {
    const raw = [...best];
    raw[3] = 9;
    raw[4] = -1;
    const c = cleanAnswers(raw, QS);
    expect(c[3]).toBeNull();
    expect(c[4]).toBeNull();
    expect(cleanAnswers(best.slice(0, 20), QS).slice(20).every((v) => v === null)).toBe(true);
    expect(cleanAnswers("nope", QS)).toHaveLength(60);
  });
});

describe("Diagnostic Level 2: the PDF", () => {
  const who = { name: "Nikhil", firm: "We Care" };

  it("the blank copy carries all 60 scenarios, none ticked, and says Level 2", () => {
    const p = diagnosticBlankPayload(2);
    expect(p.calcName).toBe("Diagnostic Level 2");
    expect(p.labels?.title).toBe("Diagnostic Level 2 - Blank");
    const qs = p.blocks.filter((b) => b.type === "question");
    expect(qs).toHaveLength(60);
    expect(qs.every((b) => b.type === "question" && b.chosen === null && b.total === 60)).toBe(true);
  });

  it("the filled copy needs all 60 answers and ticks the chosen option", () => {
    expect(diagnosticFilledPayload(blankAnswers(QS), who, 2)).toBeNull();
    const p = diagnosticFilledPayload(best, who, 2)!;
    expect(p.labels?.title).toBe("Diagnostic Level 2 - Result");
    const qs = p.blocks.filter((b) => b.type === "question");
    expect(qs.map((b) => (b.type === "question" ? b.chosen : null))).toEqual(best);
  });

  it("the Level 1 copies are unchanged by the level argument", () => {
    expect(diagnosticBlankPayload().calcName).toBe("Diagnostic Level 1");
    expect(diagnosticBlankPayload(1).blocks.filter((b) => b.type === "question")).toHaveLength(20);
  });

  it("the summary names Level 2 and the 240-point total", () => {
    const t = diagnosticSummary(worst, who, 2)!;
    expect(t).toContain("Diagnostic Level 2: Nikhil, We Care");
    expect(t).toContain("Overall: 0% automated (Running on memory), 60 / 240 points");
    expect(t).toContain("Client Management System: 0% automated (Running on memory), 20 / 80 points");
  });

  it("both copies draw through the real renderer into a multi-page PDF", async () => {
    const common = { firmName: "Test Firm", arn: "ARN-123456", preparedBy: "Owner", primaryHex: "#0e2557", generatedAt: "12 Dec 2026" };
    for (const payload of [diagnosticBlankPayload(2), diagnosticFilledPayload(best, who, 2)!]) {
      const buf = await renderCalcPdf({
        ...common, clientName: "Nikhil", calcName: payload.calcName, inputs: payload.inputs,
        blocks: payload.blocks, labels: payload.labels ?? null,
      });
      expect(buf.subarray(0, 5).toString()).toBe("%PDF-");
      const doc = await PDFDocument.load(buf);
      expect(doc.getPageCount()).toBeGreaterThanOrEqual(10);
      expect(doc.getPageCount()).toBeLessThan(40);
    }
  }, 30000);
});
