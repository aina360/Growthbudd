/**
 * Coercion helpers for the WORK screens' server payloads (tasks, meetings,
 * service requests, activities, calendar, notifications). Production rows are
 * messier than demo rows — nulls, Postgres numerics as strings, jsonb written
 * by imports in older shapes — and one bad field must never throw at render.
 * Pure; every normaliser in the work features builds on these.
 */

export type Obj = Record<string, any>;

export const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);

/** A display string, or null: numbers become text, objects / blanks become null. */
export function str(v: unknown): string | null {
  if (typeof v === "string") return v.trim() === "" ? null : v;
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  if (typeof v === "bigint") return String(v);
  return null;
}

/** An id-like string (numbers allowed), or null. */
export function idStr(v: unknown): string | null {
  return typeof v === "string" && v ? v : typeof v === "number" && Number.isFinite(v) ? String(v) : null;
}

/** A finite number (numeric strings from Postgres included), or null. A null is not a zero. */
export function num(v: unknown): number | null {
  if (v == null || v === "" || typeof v === "boolean") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

/** true / "true" / 1 → true; anything else false. */
export const bool = (v: unknown): boolean => v === true || v === "true" || v === 1 || v === "1" || v === "t";

/** An array, whatever arrived (null, an object, a string → []). */
export const arr = <T = unknown>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

/** Only the string members of an array. */
export const strArr = (v: unknown): string[] => arr(v).filter((x): x is string => typeof x === "string" && x !== "");

/** A value only if it is one of `allowed`. */
export function oneOf<T extends string>(v: unknown, allowed: readonly T[]): T | null {
  return typeof v === "string" && (allowed as readonly string[]).includes(v) ? (v as T) : null;
}
