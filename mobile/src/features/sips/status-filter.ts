/**
 * The client page's SIP list, split by status — the CRM's rule
 * (src/lib/investors/sip-status-filter.ts, 2026-12-02): one chip per status
 * the client's SIPs actually hold, each with its count, plus All. Opens on
 * Active when any SIP is live, else on All (an empty list first would read as
 * "no SIPs"). Pure — the client page and its test read it.
 */

export type SipStatusItem = { status: string | null };

/** The order the chips come in: live first, then the ones that might still run, then the ended. */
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

export const sipStatusLabel = (raw: string | null | undefined): string => {
  // A feed can carry a status the list does not know, in any shape.
  const s = raw == null ? "" : String(raw);
  return SIP_STATUS_LABEL[s] ?? (s ? s.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()) : "Unknown");
};

/** Count per status, ordered; a status with no SIPs is not listed. A status this list does not know follows the known ones. */
export function sipStatusCounts(sips: readonly SipStatusItem[]): { status: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const s of sips) {
    const k = s?.status == null || s.status === "" ? "unknown" : String(s.status);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const known: readonly string[] = SIP_STATUS_ORDER;
  const out: { status: string; count: number }[] = SIP_STATUS_ORDER.filter((k) => counts.has(k)).map((k) => ({ status: k as string, count: counts.get(k)! }));
  for (const [k, n] of counts) if (!known.includes(k)) out.push({ status: k, count: n });
  return out;
}

/** What opens selected: Active (Live) SIPs; with none live, All. */
export function defaultSipFilter(sips: readonly SipStatusItem[]): string {
  return sips.some((s) => s.status === "active") ? "active" : "all";
}

export function filterSips<T extends SipStatusItem>(sips: readonly T[], filter: string): T[] {
  return filter === "all" ? [...sips] : sips.filter((s) => (s?.status == null || s.status === "" ? "unknown" : String(s.status)) === filter);
}
