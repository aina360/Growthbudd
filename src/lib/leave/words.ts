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
