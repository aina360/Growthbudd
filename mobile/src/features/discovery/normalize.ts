/**
 * The fact-find as the editor can safely read it. `discoveries.data` is jsonb
 * written by three hands — the RM's form, the client's public wizard and the
 * record prefill — so an older or odd row can hold an object where a list
 * belongs, a null row inside a list, or a non-text tag. calc.ts is a verbatim
 * copy of the CRM's engine and expects the right shapes; this puts them right
 * at the boundary instead (a .reduce on an object takes the screen down).
 * Values inside rows are left as they are — calc reads "" / strings / numbers.
 */

import type { DiscoveryData, RecordedRisk } from "./calc";

const LISTS = ["income", "assets", "liabilities", "lifeInsurance", "healthInsurance", "goals"] as const;
const MAPS = ["identification", "expenses", "surplusInputs", "riskProfile", "assessment"] as const;

const isObj = (v: unknown): v is Record<string, any> => v != null && typeof v === "object" && !Array.isArray(v);

function recordedRisk(v: unknown): RecordedRisk | undefined {
  if (!isObj(v) || typeof v.category !== "string" || !v.category) return undefined;
  const score = Number(v.score);
  return {
    category: v.category,
    score: v.score != null && v.score !== "" && Number.isFinite(score) ? score : null,
    date: typeof v.date === "string" && v.date ? v.date : null,
    provisional: v.provisional === true,
    responseId: typeof v.responseId === "string" ? v.responseId : null,
  };
}

export function normalizeDiscoveryData(raw: unknown): DiscoveryData {
  const d: Record<string, any> = isObj(raw) ? { ...raw } : {};
  for (const k of LISTS) {
    if (d[k] === undefined) continue;
    d[k] = Array.isArray(d[k]) ? d[k].filter(isObj) : [];
  }
  for (const k of MAPS) {
    if (d[k] === undefined) continue;
    d[k] = isObj(d[k]) ? d[k] : {};
  }
  if (d.riskProfile) {
    // Answers are option keys; anything else is no answer.
    d.riskProfile = Object.fromEntries(Object.entries(d.riskProfile).filter(([, v]) => typeof v === "string"));
  }
  if (d.recordedRisk !== undefined) {
    const r = recordedRisk(d.recordedRisk);
    if (r) d.recordedRisk = r; else delete d.recordedRisk;
  }
  if (d.prefilledFromRecord !== undefined) {
    d.prefilledFromRecord = Array.isArray(d.prefilledFromRecord) ? d.prefilledFromRecord.filter((x: unknown) => typeof x === "string") : [];
  }
  if (d.recommendations !== undefined && !Array.isArray(d.recommendations)) d.recommendations = [];
  if (d.existingSipMonthly !== undefined) {
    const n = Number(d.existingSipMonthly);
    if (Number.isFinite(n)) d.existingSipMonthly = n; else delete d.existingSipMonthly;
  }
  return d as DiscoveryData;
}
