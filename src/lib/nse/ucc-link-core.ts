/**
 * Linking a firm's existing NSE client codes to its CRM clients — the pure
 * rules (no database, no NSE), shared by lib/nse/ucc-scan.ts and its tests.
 *
 * A code is matched on PAN only, never on a name: a wrong link would put one
 * client's orders on another's NSE account. What the CRM cannot decide alone
 * (several clients with that PAN, a client that already uses another code) is
 * left for a person to choose.
 */
// Server only: payloads.ts pulls in Node crypto, so a page must not import this file.
import { addDaysIso, readUccMatch } from "./payloads";

export const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;

export type PanClient = { id: string; name: string; code: string | null };

export type CandidateMatch =
  /** The code is already on a CRM client. */
  | { kind: "linked"; investorId: string; name: string }
  /** Exactly one client has this PAN and no NSE code yet — safe to link. */
  | { kind: "exact"; investorId: string; name: string }
  /** Exactly one client has this PAN but already uses another code (often a joint or second account). */
  | { kind: "other_code"; investorId: string; name: string; otherCode: string }
  /** Several clients share the PAN — a person picks. */
  | { kind: "ambiguous"; clients: PanClient[] }
  /** No client with this PAN (or NSE gave none). */
  | { kind: "none" };

export type MatchKind = CandidateMatch["kind"];

export const MATCH_LABEL: Record<MatchKind, string> = {
  exact: "Ready to link",
  ambiguous: "Pick the client",
  other_code: "Client has another code",
  none: "No client with this PAN",
  linked: "Already linked",
};

export function classifyCandidate(
  c: { clientCode: string; pan: string | null },
  linkedTo: { id: string; name: string } | null,
  panClients: PanClient[],
): CandidateMatch {
  if (linkedTo) return { kind: "linked", investorId: linkedTo.id, name: linkedTo.name };
  const pan = (c.pan ?? "").toUpperCase();
  if (!PAN_RE.test(pan) || panClients.length === 0) return { kind: "none" };
  if (panClients.length > 1) return { kind: "ambiguous", clients: panClients };
  const only = panClients[0];
  if (only.code && only.code !== c.clientCode) return { kind: "other_code", investorId: only.id, name: only.name, otherCode: only.code };
  return { kind: "exact", investorId: only.id, name: only.name };
}

/**
 * May this client take this code? The client must be one of those holding the
 * code's PAN, and the code must not already sit on someone else.
 */
export function mayLink(match: CandidateMatch, investorId: string): boolean {
  switch (match.kind) {
    case "exact":
    case "other_code":
      return match.investorId === investorId;
    case "ambiguous":
      return match.clients.some((x) => x.id === investorId);
    default:
      return false;
  }
}

/**
 * NSE serves its client list by registration date, at most seven days a call.
 * The next windows from `next`, never past today, at most `max` of them.
 */
export function scanWindows(nextIso: string, todayIso: string, max: number): Array<{ from: string; to: string }> {
  const out: Array<{ from: string; to: string }> = [];
  let a = nextIso;
  while (a <= todayIso && out.length < max) {
    const end = addDaysIso(a, 6);
    out.push({ from: a, to: end > todayIso ? todayIso : end });
    a = addDaysIso(a, 7);
  }
  return out;
}

/** Where a finished scan should start next time: the last week again, so a client registered later today is not missed. */
export function resumeFrom(fromIso: string, todayIso: string): string {
  const weekAgo = addDaysIso(todayIso, -6);
  return weekAgo > fromIso ? weekAgo : fromIso;
}

export type CandidateFields = {
  clientCode: string;
  pan: string | null;
  name: string | null;
  taxStatus: string | null;
  holding: string | null;
  clientType: string | null;
};

/** One row of NSE's client master, as stored — never a bank account. */
export function candidateFromRow(row: Record<string, unknown>): CandidateFields | null {
  const m = readUccMatch(row);
  if (!m) return null;
  return { clientCode: m.clientCode, pan: m.pan, name: m.name || null, taxStatus: m.taxStatus, holding: m.holding, clientType: m.clientType };
}
