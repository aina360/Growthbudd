/**
 * SIP Tracker — the RM's revenue-protection list. GET /api/sips is the feed the
 * server already exposes "for the mobile SIP Tracker"; a bounced SIP is book
 * value walking out this month, so the screen leads with failures.
 *
 * POST /api/sips/[id]/defend is the "Save the SIP" action — it raises a
 * high-priority follow-up task for the SIP's RM (and de-dupes if one is open).
 */

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../../api/client";
import { normalizeSips } from "./normalize";
export { normalizeSips, isStopped, isAtRisk, failureCount, isLive, bucketSips, sumAmount, type SipBuckets } from "./normalize";

export interface Sip {
  id: string;
  schemeName: string | null;
  amcName: string | null;
  amount: number | null;
  frequency: string | null;
  status: string | null;
  nextDate: string | null;
  folioNumber: string | null;
  consecutiveFailures: number;
  /** Rejected SIP debits on the ledger for this client — the real bounce signal
   *  (same source the SIP-health report counts, so the numbers agree). */
  failedCount: number;
  lastFailureReason: string | null;
  lastFailureAt: string | null;
  investorId: string | null;
  investorName: string | null;
}

export function useSips() {
  return useQuery({
    queryKey: ["sips"],
    queryFn: () => api.get<{ sips: Sip[] }>("/api/sips").then((r) => normalizeSips(r?.sips)),
    staleTime: 60_000,
  });
}

/** "Save the SIP" — raises a high-priority recovery task for the RM. */
export function useDefendSip() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string; note?: string }) =>
      api.post<{ taskId: string; deduped?: boolean }>(`/api/sips/${v.id}/defend`, { note: v.note }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["sips"] });
      qc.invalidateQueries({ queryKey: ["tasks"] });
      qc.invalidateQueries({ queryKey: ["my-day"] });
    },
  });
}

