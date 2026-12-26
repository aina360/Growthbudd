/**
 * Which stored SIP an incoming SIP-register row IS — pure, used by processSipBook.
 *
 * A folio + scheme can hold SEVERAL registrations over time (and at once): a client
 * cancels a ₹2,000 SIP and starts a ₹5,000 one in the same scheme; or runs two SIPs
 * on different days. The register lists them all, cancelled ones too. Keying on
 * folio + scheme alone (the old rule) merged them into one row, so
 *   · a cancelled row stopped the live SIP beside it (book too LOW, ₹0 in the worst order),
 *   · two live SIPs collapsed into one (book too low), and
 *   · every re-import of a cancelled row added a fresh stopped copy.
 *
 * A registration is told apart by its START DATE (the day it was registered; it does not
 * change when the amount steps up). Where the file carries no start date the old
 * folio + scheme rule still applies. Registrations the CRM holds with no start date
 * (booked by hand, or imported from a report without one) are adopted rather than
 * duplicated.
 */

export type SipCandidate = {
  id: string;
  status: string;
  amount: number | null;
  /** YYYY-MM-DD, or null for a SIP held without one. */
  startDate: string | null;
  /** The "day of the month" the registrar gave, as imported. */
  sipDate: string | null;
  /** For a closed SIP: the day it closed (end date, else last change), YYYY-MM-DD. */
  closedBy: string | null;
};

export type SipRowFacts = {
  startDate?: string;
  amount: number;
  sipDate?: string;
  /** False for a registration the registrar shows cancelled (a cease date on or before today). */
  live: boolean;
};

export type FileFacts = {
  /** Start date → how many SIP-type rows of THIS file for the same folio + scheme carry it (live and cancelled). */
  starts: ReadonlyMap<string, number>;
  /** How many of those rows are live. */
  liveRows: number;
};

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** "2024-05-09" read the other way round ("2024-09-05") — an older CAMS import read 2/9 as 2 September. */
export function swapDayMonth(d: string): string | null {
  return ISO.test(d) ? `${d.slice(0, 4)}-${d.slice(8, 10)}-${d.slice(5, 7)}` : null;
}

export function sameStartDay(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  return a === b || a === swapDayMonth(b);
}

const amountClose = (a: number | null | undefined, b: number | null | undefined) => {
  const x = Number(a ?? 0);
  const y = Number(b ?? 0);
  return x > 0 && y > 0 && Math.abs(x - y) <= Math.max(x, y) * 0.01;
};

const dayText = (d?: string | null) => (d ?? "").trim().replace(/^0+(?=\d)/, "");
const daysEqual = (a?: string | null, b?: string | null) => dayText(a) === dayText(b);

/** Of several copies that could be this row: the live ones first, and among those the one with this amount. */
const nearest = (xs: SipCandidate[], amount: number): SipCandidate => {
  const live = xs.filter((c) => c.status === "active");
  const pool = live.length ? live : xs;
  return pool.find((c) => amountClose(c.amount, amount)) ?? pool[0];
};

/** Does the file itself list a registration that starts on `d` for this folio + scheme? */
const claimedByFile = (d: string | null, file: FileFacts) =>
  !!d && (file.starts.has(d) || (swapDayMonth(d) != null && file.starts.has(swapDayMonth(d) as string)));

