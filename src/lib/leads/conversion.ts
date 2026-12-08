/**
 * Lead → client conversion: the client type offered and when a PAN is needed.
 * Plain module, safe in the browser.
 */

import type { ClientType } from "@/lib/investors/client-types";

/** What a lead can be marked as (`leads.lead_type`) — shown and edited in the lead's details. */
export const LEAD_TYPE_KEYS = ["individual", "hni", "nri", "huf", "corporate", "minor"] as const;
export const LEAD_TYPE_LABELS: Record<(typeof LEAD_TYPE_KEYS)[number], string> = {
  individual: "Individual", hni: "HNI", nri: "NRI", huf: "HUF", corporate: "Corporate", minor: "Minor",
};

/** The types both convert dialogs offer. */
export const CONVERT_CLIENT_TYPES: Array<{ value: ClientType; label: string }> = [
  { value: "individual", label: "Individual" },
  { value: "huf", label: "HUF" },
  { value: "corporate", label: "Corporate" },
  { value: "trust", label: "Trust" },
  { value: "nri", label: "NRI" },
  { value: "minor", label: "Minor" },
];

/** The type to start on, from what the lead form recorded. */
export function clientTypeForLead(leadType: string | null | undefined): ClientType {
  return CONVERT_CLIENT_TYPES.find((t) => t.value === leadType)?.value ?? "individual";
}

/** Winning a lead asks for the PAN — except for a minor, who may not have one. */
export function wonNeedsPan(clientType: string): boolean {
  return clientType !== "minor";
}
