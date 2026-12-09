/**
 * Formatting helpers shared across screens. Indian number conventions (lakh /
 * crore) for money, since that's how MFDs read AUM/SIP.
 */

/** Absent = null, undefined, "", whitespace, or anything that is not a finite number. */
function parseNumeric(v: unknown): number | null {
  if (v == null) return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "bigint") return Number(v);
  if (typeof v === "boolean") return null;
  if (typeof v !== "string") return null;
  // Postgres numerics arrive as strings ("1234.50"); exports may carry
  // grouping commas, a ₹ sign or spaces ("₹1,23,456").
  const s = v.replace(/[₹,\s]/g, "");
  if (!s || !/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** A number, or 0 when absent / unreadable. For ARITHMETIC only — to PRINT a
 *  value that may be absent use `inr` / `num` / `pct`, which say "—". */
export function toNumber(v: unknown): number {
  return parseNumeric(v) ?? 0;
}

/** A number, or null when the value is absent / unreadable (a null is not a zero). */
export function toNumberOrNull(v: unknown): number | null {
  return parseNumeric(v);
}

/** What an absent figure prints as. */
export const DASH = "—";

function trimZeros(fixed: string): string {
  // toFixed(2) always yields ".dd", so stripping trailing zeros (and a bare
  // ".") is safe: 3.40 → 3.4, 1.00 → 1, 1.25 stays.
  return fixed.replace(/\.?0+$/, "");
}

/** 1234567 → "12,34,567" without relying on the engine's Intl. */
function groupIN(n: number): string {
  const digits = String(Math.round(Math.abs(n)));
  if (digits.length <= 3) return digits;
  const last3 = digits.slice(-3);
  let rest = digits.slice(0, -3);
  const parts: string[] = [];
  while (rest.length > 2) { parts.unshift(rest.slice(-2)); rest = rest.slice(0, -2); }
  if (rest) parts.unshift(rest);
  return `${parts.join(",")},${last3}`;
}

/** Compact INR: ₹1.2Cr, ₹3.4L, ₹45,000, ₹0 — and "—" for an ABSENT value
 *  (null / undefined / "" / unreadable): a null is never printed as ₹0. */
export function inr(value: unknown, absent: string = DASH): string {
  const n = parseNumeric(value);
  if (n == null) return absent;
  const abs = Math.abs(n);
  const sign = n < 0 && Math.round(abs) > 0 ? "-" : "";
  if (abs >= 1e7) return `${sign}₹${trimZeros((abs / 1e7).toFixed(2))}Cr`;
  if (abs >= 1e5) return `${sign}₹${trimZeros((abs / 1e5).toFixed(2))}L`;
  return `${sign}₹${groupIN(abs)}`;
}

/** Full INR with grouping: ₹12,34,567 — "—" when absent. */
export function inrFull(value: unknown, absent: string = DASH): string {
  const n = parseNumeric(value);
  if (n == null) return absent;
  const sign = n < 0 && Math.round(Math.abs(n)) > 0 ? "-" : "";
  return `${sign}₹${groupIN(n)}`;
}

/** A count with Indian grouping (1,24,500) — "—" when absent. */
export function num(value: unknown, absent: string = DASH): string {
  const n = parseNumeric(value);
  if (n == null) return absent;
  const sign = n < 0 && Math.round(Math.abs(n)) > 0 ? "-" : "";
  return `${sign}${groupIN(n)}`;
}

/** 12 → "12%", 12.345 → "12.3%" — "—" when absent. `digits` = max decimals. */
export function pct(value: unknown, digits = 1, absent: string = DASH): string {
  const n = parseNumeric(value);
  if (n == null) return absent;
  const d = Math.max(0, Math.min(4, Math.floor(digits)));
  const fixed = n.toFixed(d);
  return `${d > 0 ? fixed.replace(/\.?0+$/, "") : fixed}%`;
}

/** Any server value as display text: strings trimmed, numbers printed,
 *  everything absent / non-printable (objects, arrays) → `absent`. Safe to
 *  drop into a <Text> — never "[object Object]", never a throw. */
export function text(value: unknown, absent: string = DASH): string {
  if (value == null) return absent;
  if (typeof value === "string") return value.trim() ? value : absent;
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : absent;
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return absent;
}

/** An array from a server field that may be omitted, null or the wrong type. */
export function arr<T = any>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

export function initials(name?: unknown): string {
  if (typeof name !== "string" || !name) return "?";
  // Letters/digits only per word, so "Rajesh Demo (Owner)" gives "RO", not "R(".
  // The range keeps Devanagari/Gujarati and other non-Latin scripts.
  const parts = name.trim().split(/\s+/).map((p) => p.replace(/[^A-Za-z0-9\u00C0-\uFFFF]/g, "")).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/** The firm works on India time (CLAUDE.md: "India dates"), whatever zone the phone is set to. */
export const IST = "Asia/Kolkata";

/**
 * A server date/time → Date, or null. Routes that use raw SQL hand back
 * Postgres' own text ("2026-11-20 03:30:00.123456+00") rather than ISO; normalise
 * it (T separator, ≤3 fraction digits, "+00" → "+00:00") so every JS engine
 * reads it the same. A bare "YYYY-MM-DD" stays a calendar date (UTC midnight,
 * which is the same day in India).
 */
export function parseDate(input?: unknown): Date | null {
  if (input == null || input === "") return null;
  if (input instanceof Date) return isNaN(input.getTime()) ? null : input;
  if (typeof input === "number") { const d = new Date(input); return isNaN(d.getTime()) ? null : d; }
  if (typeof input !== "string") return null;
  const s = String(input).trim();
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)(?:\.(\d+))?\s*(Z|[+-]\d{2}(?::?\d{2})?)?$/i.exec(s);
  let iso = s;
  if (m) {
    const [, day, time, frac, tz] = m;
    const zone = !tz ? "" : /^z$/i.test(tz) ? "Z" : tz.length === 3 ? `${tz}:00` : tz.includes(":") ? tz : `${tz.slice(0, 3)}:${tz.slice(3)}`;
    iso = `${day}T${time.length === 5 ? `${time}:00` : time}${frac ? `.${frac.slice(0, 3).padEnd(3, "0")}` : ""}${zone}`;
  }
  const d = new Date(iso);
  return isNaN(d.getTime()) ? null : d;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const IST_OFFSET_MS = 330 * 60_000;

/** The India wall clock of `d`, read off a shifted UTC date — no Intl needed. */
function istParts(d: Date) {
  const x = new Date(d.getTime() + IST_OFFSET_MS);
  return { y: x.getUTCFullYear(), mo: x.getUTCMonth(), day: x.getUTCDate(), h: x.getUTCHours(), mi: x.getUTCMinutes() };
}
function manualDate(d: Date): string {
  const p = istParts(d);
  return `${String(p.day).padStart(2, "0")} ${MONTHS[p.mo]} ${p.y}`;
}
function manualTime(d: Date): string {
  const p = istParts(d);
  const h12 = p.h % 12 === 0 ? 12 : p.h % 12;
  return `${h12}:${String(p.mi).padStart(2, "0")} ${p.h < 12 ? "am" : "pm"}`;
}

/** Intl with a timeZone can throw (RangeError) on an engine without full ICU —
 *  fall back to the hand-built India-time string rather than crash a screen. */
function safeLocale(run: () => string, fallback: () => string): string {
  try {
    const s = run();
    return s && !/invalid/i.test(s) ? s : fallback();
  } catch {
    return fallback();
  }
}

/** "12 Jun 2026" — stable, no locale surprises, India's calendar day ("" when absent). */
export function fmtDate(input?: unknown): string {
  const d = parseDate(input);
  if (!d) return "";
  return safeLocale(() => d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: IST }), () => manualDate(d));
}

