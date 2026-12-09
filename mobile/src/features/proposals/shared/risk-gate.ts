/**
 * The send route's risk-profile gate, read ahead of a send (web
 * api/proposals/[id]/send): a proposal with a mutual fund line needs the
 * client's CONFIRMED risk profile, signed in the last 12 months — a
 * provisional, year-old or missing one stops it, with no override. A minor
 * needs none (the firm's rule of 2026-10-30). The snapshot is the server's own
 * (lib/proposals/snapshot), so its status already encodes the 12 months.
 *
 * Pure, so the page can say so before the RM taps Send, and it is tested.
 */

export interface RiskGateSnapshot {
  riskExempt: boolean;
  risk: { status: string };
}

/** The reason a send would be refused, worded as the server words it; null when nothing stands in the way (or the snapshot isn't in yet). */
export function riskGateMessage(products: ReadonlyArray<{ kind?: string }> | null | undefined, snapshot: RiskGateSnapshot | null | undefined): string | null {
  if (!(products ?? []).some((it) => it?.kind === "mf")) return null;
  if (!snapshot || snapshot.riskExempt || snapshot.risk.status === "Completed") return null;
  const why = snapshot.risk.status === "Provisional" ? "is only provisional (not confirmed by the client)"
    : snapshot.risk.status === "Due for review" ? "is more than a year old"
    : "is not on record";
  return `A mutual fund proposal needs the client's confirmed risk profile, and theirs ${why}.`;
}
