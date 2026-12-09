/**
 * Render-safe readers for the client screens. Production records are messier
 * than demo ones: a jsonb column that should hold a list can hold an object
 * (or nothing), Postgres numerics arrive as strings ("1234.50"), dates can be
 * blank or unparsable, and an enum can carry a value the app does not know.
 * Any of those, dereferenced at render, takes the whole screen down — so the
 * client screens read the payload through these.
 *
 * The product rule holds throughout: a null is not a zero. An amount the
 * record does not have reads "—", never ₹0.
 */

import { inr, titleCase } from "../../lib/format";

/** The value when it is an array; otherwise an empty one. Holes (null rows) are dropped. */
export function asArray<T = any>(v: unknown): T[] {
  return Array.isArray(v) ? (v.filter((x) => x != null) as T[]) : [];
}

/** The value when it is a plain object; otherwise an empty one. */
export function asObject<T extends Record<string, any> = Record<string, any>>(v: unknown): T {
  return v != null && typeof v === "object" && !Array.isArray(v) ? (v as T) : ({} as T);
}

/** A finite number, or null — "1234.50" → 1234.5, "", null, "abc" → null. */
export function numOrNull(v: unknown): number | null {
  if (v == null || v === "" || typeof v === "boolean") return null;
  const n = typeof v === "number" ? v : Number(String(v).trim());
  return Number.isFinite(n) ? n : null;
}

/** ₹ in Indian format, or "—" when the record has no amount. */
export function moneyOrDash(v: unknown): string {
  const n = numOrNull(v);
  return n == null ? "—" : inr(n);
}

/** Anything as text a <Text> can hold: strings and numbers as they are, an
 *  object or array never (it would throw "Objects are not valid as a React child"). */
export function textOf(v: unknown, fallback = ""): string {
  if (v == null) return fallback;
  if (typeof v === "string") return v;
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : fallback;
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (Array.isArray(v)) return v.map((x) => textOf(x)).filter(Boolean).join(", ") || fallback;
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    const pick = o.label ?? o.name ?? o.value ?? o.text;
    return pick != null && typeof pick !== "object" ? textOf(pick, fallback) : fallback;
  }
  return fallback;
}

/** titleCase that never throws on a non-string ("" for nothing). */
export function safeTitle(v: unknown): string {
  const s = textOf(v);
  return s ? titleCase(s) : "";
}

/** A percentage for a bar's width: finite and inside 0–100 ("NaN%" breaks layout). */
export function barPct(v: unknown): number {
  const n = numOrNull(v);
  return n == null ? 0 : Math.max(0, Math.min(100, n));
}

/** A Date that is real, or null — never an Invalid Date that throws on toISOString(). */
export function validDate(v: unknown): Date | null {
  if (v == null || v === "") return null;
  const d = v instanceof Date ? v : new Date(v as any);
  return Number.isNaN(d.getTime()) ? null : d;
}