/** "4:30 pm" in India time, or "" for no / bad input. */
export function fmtTime(input?: unknown): string {
  const d = parseDate(input);
  if (!d) return "";
  return safeLocale(() => d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: IST }), () => manualTime(d));
}

/** "12 Jun 2026, 4:30 pm" in India time ("" when absent). */
export function fmtDateTime(input?: unknown): string {
  const d = parseDate(input);
  if (!d) return "";
  return safeLocale(
    () => d.toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: IST }),
    () => `${manualDate(d)}, ${manualTime(d)}`,
  );
}

/** A date for display, or "—" when absent — for a field whose absence should
 *  read as a gap (`fmtDate` returns "" so callers can `|| "No date"`). */
export function dateOr(input?: unknown, absent: string = DASH): string {
  return fmtDate(input) || absent;
}

/** "YYYY-MM" → "November 2026" (a calendar month, never shifted by a zone). */
export function monthLabel(period?: unknown): string {
  if (typeof period !== "string" || !period) return "";
  const [y, m] = period.split("-").map(Number);
  if (!y || !m || m < 1 || m > 12) return period;
  return safeLocale(() => new Date(y, m - 1, 1).toLocaleDateString("en-IN", { month: "long", year: "numeric" }), () => `${MONTHS_LONG[m - 1]} ${y}`);
}

/** "3d ago", "2h ago", "just now". */
export function timeAgo(input?: unknown): string {
  const d = parseDate(input);
  if (!d) return "";
  const s = Math.floor((Date.now() - d.getTime()) / 1000);
  // A time a little in the future (clock skew) is still "just now".
  if (s < 60) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const days = Math.floor(h / 24);
  if (days < 30) return `${days}d ago`;
  return fmtDate(d);
}

/** Turn snake_case / enum values into "Title Case". */
export function titleCase(s?: unknown): string {
  if (s == null || s === "") return "";
  if (typeof s !== "string" && typeof s !== "number" && typeof s !== "boolean") return "";
  return String(s)
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}
