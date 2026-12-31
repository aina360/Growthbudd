/**
 * Booked business vs the RTA — the pure half, with no database, so the rules
 * are tested (tests/business-rta-match.test.ts) and lib/business/rta-match.ts
 * only loads and saves.
 *
 * A business entry line is what the team BOOKED the day Operations did the
 * work; the registrar's feed (CAMS / KFintech) says, days later, what actually
 * happened. For each line we look for the RTA transaction that settled it,
 * using only what both sides reliably carry:
 *
 *   - the same client;
 *   - the same kind of transaction: a lumpsum is settled by a purchase, a SIP
 *     by its first instalment, a redemption by a redemption, a SIP stop by the
 *     RTA's stop record;
 *   - the same scheme, compared by name — the feed carries the registrar's
 *     product codes, not AMFI's (lib/proposals/execution.ts schemeMatches);
 *     for a switch or STP either the target or the source scheme;
 *   - the same folio, when both sides name one (looseFolios: a CAMS check digit,
 *     "12345678/90", is not another folio, and "Fresh folio" is no folio);
 *   - a trade date from the day before the booking to SEARCH_DAYS after it;
 *   - and, where the line has an amount, an amount within a small tolerance:
 *     stamp duty (0.005%) and rounding on a purchase, exit load on a redemption.
 *
 * No registrar feed has a transaction for a stopped SIP. With stopEvidence a
 * SIP stop is settled by what the registrar does say: its register shows the
 * SIP ceased, or the instalments ended (the next one never came, though that
 * fund house's SIP feed reaches past its date).
 *
 * A transaction settles at most one line, and a processed record beats a
 * rejected one: a failed payment retried the next day is still business.
 *
 * Outcomes:
 *   confirmed       processed, amount agrees
 *   mismatch        processed, a different amount (Operations checks it)
 *   rejected        only rejected / failed records of the same amount — or, for
 *                   a SIP, a bounced first debit of the same amount
 *   pending         nothing yet, or a record still in flight at the RTA
 *   not_found       nothing, although the imported ledger reaches past the
 *                   firm's wait — no data is never "not found"
 *   not_applicable  a product or line the RTA never reports (PMS, AIF, SIF,
 *                   bonds …; a SIP top-up, which has no record of its own)
 */

import { schemeMatches } from "@/lib/proposals/execution";
import { BROKER_CHANGE_LABELS } from "./zoho-types";

export type RtaLineStatus = "pending" | "confirmed" | "mismatch" | "rejected" | "not_found" | "not_applicable";

/** How far after the business date a settling record is looked for. */
export const SEARCH_DAYS = 60;

/** The RTA transaction types that can settle each kind of booked line. */
export const RTA_TYPES_FOR_LINE: Readonly<Record<string, readonly string[]>> = {
  lumpsum: ["purchase", "lumpsum", "additional_purchase"],
  additional_purchase: ["purchase", "lumpsum", "additional_purchase"],
  sip: ["sip"],
  sip_stop: ["sip_stop", "sip_pause"],
  switch: ["switch"],
  stp: ["stp"],
  swp: ["swp"],
  redemption: ["redemption"],
};

/** Lines whose RTA record can take a month to appear wait longer (rtaSipNotFoundDays). */
const LONG_WAIT = new Set(["sip", "sip_stop"]);
const REDEEMS = new Set(["redemption", "swp"]);
const PROCESSED = new Set(["processed", "successful"]);
const REJECTED = new Set(["rejected", "failed", "cancelled"]);

export type MatchLine = {
  id: string;
  investorId: string | null;
  productType: string;
  /** YYYY-MM-DD */
  businessDate: string;
  txnType: string;
  /** The line's own type name where it has one, e.g. "COB". */
  typeLabel?: string | null;
  schemeName: string;
  fromSchemeName: string | null;
  folioNo: string | null;
  /** 0 when the line was keyed in units. */
  amount: number;
  frequency?: string | null;
  /** YYYY-MM-DD — when a booked SIP's first instalment falls due. */
  sipStart?: string | null;
};

/** A SIP the registrar's register shows as ended. */
export type MatchCeased = {
  sipId: string;
  investorId: string;
  schemeName: string | null;
  folioNumber: string | null;
  amount: number;
  /** YYYY-MM-DD — the cease date, else the day the register told us. */
  on: string;
  /** "CAMS", "KFintech". */
  who: string;
};

