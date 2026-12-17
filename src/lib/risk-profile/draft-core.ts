/**
 * A saved, unsigned risk questionnaire ("Save draft"). Pure: shared by the
 * wizard and the server.
 */

export type RiskDraftView = {
  answers: Record<string, string>;
  age: number | null;
  remarks: string;
  savedAt: string;
  savedBy: string | null;
};

type Question = { key: string; options: Array<{ value: string }> };

/** The saved answers the questionnaire still offers: the firm may have edited it since. */
export function answersThatStillFit(questions: Question[], saved: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const q of questions) {
    const v = saved[q.key];
    if (v && q.options.some((o) => o.value === v)) out[q.key] = v;
  }
  return out;
}

/** Where to reopen: the first question without an answer, else the review step (questions.length). */
export function resumeStep(questions: Question[], answers: Record<string, string>): number {
  const i = questions.findIndex((q) => !answers[q.key]);
  return i < 0 ? questions.length : i;
}
