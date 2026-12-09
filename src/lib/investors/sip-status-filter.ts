/**
 * The client page's SIP list, split by status (2026-12-02): one button per
 * status that the client's SIPs actually hold, each with its count, plus All.
 * Pure — the list component and its test read it.
 */

export type SipStatusItem = { status: string | null };

/** The order the buttons come in: live first, then the ones that might still run, then the ended. */
export const SIP_STATUS_ORDER = ["active", "paused", "pending", "stopped", "rejected", "completed", "expired"] as const;

export const SIP_STATUS_LABEL: Record<string, string> = {
  active: "Active",
  paused: "Paused",
  pending: "Pending",
  stopped: "Stopped",
  rejected: "Rejected",
  completed: "Completed",
  expired: "Expired",
};

export const sipStatusLabel = (s: string | null | undefined): string =>
  SIP_STATUS_LABEL[s ?? ""] ?? (s ? s.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()) : "Unknown");

/** Count per status, ordered; a status with no SIPs is not listed. A status this list does not know follows the known ones. */
export function sipStatusCounts(sips: readonly SipStatusItem[]): { status: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const s of sips) {
    const k = s.status ?? "unknown";
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const known: readonly string[] = SIP_STATUS_ORDER;
  const out: { status: string; count: number }[] = SIP_STATUS_ORDER.filter((k) => counts.has(k)).map((k) => ({ status: k as string, count: counts.get(k)! }));
  for (const [k, n] of counts) if (!known.includes(k)) out.push({ status: k, count: n });
  return out;
}

/** What opens selected: Active (Live) SIPs; with none live, All — an empty list first would look like no SIPs. */
export function defaultSipFilter(sips: readonly SipStatusItem[]): string {
  return sips.some((s) => s.status === "active") ? "active" : "all";
}

export function filterSips<T extends SipStatusItem>(sips: readonly T[], filter: string): T[] {
  return filter === "all" ? [...sips] : sips.filter((s) => (s.status ?? "unknown") === filter);
}
