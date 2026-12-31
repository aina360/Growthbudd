/**
 * Firm flag `proposerFromClient` (Investment Options, 2026-12-26): choosing the
 * client on a policy also fills its proposer — name, phone, email and "address
 * same as policyholder". A minor cannot propose, so theirs is the guardian.
 * Anything typed, or read off the policy document, is left alone. Pure.
 */
export const PROPOSER_FROM_CLIENT_FLAG = "proposerFromClient";

type Contact = { name?: string | null; phone?: string | null; whatsappPhone?: string | null; email?: string | null };
type ClientRecord = Contact & {
  investorCategory?: string | null;
  typeDetails?: { guardian?: { name?: string; mobile?: string; email?: string } } | null;
};
type Details = Record<string, any>;

const FIELDS = ["proposerName", "proposerPhone", "proposerEmail"] as const;
const ADDRESS = ["proposerAddressLine1", "proposerCity", "proposerState", "proposerPostalCode"] as const;
/** What the form filled by itself: the fields, the address tick, and whose details they are. */
export type FilledProposer = Partial<Record<(typeof FIELDS)[number], string>> & { same?: boolean; person?: string };

const text = (v: unknown) => (v == null ? "" : String(v).trim());
const nameKey = (v: unknown) =>
  text(v).toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim().replace(/^(mr|mrs|ms|miss|dr|shri|smt)\s+/, "");
const phoneOf = (c: Contact) => text(c.phone) || text(c.whatsappPhone);

/** The proposer a client's record gives. `guardian`: a minor's guardian, when they are a client too. */
export function proposerOf(client: ClientRecord, guardian?: Contact | null): Record<(typeof FIELDS)[number], string> {
  if (client.investorCategory === "minor") {
    const typed = client.typeDetails?.guardian ?? {};
    return {
      proposerName: text(guardian?.name) || text(typed.name),
      proposerPhone: (guardian ? phoneOf(guardian) : "") || text(typed.mobile),
      proposerEmail: text(guardian?.email) || text(typed.email),
    };
  }
  return { proposerName: text(client.name), proposerPhone: phoneOf(client), proposerEmail: text(client.email) };
}

/** Fill the proposer after a client is picked; a second pick replaces what the first one filled. */
export function fillProposer(details: Details, from: ReturnType<typeof proposerOf>, before: FilledProposer): { details: Details; filled: FilledProposer } {
  const next = { ...details };
  const filled: FilledProposer = { person: from.proposerName };
  const current = text(details.proposerName);
  const ours = current === "" || current === before.proposerName;
  // Somebody else is the proposer: their contact and address are not the client's.
  const someoneElse = !ours && nameKey(current) !== nameKey(from.proposerName);
  for (const k of FIELDS) {
    const cur = text(details[k]);
    const mine = before[k] !== undefined && cur === before[k];
    if (someoneElse ? mine : cur === "" || mine) {
      next[k] = someoneElse ? "" : from[k];
      if (!someoneElse && from[k]) filled[k] = from[k];
    }
  }
  if (someoneElse) {
    if (before.same) untick(next);
  } else if (from.proposerName) {
    const untouched = details.proposerSameAddress == null && ADDRESS.every((k) => !text(details[k]));
    if (untouched || (before.same && details.proposerSameAddress === true)) {
      next.proposerSameAddress = true;
      filled.same = true;
    }
  }
  return { details: next, filled };
}

function untick(details: Details) {
  delete details.proposerSameAddress; // not "no": the next client may tick it again
  for (const k of ADDRESS) details[k] = "";
}

/**
 * A policy document was read into the form (`merged` = the form with what it
 * read). When it names another proposer, the client's own phone, email and
 * address go; what the document itself says stays.
 */
export function proposerAfterDocument(merged: Details, read: Details, before: FilledProposer): Details {
  const next = { ...merged };
  const readAddress = ADDRESS.some((k) => text(read[k]));
  const other = text(read.proposerName) !== "" && nameKey(read.proposerName) !== nameKey(before.person);
  if (other) {
    for (const k of ["proposerPhone", "proposerEmail"] as const) {
      if (!text(read[k]) && before[k] && text(next[k]) === before[k]) next[k] = "";
    }
  }
  if (before.same && next.proposerSameAddress === true && (other || readAddress)) {
    untick(next);
    for (const k of ADDRESS) if (text(read[k])) next[k] = read[k];
  }
  return next;
}
