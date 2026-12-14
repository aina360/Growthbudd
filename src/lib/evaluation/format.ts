/**
 * Plain number words for the Evaluation screens (rupees, Indian style).
 * Pure: no React, no data.
 */

const trim = (n: number, dp: number) => String(Number(n.toFixed(dp)));

/** 83400000 → "8.34 Crore", 3000000 → "30 Lakh", 10000 → "10 Thousand". */
export function rupeeWords(n: number): string {
  if (!Number.isFinite(n)) return "";
  const a = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  if (a >= 1e7) return `${sign}${trim(a / 1e7, 2)} Crore`;
  if (a >= 1e5) return `${sign}${trim(a / 1e5, 2)} Lakh`;
  if (a >= 1e3) return `${sign}${trim(a / 1e3, 2)} Thousand`;
  return `${sign}${trim(a, 0)}`;
}

/** Short money: ₹6.44 L, ₹4,877, ₹1,396.60 Cr. */
export function rupeeShort(n: number): string {
  if (!Number.isFinite(n)) return "—";
  const a = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  if (a >= 1e7) return `${sign}₹${(a / 1e7).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Cr`;
  if (a >= 1e5) return `${sign}₹${(a / 1e5).toFixed(2)} L`;
  return `${sign}₹${Math.round(a).toLocaleString("en-IN")}`;
}

/** Whole rupees in lakh / crore grouping: 4877 → "₹4,877". */
export function rupees(n: number): string {
  if (!Number.isFinite(n)) return "—";
  return `₹${Math.round(n).toLocaleString("en-IN")}`;
}

/** 36964 → "36,964". */
export function count(n: number): string {
  if (!Number.isFinite(n)) return "—";
  return Math.round(n).toLocaleString("en-IN");
}

/** A raw input string → a non-negative finite number (0 when it is empty or not a number). */
export function toNumber(raw: string): number {
  if (raw.trim() === "") return 0;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}