/** Everything known about stopped SIPs; absent = a stop waits for a feed record. */
export type StopEvidence = {
  ceased: MatchCeased[];
  /** Processed SIP instalments of these clients, from two months before the first stop. */
  debits: Array<MatchTxn & { amcName: string | null }>;
  /** Fund house → the last day its SIP instalments reach in the imported ledger. */
  reach: ReadonlyMap<string, string>;
};

export type MatchTxn = {
  id: string;
  investorId: string;
  type: string;
  status: string;
  /** YYYY-MM-DD — the trade date the ledger counts business on. */
  orderDate: string;
  amount: number | null;
  schemeName: string | null;
  folioNumber: string | null;
  reason: string | null;
};

/** A bounced SIP debit (sip_rejections). */
export type MatchBounce = {
  investorId: string;
  schemeName: string | null;
  folioNumber: string | null;
  /** YYYY-MM-DD */
  rejectionDate: string;
  amount: number;
  reason: string | null;
};

export type MatchSettings = {
  /** YYYY-MM-DD, India. */
  today: string;
  /** The last trade date the imported ledger reaches, or null with no ledger. */
  ledgerLast: string | null;
  notFoundDays: number;
  sipNotFoundDays: number;
  /** Transactions already settling OTHER lines — never used twice. */
  taken?: Iterable<string>;
  /** Read folios as people type them (folioKeys) and explain what a SIP waits for. */
  looseFolios?: boolean;
  stopEvidence?: StopEvidence;
};

export type LineOutcome = {
  lineId: string;
  status: RtaLineStatus;
  /** The date the outcome counts on: trade date, rejection date, or the day the wait ran out. */
  statusAt: string | null;
  rtaAmount: number | null;
  note: string | null;
  /** The transaction now linked to the line (none for not_found / not_applicable / a bounce). */
  txnIds: string[];
};

export function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const dayDistance = (a: string, b: string) =>
  Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000;

const normFolio = (f: string) => f.replace(/[^0-9a-z]/gi, "").toLowerCase();

/**
 * The folios a typed value names: "123, 456" is two, "12345678/90" is itself and
 * 12345678 (the registrar's check digit is not part of the number), and words
 * ("Fresh folio", "New") name none.
 */
export function folioKeys(f: string | null | undefined): string[] {
  const out = new Set<string>();
  for (const part of (f ?? "").split(/[,;&\n]+/)) {
    if ((part.match(/[0-9]/g)?.length ?? 0) < 4) continue;
    out.add(normFolio(part));
    const base = normFolio(part.split("/")[0]);
    if (base.length >= 4) out.add(base);
  }
  return [...out];
}

function foliosClash(a: string | null, b: string | null, loose = false): boolean {
  if (!loose) return !!a && !!b && normFolio(a) !== normFolio(b);
  const x = folioKeys(a), y = folioKeys(b);
  return x.length > 0 && y.length > 0 && !x.some((k) => y.includes(k));
}

const rupees = (n: number | null) =>
  n == null ? "—" : `₹${Math.round(n).toLocaleString("en-IN")}`;

/**
 * Does the RTA amount agree with the booked one? Nothing to compare (a line
 * keyed in units, a feed row without an amount) agrees.
 */
export function amountAgrees(booked: number, rta: number | null, lineType: string): boolean {
  if (!(booked > 0) || rta == null) return true;
  const share = REDEEMS.has(lineType) ? 0.02 : 0.01;
  return Math.abs(rta - booked) <= Math.max(10, booked * share);
}

/** The closest record: an agreeing amount first, then the nearest trade date. */
function best<T extends { amount: number | null }>(xs: T[], line: MatchLine, dateOf: (x: T) => string): T {
  return [...xs].sort((a, b) => {
    const aa = amountAgrees(line.amount, a.amount, line.txnType) ? 0 : 1;
    const bb = amountAgrees(line.amount, b.amount, line.txnType) ? 0 : 1;
    if (aa !== bb) return aa - bb;
    return dayDistance(dateOf(a), line.businessDate) - dayDistance(dateOf(b), line.businessDate);
  })[0];
}

/** Decide every line. Older bookings claim records first. */
export function settleLines(lines: MatchLine[], txns: MatchTxn[], bounces: MatchBounce[], s: MatchSettings): LineOutcome[] {
  const taken = new Set<string>(s.taken ?? []);
  const ordered = [...lines].sort((a, b) => a.businessDate.localeCompare(b.businessDate) || a.id.localeCompare(b.id));
  return ordered.map((line) => settleOne(line, txns, bounces, taken, s));
}

