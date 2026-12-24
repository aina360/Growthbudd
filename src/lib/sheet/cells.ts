/**
 * Sheet view — a stored record as cells, and changed cells as the body of the
 * PATCH the record's own page sends. The page builds the cells from here and
 * the PATCH routes compare against the same function, so "someone changed this
 * while you were editing" can never disagree with what the sheet showed.
 *
 * Plain module (no DB, no React).
 */
import { displayPan } from "@/lib/investors/pan-display";
import { LOST_STAGE, indiaDate } from "./core";

const text = (v: unknown) => (v == null ? "" : String(v).trim());
const amount = (v: unknown) => text(v).replace(/^(\d+)\.0+$/, "$1");

const LOST_NAMES = new Set(["lost", "not_interested", "cold", "insurance_lost"]);

/**
 * The stage as stored, with the older names for Lost read as Lost, so the
 * reason column works for them too. Which board column it sits in depends on
 * the firm's journey, which only the page knows: it names the choices.
 */
export function sheetStage(stage: string | null | undefined): string {
  const s = text(stage).toLowerCase();
  return !s ? "new" : LOST_NAMES.has(s) ? LOST_STAGE : s;
}

/** `existing_client` was a second "Client Referral"; the lead's own form reads it the same way. */
export const sheetSource = (s: string | null | undefined) => (s === "existing_client" ? "referral" : text(s) || "manual");

type LeadLike = {
  name?: string | null; phone?: string | null; email?: string | null; city?: string | null; stage?: string | null;
  nextFollowUpAt?: Date | string | null; ownerId?: string | null; source?: string | null; intendedAmount?: string | null;
  lostReason?: string | null; notes?: string | null; leadScore?: number | null; stageChangedAt?: Date | string | null;
  createdAt?: Date | string | null;
};

export function leadCells(l: LeadLike): Record<string, string> {
  return {
    name: text(l.name),
    phone: text(l.phone),
    email: text(l.email),
    city: text(l.city),
    stage: sheetStage(l.stage),
    nextFollowUpAt: indiaDate(l.nextFollowUpAt),
    ownerId: text(l.ownerId),
    source: sheetSource(l.source),
    intendedAmount: amount(l.intendedAmount),
    lostReason: text(l.lostReason),
    notes: text(l.notes).replace(/\r\n?/g, "\n"),
    leadScore: String(l.leadScore ?? 0),
    stageChangedAt: indiaDate(l.stageChangedAt ?? l.createdAt),
  };
}

type ClientLike = {
  name?: string | null; phone?: string | null; email?: string | null; pan?: string | null; address?: unknown;
  rmId?: string | null; status?: string | null; segmentTag?: string | null; reviewFrequency?: string | null;
  reviewFrequencyDays?: number | null; nextReviewAt?: Date | string | null; occupation?: string | null;
  clientCategory?: string | null; aum?: unknown; activeSipAmount?: unknown; kycStatus?: string | null; riskProfile?: string | null;
};

export function clientCells(c: ClientLike): Record<string, string> {
  return {
    name: text(c.name),
    phone: text(c.phone),
    email: text(c.email),
    // Masked, as on the Clients list. Typing a new one replaces it.
    pan: displayPan(c.pan) ?? "",
    city: text((c.address as { city?: string } | null | undefined)?.city),
    rmId: text(c.rmId),
    status: text(c.status),
    segmentTag: text(c.segmentTag),
    reviewFrequency: c.reviewFrequencyDays ? `days:${c.reviewFrequencyDays}` : text(c.reviewFrequency),
    nextReviewAt: indiaDate(c.nextReviewAt),
    occupation: text(c.occupation),
    clientCategory: text(c.clientCategory).toUpperCase(),
    aum: amount(c.aum),
    activeSipAmount: amount(c.activeSipAmount),
    kycStatus: text(c.kycStatus),
    riskProfile: text(c.riskProfile),
  };
}

export type SheetRequest = { url: string; method: "PATCH" | "POST"; body: Record<string, unknown>; keys: string[] };

const pick = (o: Record<string, string>, keys: string[]) => Object.fromEntries(keys.map((k) => [k, o[k] ?? ""]));

/**
 * A lead's changes as the calls its own screens make: the fields through the
 * lead's PATCH, then the stage through the journey, exactly as dropping the
 * card on the board does (so the same tasks and automations run). A lead moved
 * to Lost takes its reason with the move.
 */
export function leadRequests(id: string, to: Record<string, string>, was: Record<string, string>): SheetRequest[] {
  const out: SheetRequest[] = [];
  const stage = to.stage;
  const toLost = stage === LOST_STAGE;
  const keys = Object.keys(to).filter((k) => k !== "stage" && !(toLost && k === "lostReason"));
  if (keys.length) out.push({ url: `/api/leads/${id}`, method: "PATCH", body: { ...pick(to, keys), expected: pick(was, keys) }, keys });
  if (stage !== undefined) {
    const withReason = toLost && to.lostReason !== undefined;
    out.push({
      url: `/api/leads/${id}/blueprint/advance`,
      method: "POST",
      keys: withReason ? ["stage", "lostReason"] : ["stage"],
      body: {
        toStageKey: stage,
        remarks: "Stage changed in the sheet.",
        force: true,
        expectedStage: was.stage,
        ...(toLost ? { fields: { ...(withReason ? { lostReason: to.lostReason } : {}), lostAt: new Date().toISOString() } } : {}),
      },
    });
  }
  return out;
}

/** A client's changes as the client's own edit form sends them. */
export function clientRequests(id: string, to: Record<string, string>, was: Record<string, string>): SheetRequest[] {
  const keys = Object.keys(to);
  if (!keys.length) return [];
  const body: Record<string, unknown> = {};
  for (const k of keys) {
    const v = to[k];
    if (k === "city") {
      body.address = { city: v };
      body.addressAsOpened = { city: was.city ?? "" };
    } else if (k === "reviewFrequency") {
      body.reviewFrequency = v || null;
      body.reviewFrequencyDays = null;
    } else if (k === "email" || k === "name") body[k] = v;
    else body[k] = v || null;
  }
  return [{ url: `/api/investors/${id}`, method: "PATCH", body: { ...body, expected: pick(was, keys) }, keys }];
}
