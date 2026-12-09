/**
 * My pay's text helpers — pure, so the tests read them without the network
 * layer: amounts as typed, full rupees as a payslip prints them, calendar
 * months and bill days that no time zone can shift.
 */

/** An amount typed with commas / ₹: the number, or undefined for blank / zero (the web form's rule). */
export function amountOf(s: string): number | undefined {
  const v = Number(String(s).replace(/[^\d.]/g, ""));
  return Number.isFinite(v) && v > 0 ? v : undefined;
}

/** Full rupees, the way a payslip prints them: ₹28,000 — never "₹0.28 L". "—" for no figure. */
export function rupees(n: number | string | null | undefined): string {
  if (n == null || n === "") return "—";
  const v = Math.round(Number(typeof n === "string" ? n.replace(/[,₹\s]/g, "") : n));
  if (!Number.isFinite(v)) return "—";
  return `${v < 0 ? "-" : ""}₹${groupIndian(Math.abs(v))}`;
}

/** 1234567 → "12,34,567" (Indian grouping, without relying on the engine's Intl data). */
export function groupIndian(n: number): string {
  const s = String(Math.trunc(n));
  if (s.length <= 3) return s;
  const last3 = s.slice(-3);
  const rest = s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${rest},${last3}`;
}

/** "2026-11-01" → "November 2026" (a calendar month; never shifted by a zone). */
export function monthName(period: string | null | undefined): string {
  if (!period) return "—";
  const [y, m] = String(period).split("-").map(Number);
  const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  return y && m >= 1 && m <= 12 ? `${MONTHS[m - 1]} ${y}` : String(period);
}

/** A bill date "2026-11-04" → "4 Nov 2026". */
export function dayLabel(d: string | null | undefined): string {
  if (!d) return "—";
  const [y, m, day] = String(d).split("-").map(Number);
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return y && m >= 1 && m <= 12 && day ? `${day} ${MON[m - 1]} ${y}` : String(d);
}

/** Today's India date, "YYYY-MM-DD" (the claims POST refuses a bill dated after it). */
export function indiaToday(now: Date = new Date()): string {
  return new Date(now.getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}
