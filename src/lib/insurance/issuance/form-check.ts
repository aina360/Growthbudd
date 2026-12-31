/** What a filled form is missing or has wrong, and what may be kept of it. Pure; the page and the server use the same rules. */

import type { ClientMap, FormDef, FormField } from "./forms";

export type Answers = Record<string, unknown>;
export type Problem = { k: string; label: string; msg: string };
/** Uploads by field, or `field.row` when each person gives their own. */
export type FileCount = Record<string, number>;

const PATTERNS: Record<NonNullable<FormField["pattern"]>, [RegExp, string]> = {
  pan: [/^[A-Z]{5}[0-9]{4}[A-Z]$/, "PAN looks like ABCDE1234F"],
  aadhaar: [/^[0-9]{12}$/, "Aadhaar has 12 digits"],
  pincode: [/^[0-9]{6}$/, "PIN code has 6 digits"],
  gstin: [/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/, "GSTIN has 15 characters, like 24ABCDE1234F1Z5"],
};
const digits = (s: string) => s.replace(/[^0-9]/g, "");
const text = (v: unknown) => String(v ?? "").trim();
export function normalise(field: Pick<FormField, "pattern">, v: unknown): string {
  const s = text(v);
  if (field.pattern === "pan" || field.pattern === "gstin") return s.toUpperCase().replace(/\s/g, "");
  return field.pattern === "aadhaar" || field.pattern === "pincode" ? digits(s) : s;
}
export const fieldShown = (field: Pick<FormField, "show">, answers: Answers): boolean => !field.show || text(answers[field.show[0]]) === field.show[1];
export const rowsOf = (v: unknown): Answers[] => (Array.isArray(v) ? v.filter((r) => r && typeof r === "object") : []);
/** Must this person upload their own? "Self" has given theirs with the other papers. */
export const uploadsOwn = (f: FormField, row: Answers): boolean => f.selfSkip === false || row.relation !== "Self";
const isDay = (s: string) => /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;

