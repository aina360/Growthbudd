/**
 * Service-request payloads made safe to render: the activity timeline is jsonb
 * (an entry may be missing its event or date), CSAT may arrive as text, and a
 * ticket without an id cannot be opened. Pure and idempotent.
 */

import { arr, idStr, isObj, num, str, type Obj } from "../work/coerce";
import type { ServiceRequest, SrTimelineEntry } from "./api";

const TEXT = ["ticketNo", "type", "channel", "subject", "description", "status", "priority", "slaResolutionAt", "slaResponseAt", "respondedAt",
  "resolvedAt", "closedAt", "resolutionNotes", "remarks", "createdAt", "updatedAt", "sebiCategory", "sebiSubCategory", "complaintSource",
  "scoresRefNo", "csatComment"] as const;

export function normalizeTimeline(v: unknown): SrTimelineEntry[] {
  return arr(v).filter(isObj).map((t) => {
    const note = str(t.note);
    return { at: str(t.at) ?? "", by: idStr(t.by) ?? "", event: str(t.event) ?? "note", ...(note ? { note } : {}) };
  });
}

export function normalizeServiceRequest(raw: unknown): ServiceRequest {
  const r: Obj = isObj(raw) ? raw : {};
  const out: Obj = { ...r, id: idStr(r.id) ?? "" };
  for (const k of TEXT) out[k] = str(r[k]);
  out.investorId = idStr(r.investorId);
  out.assignedToUserId = idStr(r.assignedToUserId);
  const csat = num(r.csatRating);
  out.csatRating = csat != null && csat >= 1 && csat <= 5 ? Math.round(csat) : null;
  out.timeline = normalizeTimeline(r.timeline);
  return out as ServiceRequest;
}

export function normalizeServiceRequests(v: unknown): ServiceRequest[] {
  return arr(v).map(normalizeServiceRequest).filter((r) => r.id);
}
