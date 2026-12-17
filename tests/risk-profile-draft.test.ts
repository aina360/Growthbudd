/** "Save draft" on a risk profile: what comes back when it is resumed. */

import { describe, expect, it } from "vitest";
import { answersThatStillFit, resumeStep } from "@/lib/risk-profile/draft-core";

const questions = [
  { key: "age", options: [{ value: "young" }, { value: "old" }] },
  { key: "horizon", options: [{ value: "short" }, { value: "long" }] },
];

describe("resuming a saved draft", () => {
  it("reopens at the sign-off when every question is still answered", () => {
    const answers = answersThatStillFit(questions, { age: "old", horizon: "long" });
    expect(answers).toEqual({ age: "old", horizon: "long" });
    expect(resumeStep(questions, answers)).toBe(questions.length);
  });

  it("drops an answer or question the firm has since removed, and reopens there", () => {
    const answers = answersThatStillFit(questions, { age: "old", horizon: "medium", gone: "x" });
    expect(answers).toEqual({ age: "old" });
    expect(resumeStep(questions, answers)).toBe(1);
  });
});