function wrong(f: FormField, s: string): string | null {
  if (f.pattern && !PATTERNS[f.pattern][0].test(s)) return PATTERNS[f.pattern][1];
  if (f.type === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return "Enter a valid email";
  if (f.type === "tel" && digits(s).length < 10) return "Enter a 10-digit mobile number";
  if (f.type === "date" && !isDay(s)) return "Pick a date";
  if (f.type === "number" && !Number.isFinite(Number(s))) return "Enter a number";
  if (f.range && (Number(s) < f.range[0] || Number(s) > f.range[1])) return f.range[2];
  if ((f.type === "select" && f.options && !f.options.includes(s)) || (f.type === "yesno" && s !== "Yes" && s !== "No")) return "Pick one";
  return null;
}

/** `onFile`: what we already hold and did not ask again (their PAN). */
export function checkAnswers(form: Pick<FormDef, "sections">, answers: Answers, files: FileCount, onFile: readonly string[] = []): Problem[] {
  const out: Problem[] = [];
  for (const f of form.sections.flatMap((s) => s.fields)) {
    if (!fieldShown(f, answers)) continue;
    const say = (msg: string, k = f.k, label = f.label) => out.push({ k, label, msg });
    if (f.type === "file") {
      if (f.perMember) {
        rowsOf(answers[f.perMember]).forEach((row, i) => {
          if (f.req && uploadsOwn(f, row) && !files[`${f.k}.${i}`]) say("Please upload this", `${f.k}.${i}`, `${f.docName ?? f.label}: ${text(row.name) || `person ${i + 1}`}`);
        });
      } else if (f.req && !files[f.k]) say("Please upload this");
    } else if (f.type === "repeat") {
      const rows = rowsOf(answers[f.k]);
      if (rows.length > (f.max ?? 20)) say(`At most ${f.max ?? 20}`);
      if (f.req && rows.length < (f.min ?? 1)) { say(`Add at least ${f.min ?? 1}`); continue; }
      rows.forEach((row, i) => (f.fields ?? []).forEach((sf) => {
        if (!fieldShown(sf, row)) return;
        const s = normalise(sf, row[sf.k]), msg = s ? wrong(sf, s) : sf.req ? "Required" : null;
        if (msg) say(msg, `${f.k}.${i}.${sf.k}`, `${f.label} ${i + 1}: ${sf.label}`);
      }));
      if (f.k === "nominees" && rows.length && Math.round(rows.reduce((n, r) => n + (Number(r.share) || 0), 0)) !== 100) say("Shares must add up to 100%", f.k, "Nominee shares");
    } else if (f.type === "declaration") {
      if (f.req && answers[f.k] !== true) say("Please tick to confirm", f.k, "Declaration");
    } else {
      const s = normalise(f, answers[f.k]), msg = s ? wrong(f, s) : f.req && !onFile.includes(f.k) ? "Required" : null;
      if (msg) say(msg);
    }
  }
  return out;
}

const mask = (n: string) => `XXXX XXXX ${n.slice(-4)}`;
/** The answers as they are kept: only what the form asks and showed, and never a full Aadhaar number, wherever it was typed. */
export function keepAnswers(form: Pick<FormDef, "sections">, answers: Answers): Answers {
  const one = (f: FormField, v: unknown): unknown => {
    const s = normalise(f, v).slice(0, 4000);
    if (f.pattern === "aadhaar") return s.length === 12 ? mask(s) : "";
    return f.type === "number" ? s : s.replace(/(?<![0-9])[2-9][0-9]{3}[ -]?[0-9]{4}[ -]?[0-9]{4}(?![0-9])/g, (m) => mask(digits(m)));
  };
  const out: Answers = {};
  for (const f of form.sections.flatMap((s) => s.fields)) {
    if (f.type === "file" || !fieldShown(f, answers)) continue;
    if (f.type === "repeat") {
      const rows = rowsOf(answers[f.k]).slice(0, f.max ?? 20).map((row) => Object.fromEntries((f.fields ?? []).filter((sf) => fieldShown(sf, row)).map((sf) => [sf.k, one(sf, row[sf.k])]).filter(([, v]) => v !== "")));
      if (rows.length) out[f.k] = rows;
    } else if (f.type === "declaration") out[f.k] = answers[f.k] === true;
    else { const v = one(f, answers[f.k]); if (v !== "") out[f.k] = v; }
  }
  return out;
}

const day = (s: string) => (isDay(s) ? s.split("-").reverse().join("-") : s);
export type AnswerBlock = { title: string; lines: Array<[string, string]> };
/** The answers for reading: what was asked, and what they said. */
export function answerBlocks(form: Pick<FormDef, "sections">, answers: Answers): AnswerBlock[] {
  return form.sections.map((s) => ({
    title: s.title,
    lines: s.fields.filter((f) => fieldShown(f, answers)).flatMap((f): Array<[string, string]> => {
      if (f.type === "file") return [];
      if (f.type === "declaration") return answers[f.k] === true ? [["Declaration", "Confirmed"]] : [];
      if (f.type === "repeat") {
        return rowsOf(answers[f.k]).map((row, i) => [`${f.label} ${i + 1}`, (f.fields ?? []).filter((sf) => fieldShown(sf, row) && text(row[sf.k])).map((sf) => `${sf.label}: ${day(text(row[sf.k]))}`).join(", ")]);
      }
      const v = text(answers[f.k]);
      return v ? [[f.label, day(v)]] : [];
    }),
  })).filter((b) => b.lines.length);
}

/** Weight for height, from centimetres and kilograms. */
export function bmi(heightCm: unknown, weightKg: unknown): number | null {
  const h = Number(heightCm) / 100, w = Number(weightKg);
  return h >= 0.3 && h <= 2.5 && w >= 1 && w <= 250 ? Math.round((w / (h * h)) * 10) / 10 : null;
}

export type OnFile = Partial<Record<ClientMap, string>>;
export type Conflict = { map: string; label: string; onFile: string; answer: string };
const same = (map: ClientMap, a: string, b: string): boolean => {
  if (map === "mobile") return digits(a).slice(-10) === digits(b).slice(-10);
  if (map === "aadhaar") return digits(a).slice(-4) === digits(b).slice(-4);
  const n = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  return map === "email" ? a.trim().toLowerCase() === b.trim().toLowerCase() : n(a) === n(b);
};
/** Blank on the client: fill it. Different from the client: a person decides. */
export function compareWithClient(form: Pick<FormDef, "sections">, answers: Answers, client: OnFile): { fill: OnFile; conflicts: Conflict[] } {
  const fill: OnFile = {}, conflicts: Conflict[] = [];
  for (const f of form.sections.flatMap((s) => s.fields)) {
    if (!f.map || !fieldShown(f, answers)) continue;
    const answer = f.map === "aadhaar" ? digits(text(answers[f.k])).slice(-4) : normalise(f, answers[f.k]), had = text(client[f.map]);
    if (!answer) continue;
    if (!had) fill[f.map] = answer;
    else if (!same(f.map, had, answer)) conflicts.push({ map: f.map, label: f.label, onFile: had, answer });
  }
  return { fill, conflicts };
}
