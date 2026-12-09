import { normalizeRiskTemplate } from "../template-normalize";
import { scoreAnswersAgainst, templateRange } from "../rules";

describe("normalizeRiskTemplate", () => {
  test("refuses nothing / not an object", () => {
    expect(normalizeRiskTemplate(null)).toBeNull();
    expect(normalizeRiskTemplate("x")).toBeNull();
  });

  test("drops questions without options and reads text scores as numbers", () => {
    const t = normalizeRiskTemplate({
      name: "Firm",
      questions: [
        { key: "age", label: "Age", options: [{ value: "a", label: "Young", score: "5" }, { value: "b", label: "Old", score: 1 }] },
        { key: "empty", label: "No options" },
        { label: "No key", options: [{ value: "x", score: 1 }] },
        null,
      ],
      bands: [{ id: "low", label: "Low", minScore: "0", maxScore: "3" }, { id: "high", label: "High", minScore: 4 }],
    })!;
    expect(t.questions.map((q) => q.key)).toEqual(["age"]);
    expect(t.questions[0].options[0].score).toBe(5);
    expect(templateRange(t)).toEqual({ min: 1, max: 5 });
    const scored = scoreAnswersAgainst(t, { age: "a" });
    expect(scored.total).toBe(5);
    expect(scored.band.label).toBe("High");
  });

  test("a template with no bands or questions still scores without throwing", () => {
    const t = normalizeRiskTemplate({ questions: "nope", bands: {} })!;
    expect(t.questions).toEqual([]);
    expect(scoreAnswersAgainst(t, {}).total).toBe(0);
    expect(t.reviewIntervalDays).toBe(365);
  });
});
