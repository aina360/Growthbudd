/**
 * Small pure helpers for the write-back: Zoho's date / datetime formats, names,
 * and "does Zoho already hold this value?" comparisons. Tested in
 * tests/zoho-writeback.test.ts.
 */

const IST_MS = 330 * 60_000;

function toDate(v: unknown): Date | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) return new Date(`${v}T00:00:00+05:30`);
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d;
}

/** A Zoho date field: YYYY-MM-DD as the day is in India. */
export function zDate(v: unknown): string | undefined {
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const d = toDate(v);
  return d ? new Date(d.getTime() + IST_MS).toISOString().slice(0, 10) : undefined;
}

/** A Zoho datetime field: 2026-12-10T10:30:00+05:30. */
export function zDateTime(v: unknown): string | undefined {
  const d = toDate(v);
  if (!d) return undefined;
  return `${new Date(d.getTime() + IST_MS).toISOString().slice(0, 19)}+05:30`;
}

/** A money / number field, or undefined for blank. */
export function zNum(v: unknown): number | undefined {
  if (v === null || v === undefined || v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : undefined;
}

export function text(v: unknown, max = 255): string | undefined {
  if (v === null || v === undefined) return undefined;
  const s = String(v).replace(/\s+/g, " ").trim();
  return s ? s.slice(0, max) : undefined;
}

export function longText(v: unknown, max = 32000): string | undefined {
  if (v === null || v === undefined) return undefined;
  const s = String(v).trim();
  return s ? s.slice(0, max) : undefined;
}

/** "Rajesh Kumar Shah" → First "Rajesh Kumar", Last "Shah"; one word is the last name (Zoho's mandatory field). */
export function splitName(full: string): { First_Name?: string; Last_Name: string } {
  const words = full.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  if (words.length <= 1) return { Last_Name: (words[0] ?? "Unknown").slice(0, 80) };
  return { First_Name: words.slice(0, -1).join(" ").slice(0, 40), Last_Name: words[words.length - 1].slice(0, 80) };
}

/** The last ten digits of a phone number. */
export function phone10(v: unknown): string {
  return String(v ?? "").replace(/\D/g, "").slice(-10);
}

/** Seconds → Zoho's "mm:ss" call duration. */
export function mmss(sec: number | null | undefined): string {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

export const norm = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim().toLowerCase();

/** A picklist value only when Zoho's list has it (case-insensitive), in Zoho's spelling. */
export function pick(list: readonly string[], v: unknown): string | undefined {
  const k = norm(v);
  if (!k) return undefined;
  return list.find((x) => norm(x) === k);
}

/** Is a value "empty" for the write-back (never sent: we do not blank Zoho data)? */
export function isBlank(v: unknown): boolean {
  return v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/**
 * Does Zoho's value already say what ours says? Lookups compare ids, phones the
 * last ten digits, dates the day, datetimes the minute, numbers to the paisa,
 * text ignoring case and spacing.
 */
export function sameValue(field: string, theirs: unknown, ours: unknown): boolean {
  if (ours && typeof ours === "object" && !Array.isArray(ours) && "id" in ours) {
    const t = theirs && typeof theirs === "object" ? (theirs as { id?: unknown }).id : theirs;
    return String(t ?? "") === String((ours as { id?: unknown }).id ?? "");
  }
  if (/^(Mobile|Phone|Other_Phone|Home_Phone)$/.test(field)) return phone10(theirs) === phone10(ours);
  if (typeof ours === "number") return Math.abs((Number(theirs) || 0) - ours) < 0.005;
  if (typeof ours === "boolean") return Boolean(theirs) === ours;
  if (typeof ours === "string" && DATE_RE.test(ours)) return String(theirs ?? "").slice(0, 10) === ours;
  if (typeof ours === "string" && DATETIME_RE.test(ours)) {
    const a = toDate(theirs);
    const b = toDate(ours);
    return !!a && !!b && Math.floor(a.getTime() / 60_000) === Math.floor(b.getTime() / 60_000);
  }
  return norm(theirs) === norm(ours);
}
