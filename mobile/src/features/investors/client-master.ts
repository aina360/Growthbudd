/**
 * "Download client master" — the CRM's PDF of everything it holds on a client
 * (commit 4f8f727e): the Client Master pages (KYC & profile, bank, nominees,
 * referrals, risk profile), fixed deposits, cross-sell holdings, review details
 * and notes, plus the optional sections ticked here (Portfolio is one of them).
 *
 *   GET /api/investors/[id]/client-master/summary → { counts, available, name }
 *   GET /api/investors/[id]/client-master/pdf?download=1&include=a,b
 *
 * A section the viewer's role cannot see comes back `available: false` and is
 * never sent; the server also drops anything it does not know.
 */

import { useQuery } from "@tanstack/react-query";
import { api } from "../../api/client";
import { downloadAndShare } from "../../lib/download";

export type ClientMasterSection = "portfolio" | "meetings" | "serviceRequests" | "tasks" | "emails" | "gifts";

export const CLIENT_MASTER_SECTIONS: Array<{ key: ClientMasterSection; label: string; noun: [string, string]; lead?: string }> = [
  { key: "portfolio", label: "Portfolio", noun: ["SIP", "SIPs"], lead: "AUM, holdings and " },
  { key: "meetings", label: "Meetings", noun: ["meeting", "meetings"] },
  { key: "serviceRequests", label: "Service requests", noun: ["request", "requests"] },
  { key: "tasks", label: "Tasks", noun: ["task", "tasks"] },
  { key: "emails", label: "Emails", noun: ["email", "emails"] },
  { key: "gifts", label: "Gifts", noun: ["gift", "gifts"] },
];

export interface ClientMasterSummary {
  counts: Partial<Record<ClientMasterSection, number>>;
  available: Partial<Record<ClientMasterSection, boolean>>;
  name?: string;
}

export function useClientMasterSummary(id: string, enabled: boolean) {
  return useQuery({
    queryKey: ["client-master-summary", id],
    enabled: enabled && !!id,
    queryFn: () => api.get<ClientMasterSummary>(`/api/investors/${id}/client-master/summary`),
    staleTime: 0,
  });
}

/** The PDF route, with the picked sections in the order the CRM lists them. */
export function clientMasterPath(id: string, picked: Iterable<ClientMasterSection>): string {
  const set = new Set(picked);
  const include = CLIENT_MASTER_SECTIONS.map((s) => s.key).filter((k) => set.has(k)).join(",");
  return `/api/investors/${id}/client-master/pdf?download=1${include ? `&include=${include}` : ""}`;
}

/** ClientMaster_<Name>_<YYYY-MM-DD>.pdf — the server's name, dated in India. */
export function clientMasterFileName(name: string | null | undefined, now: Date = new Date()): string {
  const safe = String(name ?? "").replace(/[^a-z0-9]+/gi, "_").slice(0, 40) || "client";
  const day = new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
  return `ClientMaster_${safe}_${day}.pdf`;
}

export function downloadClientMaster(id: string, name: string | null | undefined, picked: Iterable<ClientMasterSection>): Promise<void> {
  return downloadAndShare(clientMasterPath(id, picked), clientMasterFileName(name));
}
