/**
 * The SIP Tracker's rules, pure (tested without the app's storage): the feed
 * cleaned at the boundary, and the at-risk / live / stopped buckets.
 */

import type { Sip } from "./api";

const count = (v: unknown) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0; };
const amountOf = (v: unknown) => { if (v == null || v === "") return null; const n = Number(v); return Number.isFinite(n) ? n : null; };

/** The feed as the tracker reads it: rows with an id, numerics as numbers
 *  (a blank amount stays unknown), failure counts never NaN. */
export function normalizeSips(rows: unknown): Sip[] {
  if (!Array.isArray(rows)) return [];
  return rows
    .filter((r): r is Record<string, any> => !!r && typeof r === "object" && !!(r as any).id)
    .map((r) => ({
      ...(r as Sip),
      id: String(r.id),
      amount: amountOf(r.amount),
      status: r.status == null ? null : String(r.status),
      consecutiveFailures: count(r.consecutiveFailures),
      failedCount: count(r.failedCount),
      lastFailureReason: typeof r.lastFailureReason === "string" && r.lastFailureReason.trim() ? r.lastFailureReason : null,
    }));
}

const STOPPED = new Set(["stopped", "cancelled", "rejected", "expired"]);
export const isStopped = (s: Sip) => STOPPED.has(String(s.status ?? "").toLowerCase());
/** At risk = a bounced debit on the ledger, or a feed-reported failure streak —
 *  on a SIP that is still running. A stopped / cancelled SIP is not "bouncing
 *  this month" (the ledger count is per client, so it would otherwise drag
 *  every ended SIP of that client into the at-risk total). */
export const isAtRisk = (s: Sip) => !isStopped(s) && ((s.failedCount ?? 0) > 0 || (s.consecutiveFailures ?? 0) > 0);
export const failureCount = (s: Sip) => Math.max(s.failedCount ?? 0, s.consecutiveFailures ?? 0);
export const isLive = (s: Sip) => String(s.status ?? "").toLowerCase() === "active";

export interface SipBuckets { atRisk: Sip[]; live: Sip[]; stopped: Sip[]; all: Sip[] }
export function bucketSips(rows: Sip[] | undefined): SipBuckets {
  const all = rows ?? [];
  return {
    all,
    // At-risk first and sorted by damage — biggest instalment at the top.
    atRisk: all.filter(isAtRisk).sort((a, b) => (b.amount ?? 0) - (a.amount ?? 0)),
    live: all.filter((s) => isLive(s) && !isAtRisk(s)),
    stopped: all.filter(isStopped),
  };
}

export const sumAmount = (rows: Sip[]) => rows.reduce((n, s) => n + (s.amount ?? 0), 0);
