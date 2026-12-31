/**
 * What each kind of claim records beyond the claim's own columns (flag
 * "insuranceClaimProcess"): the hospital stay, the injured employee, the marine
 * survey… One claim uses one form, taken from its policy and changeable on the
 * claim. All of it lives in insurance_claims.details, under the same keys the
 * claim form (../extra-fields.ts) and the old-CRM import write.
 */

import type { ExtraField } from "../extra-fields";
import { groupOfPolicyType } from "../claim-checklist";

const pick = (...labels: string[]): [string, string][] => labels.map((l) => [l, l]);
const money = (key: string, label: string): ExtraField => ({ key, label: `${label} (₹)`, type: "number" });
const date = (key: string, label: string): ExtraField => ({ key, label, type: "date" });
const text = (key: string, label: string, wide?: true): ExtraField => ({ key, label, ...(wide ? { wide } : {}) });
const choice = (key: string, label: string, ...options: string[]): ExtraField => ({ key, label, type: "select", options: pick(...options) });

export const CLAIM_FORMS = {
  health: "Health",
  motor: "Motor",
  wc: "Workmen's compensation",
  pa: "Personal accident",
  life: "Life / group term life",
  property: "Fire / property / engineering",
  marine: "Marine",
  liability: "Liability",
  other: "Other",
} as const;
export type ClaimForm = keyof typeof CLAIM_FORMS;
export const isClaimForm = (v: unknown): v is ClaimForm => typeof v === "string" && v in CLAIM_FORMS;

const HOSPITAL: ExtraField[] = [
  text("patientName", "Patient"),
  choice("relationship", "Relationship", "Self", "Spouse", "Son", "Daughter", "Father", "Mother", "Father-in-law", "Mother-in-law"),
  text("hospitalName", "Hospital"),
  text("hospitalAddress", "Hospital address", true),
  text("hospitalPhone", "Hospital phone"),
  text("hospitalEmail", "Hospital email"),
  text("doctorName", "Doctor"),
  text("diagnosis", "Diagnosis / reason for admission", true),
  text("roomCategory", "Room category"),
  text("tpa", "TPA"),
  date("expectedDischarge", "Expected discharge"),
  date("dischargeDate", "Discharge date"),
];
const SURVEY: ExtraField[] = [
  date("surveyDate", "Survey date"), text("surveyorName", "Surveyor"), date("reinspectionDate", "Reinspection date"), text("reinspectionReason", "Reinspection reason", true),
];
const DISABILITY = ["Death", "Permanent total", "Permanent partial", "Temporary total"];

const FORM_FIELDS: Record<ClaimForm, ExtraField[]> = {
  health: HOSPITAL,
  motor: [text("vehicleNo", "Vehicle no."), { ...choice("lossType", "Loss type", "Own damage", "Theft", "Third party", "Total loss"), own: true }, date("lossDate", "Date of loss"), text("lossPlace", "Place of loss"), text("hospitalName", "Garage"), money("estimatedLoss", "Repair estimate"), ...SURVEY, text("deliveryLocation", "Delivery location"), date("deliveryDate", "Delivery date")],
  wc: [text("employeeName", "Employee"), text("designation", "Designation"), money("monthlyWages", "Monthly wages"), { key: "age", label: "Age", type: "number" }, date("lossDate", "Date of accident"), text("injuryNature", "Nature of injury"), text("bodyPart", "Part of body"), choice("disabilityType", "Disability", ...DISABILITY), { key: "lossPct", label: "Loss of earning capacity (%)", type: "number" }, money("medicalExpenses", "Medical expenses")],
  pa: [text("employeeName", "Member"), text("designation", "Designation"), money("sumInsured", "Capital sum insured"), { key: "age", label: "Age", type: "number" }, date("lossDate", "Date of accident"), text("injuryNature", "Nature of injury"), choice("disabilityType", "Disability", ...DISABILITY), { key: "lossPct", label: "Disability scale (%)", type: "number" }, { key: "weeks", label: "Weeks off work", type: "number" }, money("medicalExpenses", "Medical expenses")],
  life: [text("employeeName", "Life insured"), { key: "age", label: "Age", type: "number" }, money("sumInsured", "Sum assured"), text("nominee", "Nominee"), date("lossDate", "Date of death"), choice("deathCause", "Cause of death", "Natural", "Illness", "Accidental"), choice("adbRider", "Accidental death rider", "No", "Yes")],
  property: [choice("peril", "Peril", "Fire", "Lightning", "Explosion", "Flood / inundation", "Storm / cyclone", "Earthquake", "Burglary / theft", "Riot and strike", "Impact damage", "Electrical / machinery breakdown"), date("lossDate", "Date of loss"), text("affectedAsset", "What was damaged"), text("lossCause", "Cause", true), money("estimatedLoss", "Estimated loss"), money("salvageValue", "Salvage value"), money("assessedAmount", "Assessed by the surveyor"), ...SURVEY],
  marine: [choice("lossType", "Loss type", "Total loss", "Partial loss", "General average", "Shortage / non-delivery", "Damage in transit"), date("lossDate", "Date of loss"), text("lossPlace", "Place of loss"), text("lossCause", "Cause", true), text("surveyRef", "Survey reference"), money("assessedAmount", "Assessed by the surveyor"), ...SURVEY, choice("currency", "Currency", "INR", "USD", "EUR", "GBP", "AED"), { key: "exchangeRate", label: "Exchange rate", type: "number" }, text("deliveryLocation", "Delivery location"), date("deliveryDate", "Delivery date")],
  liability: [text("claimantName", "Claimant (third party)"), text("claimNature", "Nature of the claim", true), date("lossDate", "Date of the incident"), money("estimatedLoss", "Amount alleged"), money("defenceCosts", "Defence costs"), money("assessedAmount", "Assessed / reserve")],
  other: [date("lossDate", "Date of loss"), text("lossCause", "Cause", true), money("estimatedLoss", "Estimated loss"), ...SURVEY],
};

