import { formatDate } from "@/lib/format";

/** Leave in words, for notifications and the attention list: "1 day", "2.5 days", "Casual leave". */
export function dayCount(days: unknown): string {
  const n = Number(days);
  if (!Number.isFinite(n)) return "";
  return `${n} ${n === 1 ? "day" : "days"}`;
}

export function leaveWords(type: unknown): string {
  const w = String(type ?? "").replace(/_/g, " ").trim();
  return w ? `${w.charAt(0).toUpperCase()}${w.slice(1)}${/leave|off/i.test(w) ? "" : " leave"}` : "Leave";
}

/** Leave dates as people write them: "31 Dec 2026", or "31 Dec 2026 to 2 Jan 2027". */
export function leaveDates(from: string, to: string): string {
  return to !== from ? `${formatDate(from)} to ${formatDate(to)}` : formatDate(from);
}