function settleOne(line: MatchLine, txns: MatchTxn[], bounces: MatchBounce[], taken: Set<string>, s: MatchSettings): LineOutcome {
  const none = { lineId: line.id, rtaAmount: null, txnIds: [] as string[] };
  if (line.productType !== "mutual_fund") {
    return { ...none, status: "not_applicable", statusAt: null, note: "Not a mutual fund — the RTA does not report it." };
  }
  if (BROKER_CHANGE_LABELS.includes(line.typeLabel ?? "")) {
    return { ...none, status: "not_applicable", statusAt: null, note: "A change of broker moves units already held; the RTA records no purchase." };
  }
  const types = RTA_TYPES_FOR_LINE[line.txnType];
  if (!types) {
    return {
      ...none, status: "not_applicable", statusAt: null,
      note: line.txnType === "sip_topup"
        ? "The RTA has no separate record of a SIP top-up."
        : "The RTA has no record of this kind of line.",
    };
  }
  if (!line.investorId) return waiting(line, s, "No client is linked to this entry, so it cannot be matched.");

  if (line.txnType === "sip_stop" && s.stopEvidence) {
    const stopped = settleStop(line, s.stopEvidence, taken, s);
    if (stopped) return stopped;
  }

  const from = addDays(line.businessDate, -1);
  const to = latest(addDays(line.businessDate, SEARCH_DAYS), firstDebitBy(line, s));
  const switchLike = line.txnType === "switch" || line.txnType === "stp";
  const candidates = txns.filter((t) =>
    !taken.has(t.id)
    && t.investorId === line.investorId
    && types.includes(t.type)
    && t.orderDate >= from && t.orderDate <= to
    && !foliosClash(line.folioNo, t.folioNumber, s.looseFolios)
    && (schemeMatches(line.schemeName, t.schemeName)
      || (switchLike && !!line.fromSchemeName && schemeMatches(line.fromSchemeName, t.schemeName))));

  const processed = candidates.filter((t) => PROCESSED.has(t.status));
  if (processed.length) {
    const t = best(processed, line, (x) => x.orderDate);
    taken.add(t.id);
    const agrees = amountAgrees(line.amount, t.amount, line.txnType);
    return {
      lineId: line.id, txnIds: [t.id], rtaAmount: t.amount, statusAt: t.orderDate,
      status: agrees ? "confirmed" : "mismatch",
      note: agrees ? null : `The RTA processed ${rupees(t.amount)} against ${rupees(line.amount)} booked.`,
    };
  }

  const inFlight = candidates.filter((t) => !PROCESSED.has(t.status) && !REJECTED.has(t.status));
  if (inFlight.length) {
    const t = best(inFlight, line, (x) => x.orderDate);
    taken.add(t.id);
    return { lineId: line.id, txnIds: [t.id], rtaAmount: t.amount, statusAt: null, status: "pending", note: "At the RTA, not processed yet." };
  }

  // The amount must agree here too. A failed payment is for the amount that was booked; a failure of
  // another amount is the client's older SIP or purchase in the same scheme, and calling this booking
  // rejected took its business out of the net figure on that day.
  const rejected = candidates.filter((t) => REJECTED.has(t.status) && amountAgrees(line.amount, t.amount, line.txnType));
  if (rejected.length) {
    const t = best(rejected, line, (x) => x.orderDate);
    taken.add(t.id);
    return {
      lineId: line.id, txnIds: [t.id], rtaAmount: t.amount, statusAt: t.orderDate, status: "rejected",
      note: t.reason ? `Rejected by the RTA: ${t.reason}` : "Rejected by the RTA.",
    };
  }

  if (line.txnType === "sip") {
    // A bounced first debit rejects a booked SIP. The amount must agree, so an
    // older SIP in the same scheme bouncing that month is not mistaken for it.
    const bounced = bounces.filter((b) =>
      b.investorId === line.investorId
      && b.rejectionDate >= from && b.rejectionDate <= to
      && !foliosClash(line.folioNo, b.folioNumber, s.looseFolios)
      && schemeMatches(line.schemeName, b.schemeName)
      && amountAgrees(line.amount, b.amount, line.txnType));
    if (bounced.length) {
      const b = best(bounced, line, (x) => x.rejectionDate);
      return {
        ...none, rtaAmount: b.amount, statusAt: b.rejectionDate, status: "rejected",
        note: b.reason ? `First SIP debit bounced: ${b.reason}` : "First SIP debit bounced.",
      };
    }
  }

  return waiting(line, s, null);
}