/** On every claim. */
const COMMON: ExtraField[] = [
  text("claimTitle", "Claim title", true),
  choice("claimCategory", "Claim category", "Corporate", "Personal"),
  text("claimNo", "Claim no."),
  text("intimationNo", "Intimation no."),
  // Finer than the claim's own status, which the steps move.
  choice("recentStatus", "Stage", "Notified to insurer", "Surveyor appointed", "Survey done", "Under investigation", "Under assessment", "Under defence", "Reserved", "Consumer court", "Filed with commissioner", "Approved", "Settled", "Rejected"),
  money("approvedAmount", "Approved amount"),
  date("approvalDate", "Approved on"),
  money("deductionAmount", "Deduction"),
  choice("modeOfTransfer", "Paid by", "NEFT / RTGS", "Cheque", "UPI", "Cash", "Direct to hospital"),
  text("pendingDocuments", "Pending documents", true),
  text("requiredDocuments", "Documents asked for", true),
];
/** Times are kept as "HH:MM"; the one field that is a time of day. */
export const ADMISSION_TIME = "admissionTime";

const FORM_OF_GROUP: Record<string, ClaimForm> = {
  health: "health", ghi: "health", motor: "motor", wc: "wc", pa: "pa", gpa: "pa", life: "life", ulip: "life", fire: "property", marine: "marine",
};
export function formOf(c: { policyType: string | null | undefined; details: Record<string, unknown> | null; health: boolean }): ClaimForm {
  const chosen = c.details?.claimForm;
  if (isClaimForm(chosen)) return chosen;
  if (c.health) return "health";
  return FORM_OF_GROUP[groupOfPolicyType(c.policyType) ?? ""] ?? (c.details?.vehicleNo ? "motor" : "other");
}
export const fieldsOf = (form: ClaimForm): ExtraField[] => [...FORM_FIELDS[form], ...COMMON];

const ALL = new Map<string, ExtraField>(Object.keys(CLAIM_FORMS).flatMap((f) => fieldsOf(f as ClaimForm)).map((f) => [f.key, f]));
const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

/**
 * The posted fields as they are stored; an emptied one is null (taken off the
 * claim). Keys this list does not know are dropped. Returns a message instead
 * when a value cannot be right.
 */