export function matchRegistration(row: SipRowFacts, cands: SipCandidate[], file: FileFacts): SipCandidate | null {
  const D = row.startDate;
  const active = cands.filter((c) => c.status === "active");
  const closed = cands.filter((c) => c.status !== "active");

  // The file says nothing about when it started: the folio + scheme is all there is.
  // The same amount first (one of several), else the only / first active one.
  if (!D) {
    if (active.length) return active.find((c) => amountClose(c.amount, row.amount)) ?? active[0];
    // A cancelled row with no date must not reach for a closed row at random.
    return row.live ? (closed[0] ?? null) : null;
  }

  // 1. The same registration: the same start date. Live copy before a closed one.
  const same = cands.filter((c) => sameStartDay(c.startDate, D));
  if (same.length) {
    // Two registrations can start on the same day and differ in the day of the month they debit
    // (₹5,000 on the 5th, ₹3,000 on the 20th). The day then tells them apart; where the file lists
    // only one row for this start date a different day is the same SIP re-dated, not a second one.
    const day = (row.sipDate ?? "").trim();
    if (day) {
      const sameDay = same.filter((c) => daysEqual(c.sipDate, day));
      if (sameDay.length) return nearest(sameDay, row.amount);
      if ((file.starts.get(D) ?? 0) > 1 && same.every((c) => !!c.sipDate)) return null;
    }
    return nearest(same, row.amount);
  }

  // A closed SIP held without a start date is the same registration when it began
  // before the day that SIP closed.
  const legacyClosed = closed.find((c) => !c.startDate && c.closedBy && D <= c.closedBy);

  if (!row.live) {
    // A cancelled row only ever stops ITS OWN registration. The one exception is a SIP the CRM holds
    // with no start date, when it is the only live one and the file lists nothing live for this
    // folio + scheme — then it is that registration.
    const undated = active.filter((c) => !c.startDate);
    if (undated.length === 1 && file.liveRows === 0) return undated[0];
    return legacyClosed ?? null;
  }

  // 2. A live registration the CRM has not seen under this start date.
  //    · a SIP held without a start date is adopted (and given this one);
  //    · or the same SIP re-dated at the registrar (same amount, same day of the month) that the
  //      file does not otherwise list. Anything else is a NEW registration, kept beside the others.
  const undated = active.filter((c) => !c.startDate);
  if (undated.length === 1) return undated[0];
  const redated = active.filter(
    (c) => c.startDate && !claimedByFile(c.startDate, file) && amountClose(c.amount, row.amount) && daysEqual(c.sipDate, row.sipDate),
  );
  if (redated.length === 1) return redated[0];
  return legacyClosed ?? null;
}

/**
 * The order a register's rows are applied in, and the rows that repeat another — pure.
 *
 * A SIP is often rejected and registered again with the SAME start date, day and amount, and the
 * register lists both. Nothing on the two rows tells them apart but the status, so read in file
 * order the rejected row stopped the LIVE SIP stored by an earlier import, and the live row then
 * found it closed and left it closed: the book lost that SIP on the second import and never got it
 * back (found 26 Dec 2026). So the live rows go first and each one CLAIMS the stored SIP it is; a
 * stopped row may only stop a SIP no live row of the same file has claimed.
 *
 * Claiming also keeps two live SIPs of one start date and day (₹5,000 and ₹3,000) from being
 * written over each other. Only a row that repeats a live one in every detail is a repeat, and not
 * even that when the registrar numbers them differently.
 */
export type RegisterRowFacts = {
  folio: string;
  scheme: string;
  startDate?: string;
  sipDate?: string;
  amount: number;
  /** The registrar's number for the registration, when the file has one. */
  registrationNo?: string;
  kind: "transfer" | "live" | "ended";
};

export function planRegister(rows: readonly RegisterRowFacts[]): { order: number[]; repeats: Set<number> } {
  const rank = { transfer: 0, live: 1, ended: 2 } as const;
  const order = rows.map((_, i) => i).sort((a, b) => rank[rows[a].kind] - rank[rows[b].kind] || a - b);
  const repeats = new Set<number>();
  const seen = new Map<string, Set<string>>();
  rows.forEach((r, i) => {
    if (r.kind !== "live" || !r.folio || !r.scheme) return;
    const key = [r.folio, r.scheme, r.startDate ?? "", dayText(r.sipDate), r.amount].join("|");
    const no = (r.registrationNo ?? "").trim();
    const nos = seen.get(key);
    if (!nos) seen.set(key, new Set([no]));
    else if (!no || nos.has("") || nos.has(no)) repeats.add(i);
    else nos.add(no);
  });
  return { order, repeats };
}

/**
 * A SIP the CRM holds CLOSED and the register lists LIVE: may it be opened again?
 *
 *   · it was closed in the registrar's own words ("KFintech: Process Rejection"), and the registrar
 *     now lists it live — its latest word stands;
 *   · it was completed because its term was over, and the register now gives it a later term.
 *
 * One a person stopped, or closed for any other reason, stays closed.
 */
export function reopensOnRegister(
  held: { status: string; remarks: string | null; endDate: string | null },
  row: { endDate?: string },
  today: string,
): boolean {
  if (/^(CAMS|KFintech|Registrar): /.test(held.remarks ?? "")) return held.status === "stopped" || held.status === "completed";
  return held.status === "completed" && !!held.endDate && held.endDate < today && !!row.endDate && row.endDate >= today;
}
