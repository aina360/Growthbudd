/**
 * Pure helpers of the client form (../forms/investors.ts) — the rows of its
 * Nomination and Referrals repeaters and the 409 a PAN already in the CRM
 * gets. Kept apart from the UI so the rules are tested on their own.
 *
 * Nominees (commits 7791c611, c65a0974, e40eebbb): each carries an Aadhaar
 * (last 4 only). A firm with the `nomineeIdentityNumber` flag asks for an
 * Identity Type (Aadhaar Card, PAN Card, …) and an Identity Number in place of
 * the PAN, and no Aadhaar. What a nominee already holds is always sent back —
 * the server replaces the list, so a field the form does not show (a document
 * uploaded on the web, an Aadhaar saved before the firm switched layouts) would
 * otherwise be lost on an edit from the phone.
 *
 * Referrals (commit 90190380): a referral can be picked from the CRM — a
 * client or a lead, by name or PAN — and then carries `kind` + `refId`; typing
 * over the picked name makes it a typed name again.
 */

/** The per-firm switch for the nominee form's Identity Number layout. */
export const NOMINEE_IDENTITY_FLAG = "nomineeIdentityNumber";

/** The kinds of ID a nominee's Identity Number can be (the Identity Type dropdown). */
export const NOMINEE_ID_TYPES = ["Aadhaar Card", "PAN Card", "Passport", "Voter ID", "Driving License"] as const;

/** Copy of the web's second switch: Khushi Wealth's four kinds, no Voter ID. */
export const NOMINEE_FOUR_ID_TYPES_FLAG = "nomineeFourIdTypes";
export const NOMINEE_FOUR_ID_TYPES = ["PAN Card", "Passport", "Driving Licence", "Aadhaar Card"] as const;
const NOMINEE_ID_TYPE_VALUES: readonly string[] = [...NOMINEE_ID_TYPES, "Driving Licence"];

export function nomineeIdTypes(fourTypes: boolean): string[] {
  return [...(fourTypes ? NOMINEE_FOUR_ID_TYPES : NOMINEE_ID_TYPES)];
}

/** The server's limit on a nominee's PAN / Identity Number. */
export const NOMINEE_ID_MAX = 15;

const u = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const num = (v: unknown) => {
  const n = parseFloat(String(v));
  return Number.isFinite(n) ? n : undefined;
};
const size = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : undefined);

/** A form row → the API nominee (web NomineeSchema). */
export function nomineeBody(n: Record<string, any>) {
  const idType = NOMINEE_ID_TYPE_VALUES.includes(n.idType) ? (n.idType as string) : undefined;
  const aadhaar = typeof n.aadhaarLast4 === "string" && /^\d{4}$/.test(n.aadhaarLast4.trim()) ? n.aadhaarLast4.trim() : undefined;
  return {
    name: String(n.name ?? "").trim(),
    relation: u(n.relation),
    dob: u(n.dob),
    mobile: u(n.mobile),
    pan: u(n.pan)?.toUpperCase(),
    idType,
    sharePct: num(n.sharePct),
    aadhaarLast4: aadhaar,
    // Documents uploaded on the web ride along untouched.
    panDocKey: u(n.panDocKey),
    panDocName: u(n.panDocName),
    panDocMime: u(n.panDocMime),
    panDocSize: size(n.panDocSize),
    aadhaarDocKey: u(n.aadhaarDocKey),
    aadhaarDocName: u(n.aadhaarDocName),
    aadhaarDocMime: u(n.aadhaarDocMime),
    aadhaarDocSize: size(n.aadhaarDocSize),
  };
}

/** What the server would refuse in a nominee row, as one message (or null). */
export function nomineeRowsError(rows: any[] | undefined, identity: boolean): string | null {
  for (const n of rows ?? []) {
    if (!n?.name?.trim()) continue;
    const a = String(n.aadhaarLast4 ?? "").trim();
    if (a && !/^\d{4}$/.test(a)) return "A nominee's Aadhaar should be the last 4 digits";
    if (String(n.pan ?? "").trim().length > NOMINEE_ID_MAX) return `A nominee's ${identity ? "Identity Number" : "PAN"} can be ${NOMINEE_ID_MAX} characters at most`;
  }
  return null;
}

// ── Referrals ────────────────────────────────────────────────────────────────

export type ReferralKind = "client" | "lead";
export interface ReferralPick { kind: ReferralKind; id: string; name: string; phone: string | null; email: string | null }

/** A search row → the typeahead's value (the whole pick, so the row can be filled from it). */
export function encodeReferralPick(kind: ReferralKind, r: any): string {
  const pick: ReferralPick = { kind, id: String(r?.id ?? ""), name: String(r?.name ?? ""), phone: r?.phone ?? null, email: r?.email ?? null };
  return JSON.stringify(pick);
}

export function decodeReferralPick(raw: unknown): ReferralPick | null {
  if (typeof raw !== "string" || !raw) return null;
  try {
    const p = JSON.parse(raw);
    if ((p?.kind === "client" || p?.kind === "lead") && typeof p.id === "string" && p.id && typeof p.name === "string") return p;
  } catch { /* not a pick */ }
  return null;
}

/**
 * The Referrals rows after a change (the form's `derive`): a pick fills the
 * name, mobile and email (the pick's, else what was typed) and links the row;
 * typing over a picked name unlinks it. The client being edited is never their
 * own referral. Null when nothing changes.
 */
export function applyReferralPicks(rows: any[] | undefined, selfId?: string | null): any[] | null {
  if (!Array.isArray(rows)) return null;
  let changed = false;
  const out = rows.map((r) => {
    if (!r || typeof r !== "object") return r;
    if (r._client || r._lead) {
      changed = true;
      const h = decodeReferralPick(r._client || r._lead);
      const cleared = { ...r, _client: "", _lead: "" };
      if (!h || (h.kind === "client" && selfId && h.id === selfId)) return cleared;
      return { ...cleared, name: h.name, kind: h.kind, refId: h.id, mobile: h.phone || r.mobile || "", email: h.email || r.email || "", _pickedName: h.name };
    }
    if (r.kind && String(r.name ?? "") !== String(r._pickedName ?? "")) {
      changed = true;
      return { ...r, kind: "", refId: "", _pickedName: "" };
    }
    return r;
  });
  return changed ? out : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A form row → the API referral (web ReferralSchema); the link only when both halves are there. */
export function referralBody(r: Record<string, any>) {
  const linked = (r.kind === "client" || r.kind === "lead") && typeof r.refId === "string" && UUID.test(r.refId);
  return {
    name: String(r.name ?? "").trim(),
    relation: u(r.relation),
    mobile: u(r.mobile),
    email: u(r.email),
    note: u(r.note),
    kind: linked ? (r.kind as ReferralKind) : undefined,
    refId: linked ? (r.refId as string) : undefined,
  };
}

/** A saved referral → a form row (a picked one remembers the name it was picked with). */
export function referralRow(r: Record<string, any>) {
  return { ...r, _client: "", _lead: "", _pickedName: r?.kind ? String(r.name ?? "") : "" };
}

// ── A PAN already in the CRM (409 on create) ─────────────────────────────────

export interface ExistingClient { id: string | null; name: string | null; state: "trash" | "exited" | "active" }

/** The `existing` record of POST /api/investors' 409, or null when the body carries none. */
export function existingFrom409(body: any): ExistingClient | null {
  const e = body?.existing;
  if (!e || typeof e !== "object" || !["trash", "exited", "active"].includes(e.state)) return null;
  return { id: typeof e.id === "string" && e.id ? e.id : null, name: typeof e.name === "string" && e.name ? e.name : null, state: e.state };
}