/** Nothing yet. Missing only once the wait is over AND the ledger reaches past it. */
function waiting(line: MatchLine, s: MatchSettings, note: string | null): LineOutcome {
  const wait = LONG_WAIT.has(line.txnType) ? s.sipNotFoundDays : s.notFoundDays;
  const due = latest(addDays(line.businessDate, wait), firstDebitBy(line, s));
  const none = { lineId: line.id, rtaAmount: null, txnIds: [] as string[] };
  if (s.today > due && !!s.ledgerLast && s.ledgerLast >= due) {
    return { ...none, status: "not_found", statusAt: due, note: note ?? `No RTA record ${Math.round(dayDistance(due, line.businessDate))} days after the business date.` };
  }
  return { ...none, status: "pending", statusAt: null, note: note ?? waitingFor(line, s) };
}

const latest = (a: string, b: string | null) => (b && b > a ? b : a);

/** A SIP that starts later than the usual wait is given until two weeks past its start. */
function firstDebitBy(line: MatchLine, s: MatchSettings): string | null {
  return s.looseFolios && line.txnType === "sip" && line.sipStart ? addDays(line.sipStart, 15) : null;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayText = (iso: string) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;

/** What a pending SIP line is waiting for, in the reader's words. */
function waitingFor(line: MatchLine, s: MatchSettings): string | null {
  if (!s.looseFolios) return null;
  if (line.txnType === "sip") return line.sipStart && line.sipStart >= s.today ? `First instalment due ${dayText(line.sipStart)}.` : "Waiting for the first instalment.";
  if (line.txnType === "sip_stop") return "Waiting for the registrar to show it stopped.";
  return null;
}

/** The same day next month (31 Jan → 28 Feb). */
function nextMonth(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(d, last))).toISOString().slice(0, 10);
}

/** How long before the entry a registrar may already have ended the SIP. */
const CEASED_BEFORE_DAYS = 31;
/** A stop takes up to a month to act: one more instalment after it is normal. */
const STOP_ACTS_WITHIN_DAYS = 35;

function settleStop(line: MatchLine, ev: StopEvidence, taken: Set<string>, s: MatchSettings): LineOutcome | null {
  const out = { lineId: line.id, rtaAmount: null, txnIds: [] as string[] };
  const same = (x: { investorId: string; schemeName: string | null; folioNumber: string | null; amount: number | null }) =>
    x.investorId === line.investorId
    && schemeMatches(line.schemeName, x.schemeName)
    && !foliosClash(line.folioNo, x.folioNumber, true)
    && amountAgrees(line.amount, x.amount, "sip");

  // 1. The registrar's own register.
  const from = addDays(line.businessDate, -CEASED_BEFORE_DAYS);
  const to = addDays(line.businessDate, SEARCH_DAYS);
  const ceased = ev.ceased
    .filter((c) => !taken.has(`sip:${c.sipId}`) && c.on >= from && c.on <= to && same(c))
    .sort((a, b) => dayDistance(a.on, line.businessDate) - dayDistance(b.on, line.businessDate))[0];
  if (ceased) {
    taken.add(`sip:${ceased.sipId}`);
    return { ...out, status: "confirmed", statusAt: ceased.on, note: `${ceased.who} shows this SIP stopped.` };
  }

  // 2. The instalments themselves (monthly SIPs: when the next one falls is known).
  if (line.frequency && line.frequency !== "monthly") return null;
  const debits = ev.debits.filter((d) => same(d) && d.orderDate >= addDays(line.businessDate, -SEARCH_DAYS));
  if (!debits.length) return null;
  const last = debits.reduce((a, b) => (b.orderDate > a.orderDate ? b : a));
  if (last.orderDate > addDays(line.businessDate, STOP_ACTS_WITHIN_DAYS)) {
    return waiting(line, s, `Still being debited: ₹${Math.round(last.amount ?? 0).toLocaleString("en-IN")} on ${dayText(last.orderDate)}.`);
  }
  const due = addDays(nextMonth(last.orderDate), 5);
  const reach = ev.reach.get(last.amcName ?? "");
  if (due > line.businessDate && reach && reach >= due) {
    return { ...out, status: "confirmed", statusAt: due, note: `No instalment since ${dayText(last.orderDate)}.` };
  }
  return null;
}
