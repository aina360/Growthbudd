/**
 * A firm's own risk questionnaire, made safe to render and score. The CRM lets
 * each firm edit its questions (Settings → Risk questionnaire), so the stored
 * template can carry a question with no options, a score typed as text ("3"),
 * or a band with missing limits. Scored as stored, "3" + "2" is "32" and an
 * empty option list gives an Infinity range; rendered, a missing list throws.
 */

import type { RiskTemplate, RiskTemplateBand, RiskTemplateOption, RiskTemplateQuestion } from "./rules";

const str = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
const num = (v: unknown, d: number) => { const n = Number(v); return v != null && v !== "" && Number.isFinite(n) ? n : d; };

export function normalizeRiskTemplate(raw: unknown): RiskTemplate | null {
  if (!raw || typeof raw !== "object") return null;
  const t = raw as Record<string, any>;
  const questions: RiskTemplateQuestion[] = (Array.isArray(t.questions) ? t.questions : [])
    .filter((q: any) => q && typeof q === "object" && str(q.key))
    .map((q: any) => {
      const options: RiskTemplateOption[] = (Array.isArray(q.options) ? q.options : [])
        .filter((o: any) => o && typeof o === "object" && str(o.value))
        .map((o: any) => ({ value: str(o.value), label: str(o.label) || str(o.value), score: num(o.score, 0) }));
      return { ...q, key: str(q.key), label: str(q.label) || str(q.key), type: "single" as const, options };
    })
    .filter((q: RiskTemplateQuestion) => q.options.length > 0);
  const bands: RiskTemplateBand[] = (Array.isArray(t.bands) ? t.bands : [])
    .filter((b: any) => b && typeof b === "object")
    .map((b: any, i: number) => ({
      ...b,
      id: str(b.id) || `band-${i}`,
      label: str(b.label) || str(b.id) || "—",
      minScore: num(b.minScore, -Infinity),
      maxScore: num(b.maxScore, Infinity),
    }));
  return {
    ...(t as RiskTemplate),
    name: str(t.name) || "Risk questionnaire",
    questions,
    bands,
    reviewIntervalDays: num(t.reviewIntervalDays, 365),
  };
}