export function cleanFields(posted: Record<string, unknown>): { set: Record<string, unknown> } | { error: string } {
  const set: Record<string, unknown> = {};
  for (const [key, raw] of Object.entries(posted)) {
    const v = typeof raw === "string" ? raw.trim() : raw;
    if (key === "claimForm") { if (isClaimForm(v)) set[key] = v; continue; }
    if (key === ADMISSION_TIME) {
      if (v && !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(v))) return { error: "Check the time of admission." };
      set[key] = v || null; continue;
    }
    const f = ALL.get(key);
    if (!f) continue;
    if (v === "" || v == null) set[key] = null;
    else if (f.type === "number") {
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0 || n > 1e13) return { error: `Check ${f.label.replace(" (₹)", "").toLowerCase()}.` };
      set[key] = n;
    } else if (f.type === "date") {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v))) return { error: `Check ${f.label.toLowerCase()}.` };
      set[key] = v;
    } else if (key === "hospitalEmail" && !EMAIL.test(String(v))) return { error: "Check the hospital's email." };
    else set[key] = String(v).slice(0, 2000);
  }
  return { set };
}

// ── What the claim should come to ───────────────────────────────────────────

const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const inr = (v: number) => `₹${Math.round(v).toLocaleString("en-IN")}`;
/** Employees' Compensation Act 1923, Schedule IV: factor by age, between the ages listed. */
const FACTORS: Array<[number, number]> = [[16, 228.54], [20, 224.06], [25, 216.91], [30, 207.98], [35, 197.06], [40, 183.85], [45, 168.13], [50, 149.73], [55, 128.65], [60, 105.84], [65, 78.15]];
export function ageFactor(age: number): number {
  if (age <= FACTORS[0][0]) return FACTORS[0][1];
  for (let i = 1; i < FACTORS.length; i++) {
    const [a2, f2] = FACTORS[i], [a1, f1] = FACTORS[i - 1];
    if (age <= a2) return f1 + ((f2 - f1) * (age - a1)) / (a2 - a1);
  }
  return FACTORS[FACTORS.length - 1][1];
}
const WAGE_CAP = 15_000;

/** The amount the claim's own figures come to, and how; null until they are all there. */
export function estimate(form: ClaimForm, d: Record<string, unknown>): { amount: number; basis: string } | null {
  const medical = n(d.medicalExpenses), plus = medical > 0 ? ` + medical ${inr(medical)}` : "", type = String(d.disabilityType ?? "");
  if (form === "wc") {
    const wages = n(d.monthlyWages), age = n(d.age), w = Math.min(wages, WAGE_CAP), pct = n(d.lossPct);
    if (!wages || !type) return null;
    if (type === "Temporary total") return { amount: Math.round(0.25 * w + medical), basis: `25% of wages, for each half month${plus}` };
    if (!age || (type === "Permanent partial" && !pct)) return null;
    const f = ageFactor(age), death = Math.max(0.5 * w * f, 120_000), total = Math.max(0.6 * w * f, 140_000);
    const [base, basis] = type === "Death" ? [death, `50% of ${inr(w)} × age factor ${f.toFixed(2)}`]
      : type === "Permanent total" ? [total, `60% of ${inr(w)} × age factor ${f.toFixed(2)}`] : [(total * pct) / 100, `${pct}% of ${inr(total)}`];
    return { amount: Math.round(base + medical), basis: basis + plus };
  }
  if (form === "pa") {
    const sum = n(d.sumInsured), pct = n(d.lossPct), weeks = Math.min(n(d.weeks), 100);
    if (!sum || !type) return null;
    if (type === "Temporary total") {
      const week = Math.min(0.01 * sum, 5000);
      return weeks ? { amount: Math.round(week * weeks + medical), basis: `${inr(week)} a week × ${weeks} weeks${plus}` } : null;
    }
    if (type === "Permanent partial") return pct ? { amount: Math.round((sum * pct) / 100 + medical), basis: `${pct}% of the sum insured${plus}` } : null;
    return { amount: Math.round(sum + medical), basis: `100% of the sum insured${plus}` };
  }
  if (form === "life") {
    const sum = n(d.sumInsured), twice = d.deathCause === "Accidental" && d.adbRider === "Yes";
    return sum ? { amount: twice ? sum * 2 : sum, basis: twice ? "Sum assured + accidental death rider" : "Sum assured" } : null;
  }
  if (form === "property" && n(d.estimatedLoss) && !n(d.assessedAmount)) {
    return { amount: Math.max(n(d.estimatedLoss) - n(d.salvageValue), 0), basis: n(d.salvageValue) ? "Estimated loss less salvage" : "Estimated loss" };
  }
  return n(d.assessedAmount) ? { amount: n(d.assessedAmount), basis: "Assessed amount" } : null;
}
