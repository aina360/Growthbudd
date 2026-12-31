/**
 * CAMS / KFintech reverse-feed parser.
 *
 * The "reverse feed" is a daily flat file each MFD receives from CAMS +
 * KFintech containing every transaction across the AMCs they service.
 * Format: pipe-delimited (CAMS) or comma-delimited (KFintech), with ~30
 * fields per row including PAN, folio, scheme, transaction type, amount,
 * units, NAV, date, reason code for failures.
 *
 * This module parses one batch and emits canonical events to events_outbox.
 * The reconciliation engine (workers/reconciler.ts — TBD) then three-way
 * matches against (a) our CRM-recorded transaction and (b) the exchange
 * order status to flag drift.
 *
 * Real-world wiring:
 *   - Receive feed via SFTP or email attachment (per-tenant credentials in
 *     compliance vault)
 *   - Decompress (.zip / .gz) and pipe through parseCamsFeed / parseKfintechFeed
 *   - For each canonical row, upsert transaction (idempotency key = order_id),
 *     emit 'transaction.created.<type>' or 'transaction.failed.<reason>' events
 */

import { createHash } from "node:crypto";
import { z } from "zod";
import { parseCsv } from "@/lib/rta/csv";

export type CanonicalTransaction = {
  externalRef: string;
  pan: string;
  folioNumber: string;
  /** First holder's name, when the feed carries it. Used to name an investor
   *  created from the feed itself when the folio master has not arrived. */
  investorName?: string;
  amcCode: string;
  schemeCode: string;
  schemeName: string;
  type: "lumpsum" | "sip" | "stp" | "swp" | "redemption" | "switch" | "dividend_payout" | "dividend_reinvest";
  direction: "inflow" | "outflow";
  amount: number;
  units: number;
  nav: number;
  orderDate: string; // YYYY-MM-DD
  settlementDate?: string;
  status: "successful" | "rejected" | "failed" | "pending";
  reasonCode?: string;
  reasonDescription?: string;
  /** The registrar reversing an earlier transaction (a bounced instalment,
   *  a cancelled purchase) — see reversalOf(). Stored, never counted. */
  isReversal?: boolean;
  /** What the registrar actually wrote, signs included, kept on the stored
   *  transaction so a questionable row can be traced back to its file. */
  raw?: { type: string; desc?: string; sub?: string; amount: string; units: string; status?: string; reason?: string };
};

/**
 * Is this row the registrar REVERSING an earlier transaction?
 *
 * A reversal arrives as its own row with its own transaction number and a
 * negative amount and/or negative units. This parser stores the amount as an
 * absolute value, so a reversed SIP instalment read as a SECOND purchase:
 * Sandeep Garg's book held 1,072 lumpsum rows with negative units worth
 * Rs 31.28 Cr, all counted as new money (29 Oct 2026). A purchase never allots
 * negative units, so a negative sign on a purchase-type row IS a reversal.
 *
 * Switch and STP legs are different: their out-leg legitimately carries
 * negative units, so for them the sign only settles the DIRECTION (handled by
 * the caller) and only the word "reversal" marks a reversal.
 */
export function reversalOf(
  type: CanonicalTransaction["type"],
  direction: "inflow" | "outflow",
  rawAmount: number,
  rawUnits: number,
  textBlob: string,
): boolean {
  const saysReversal = /REVERS|\bRVRS|\bREV\b/.test(textBlob.toUpperCase());
  if (type === "switch" || type === "stp") return saysReversal;
  const negative = rawAmount < 0 || rawUnits < 0;
  if ((type === "lumpsum" || type === "sip" || type === "dividend_reinvest") && direction === "inflow") {
    return negative || saysReversal;
  }
  return saysReversal;
}

const CAMS_TRANSACTION_TYPES: Record<string, CanonicalTransaction["type"]> = {
  PURCHASE: "lumpsum",
  ADDPURCH: "lumpsum",
  SIP: "sip",
  SIP_INSTL: "sip",
  REDEMPTION: "redemption",
  STPOUT: "stp",
  SWPOUT: "swp",
  DIVPAYOUT: "dividend_payout",
  DIVREINVEST: "dividend_reinvest",
};

/**
 * Classify a transaction from the raw type code (CAMS `trxntype` like P234ES /
 * R1 / TICOB, KFin `Transaction Head` P/R/S) PLUS the human description
 * (`Transaction Description` = "Systematic Investment" / "Redemption" / …) and
 * the sub-type (SIN/FUL/ADD). Real feeds use dozens of internal codes, so we
 * classify by keyword + leading letter rather than an exhaustive table.
 */
export function classifyTransactionType(
  typeRaw: string,
  descRaw = "",
  subRaw = ""
): CanonicalTransaction["type"] {
  const code = (typeRaw ?? "").toUpperCase().trim();
  const blob = `${code} ${(descRaw ?? "").toUpperCase()} ${(subRaw ?? "").toUpperCase()}`;
  if (CAMS_TRANSACTION_TYPES[code]) return CAMS_TRANSACTION_TYPES[code];
  if (/\bSWP\b|SYSTEMATIC WITHDRAW/.test(blob)) return "swp";
  if (/\bSTP\b|SYSTEMATIC TRANSFER/.test(blob)) return "stp";
  if (/SWITCH|TICOB|TOCOB|\bSWI\b|\bSWO\b|\bSW\b/.test(blob)) return "switch";
  if (/DIV.*(REINV|RIN)|REINVEST/.test(blob)) return "dividend_reinvest";
  if (/DIV.*(PAYOUT|PAID)|DIVIDEND/.test(blob)) return "dividend_payout";
  if (/REDEM|REPURCH|\bFUL\b|\bRED\b|^R\d|^R$/.test(blob)) return "redemption";
  if (/SIP|SYSTEMATIC|INSTAL|\bSIN\b/.test(blob)) return "sip";
  if (/PURCH|SUBSCR|\bADD\b|\bNEW\b|^P/.test(blob)) return "lumpsum";
  return "lumpsum";
}

/**
 * Which way the money moved.
 *
 * `classifyTransactionType` deliberately collapses both legs of a switch into
 * one type — TICOB (switch IN) and TOCOB (switch OUT) are both "switch", and
 * likewise for STP. Deriving direction from that collapsed type therefore made
 * EVERY switch and STP an inflow, so money leaving a scheme was counted as new
 * money entering the book. Measured on VSN Financial Services: 1,666 switch
 * rows, every one of them an inflow, none an outflow — Rs 39.56 Cr of movement
 * booked as fresh investment, which is why Total Investment sat above AUM.
 *
 * So read the raw registrar code, which still distinguishes the legs, and fall
 * back to the collapsed type only when it says nothing either way.
 */
export function directionFor(
  ourType: CanonicalTransaction["type"],
  typeRaw: string,
  descRaw = "",
  subRaw = ""
): "inflow" | "outflow" {
  const blob = `${(typeRaw ?? "").toUpperCase()} ${(descRaw ?? "").toUpperCase()} ${(subRaw ?? "").toUpperCase()}`;

  // Explicit out-leg markers. TOCOB = "transfer out of common order book";
  // SWO / "SWITCH OUT" / "STP OUT" are the plain-language equivalents.
  if (/\bTOCOB\b|\bSWO\b|SWITCH[\s_-]*OUT|STP[\s_-]*OUT|TRANSFER[\s_-]*OUT|\bOUT\b/.test(blob)) return "outflow";
  // Explicit in-leg markers.
  if (/\bTICOB\b|\bSWI\b|SWITCH[\s_-]*IN|STP[\s_-]*IN|TRANSFER[\s_-]*IN|\bIN\b/.test(blob)) return "inflow";

  // Unambiguous by type alone.
  if (ourType === "redemption" || ourType === "swp" || ourType === "dividend_payout") return "outflow";

  // A switch or STP leg we cannot identify keeps the historical reading. Not
  // because it is right — it is a coin flip — but because `direction` also
  // drives unit netting in valuation (inflow adds units, outflow subtracts), so
  // flipping it on a guess would move holdings as well as the investment total,
  // in a direction nothing here has verified. The money-in figure is corrected
  // where it is actually computed instead: GROSS_TYPES in lib/metrics/business.ts
  // excludes switches and STPs from gross investment outright, since neither is
  // ever new money whichever leg it is.
  return "inflow";
}

/**
 * Which leg of a systematic transfer a row is, from the registrar's own words
 * (flag `rtaSystematicLegs`, Investment Options 2026-12-08). Null when the row
 * is not one — the ordinary classification then stands.
 *
 * CAMS writes an STP's two legs as a switch: the source scheme's row has code
 * `SO…` ("Partial Switch Out") and nature "Systematic - To <target> …", the
 * target's `SI…` ("Switch In") and "Systematic - From <source> …". The plain
 * classifier saw "SYSTEMATIC" and booked BOTH as a SIP coming in, so money
 * leaving the source read as a SIP into it (IO: 36,000 legs, about Rs 26 Cr
 * each way). Franklin's legs say "Systematic FTI …" with the same codes.
 * KFintech spells it "S T P In" / "S T P Out" and was booked as a lump sum.
 *
 * With no nature at all (a CAMS file whose column the importer could not
 * name), an `SO…` / `SI…` code still says which way the money went; whether it
 * was a one-off switch or an STP it cannot say, so it is a switch.
 */
export function systematicLegOf(
  code: string,
  desc: string,
  feed: "cams" | "kfin" | string,
): { type: "stp" | "switch"; direction: "inflow" | "outflow" } | null {
  const c = (code ?? "").toUpperCase().trim();
  const d = (desc ?? "").toUpperCase().replace(/\s+/g, " ").trim();
  const words = d.replace(/\bS T P\b/g, "STP");
  if (/^STP OUT\b/.test(words)) return { type: "stp", direction: "outflow" };
  if (/^STP IN\b/.test(words)) return { type: "stp", direction: "inflow" };
  if (/^SYSTEMATIC\b/.test(d)) {
    if (/^SO/.test(c) || / - ?TO /.test(d)) return { type: "stp", direction: "outflow" };
    if ((/^SI/.test(c) && c !== "SIN") || / - ?FROM /.test(d)) return { type: "stp", direction: "inflow" };
    return null;
  }
  if (!d && feed === "cams") {
    if (/^SO/.test(c)) return { type: "switch", direction: "outflow" };
    if (/^SI/.test(c) && c !== "SIN") return { type: "switch", direction: "inflow" };
  }
  return null;
}

/** Detect the delimiter of a decoded feed line (decoder emits pipe). */
export function detectDelimiter(line: string): "|" | "\t" | "," {
  const pipes = (line.match(/\|/g) ?? []).length;
  const tabs = (line.match(/\t/g) ?? []).length;
  const commas = (line.match(/,/g) ?? []).length;
  if (pipes >= commas && pipes >= tabs && pipes > 0) return "|";
  if (tabs >= commas && tabs > 0) return "\t";
  return ",";
}

/** A feed header row carries a folio and/or PAN column plus a scheme column. */
function looksLikeFeedHeader(line: string): boolean {
  const u = line.toUpperCase();
  // `ACNO` covers KFintech's dBASE `TD_ACNO` (the folio) — `\bPAN\b` does NOT
  // match its `PAN1` column, so without ACNO a DBF header is only recognised by
  // the incidental `CLIENTID` field.
  const hasKey = /\bFOLIO\b|FOLIO_NO|FOLIONO|FOLIO NUMBER|ACCOUNT NUMBER|FOLIOCHK|ACNO|\bPAN\b|CLIENT/.test(u);
  const hasScheme = /SCHEME|PRODUCT|FUND|PRODCODE/.test(u);
  return hasKey && hasScheme;
}

/**
 * Parse a CAMS distributor feed (pipe-delimited).
 * Spec subset — real file has 40+ fields; we extract the ones we need.
 */
/**
 * Column aliases per canonical field.
 *
 * The `TD_*` / `FMCODE` / `FUNDDESC` names are KFintech's legacy **dBASE** field
 * names, used in the `.dbf` payload of MFSD307 ("Investor transactions feed").
 * Some mailback subscriptions deliver that DBF instead of a headed CSV; without
 * these aliases NOTHING matched, `parseReverseFeed` fell back to the positional
 * DEFAULT_CAMS_MAP, and column 1/2 were read as folio/PAN — which in a DBF are
 * `TD_FUND` (the 3-digit AMC code) and `TD_ACNO` (the real folio). Every row then
 * failed folio lookup with "not in client master" and the file imported 0 rows.
 * Seen in production for VSN Financial Services (19 files, 369 rows lost).
 *
 * NOTE: matching is exact-after-normalisation (non-alphanumerics stripped), and
 * `buildHeaderIndexMap` scans the HEADER in order, so an earlier column wins.
 * That is deliberate here: `TRNSTAT` (col 11, the txn status) must beat `STATUS`
 * (col 59, which holds the investor category "INDIVIDUAL"), and `PAN1` is the
 * primary holder while `PAN2`/`PAN3` are joint holders we must NOT pick up.
 */
export const HEADER_ALIASES: Record<string, string[]> = {
  amcCode: ["AMC", "AMC_CODE", "AMCCOD", "AMC_NAME", "AMC NAME", "FMIM_CODE", "AMC_CD", "FUND", "FUND CODE", "TD_FUND"],
  folioNumber: ["FOLIO", "FOLIO_NO", "FOLIO_NUM", "FOLIONO", "FOLIO NO", "FOLIO NUM", "FOLIONUM", "FOL_NO", "FOLIO NUMBER", "ACCOUNT NUMBER", "ACCOUNT NO", "FOLIOCHK", "ACNO", "TD_ACNO"],
  pan: ["PAN", "INV_PAN", "PAN_NO", "PAN NO", "PAN_NUM", "PAN NUM", "INVPAN", "PAN_NUMBER", "PAN NUMBER", "PAN1", "PAN_PEKRN"],
  // KFintech dBASE calls it INVNAME; CAMS feeds vary. Needed so a transaction
  // that arrives before its folio master can still name the investor.
  investorName: ["INVNAME", "INV_NAME", "INVESTOR NAME", "INVESTOR_NAME", "FIRST HOLDER", "FIRST_HOLDER", "HOLDER NAME", "HOLDER_NAME", "INVESTORNAME", "BENEFICIARY NAME"],
  schemeCode: ["SCH_CODE", "SCHEME_CODE", "SCHEME CODE", "PRODUCT_CODE", "PRODUCT CODE", "SCHCOD", "PRODCODE", "SCH_CD", "PRODUCT", "SCHEME", "FMCODE"],
  // Not plain `SCHEME`: in KFintech's MFSD307 that column is the 2-letter
  // scheme code ("EQ", "FM"), and as an alias it beat `FUNDDESC` whenever it came
  // first — 80k transactions were stored named "EQ". It is a fallback below.
  schemeName: ["SCH_NAME", "SCHEME_NAME", "SCHEME NAME", "PRODUCT_NAME", "PRODUCT NAME", "SCHNAME", "PRODNAME", "FUND DESCRIPTION", "FUND_DESCRIPTION", "FUNDDESC"],
  type: ["TR_TYPE", "TXN_TYPE", "TRANS_TYPE", "TRTYPE", "TXNTYPE", "TRANSTYPE", "TYPE", "TRANSACTION TYPE", "TRANSACTION HEAD", "TRANSACTION_HEAD", "TRXN_TYPE", "TD_TRTYPE"],
  typeDesc: ["TRANS_DESC", "TRANS DESCRIPTION", "TRANSACTION DESCRIPTION", "TRANSACTION_DESCRIPTION", "TXN_DESC_CAMS", "TRXN_NATURE", "TRDESC"],
  typeSub: ["TRANSACTION SUB", "TRANSACTION_SUB", "TRXNSUBTYP", "SUB_TYPE", "TRANSACTION_TYPE"],
  orderDate: ["TR_DATE", "TXN_DATE", "TRANS_DATE", "TRDATE", "TXNDATE", "TRANSDATE", "DATE", "POST_DATE", "POST DATE", "TXN_DT", "TRANSACTION DATE", "TRADDATE", "TRAD DATE", "TRADE DATE", "TRADE_DATE_TIME", "TD_TRDT", "TRXN_DATE", "TRXN_DT", "TRAN_DATE"],
  amount: ["AMOUNT", "AMT", "TXN_AMT", "TXN_AMOUNT", "TRANS_AMT", "PURCHASE_AMOUNT", "RED_AMOUNT", "PLOT_AMOUNT", "AMOUNT (IN RS.)", "AMOUNT IN RS", "NET_AMOUNT", "GROSS AMOUNT", "TD_AMT"],
  units: ["UNITS", "UNIT", "QTY", "QUANTITY", "NO_OF_UNITS", "NO OF UNITS", "PLOT_UNITS", "TD_UNITS"],
  nav: ["NAV", "RATE", "NAV_PUR", "NAV_RATE", "PUR_NAV", "ALLOT_NAV", "ALLOTNAV", "PRICE", "PURPRICE", "TD_NAV"],
  externalRef: ["ORDER_REF", "REF_NO", "REF NO", "TXN_ID", "TXN ID", "TXN_REF", "TXN REF", "REF_NUM", "REF NUM", "TRANSACTION NUMBER", "TRANSACTION ID", "TRXNNO", "TRXN_NO", "TRANSACTION_ID", "TRANSACTION_NUMBER", "UNQNO"],
  status: ["STATUS", "TR_STATUS", "TXN_STATUS", "STATUS_DESC", "STATUS DESC", "TRANSACTION STATUS", "TRXNSTAT", "ORDER STATUS", "TRNSTAT", "TRXN_STATUS", "TRANS_STATUS"],
  reasonCode: ["REASON_CODE", "REJ_CODE", "REJECT_CODE", "REASON CODE", "REJ CODE", "REJ_REASON", "REJ REASON", "ORDER REMARK", "REMARKS", "NCTREMARKS", "REASON", "REJECT_REASON", "REJECTION_REASON", "REJ_REMARKS", "RETURN_REASON", "FAIL_REASON", "ERROR_DESC"],
};

export const DEFAULT_CAMS_MAP: Record<string, number> = {
  amcCode: 0,
  folioNumber: 1,
  pan: 2,
  schemeCode: 4,
  schemeName: 5,
  type: 6,
  orderDate: 7,
  amount: 8,
  units: 9,
  nav: 10,
  externalRef: 11,
  status: 12,
  reasonCode: 13,
};

export function buildHeaderIndexMap(headerRow: string[], aliases = HEADER_ALIASES): Record<string, number> {
  const map: Record<string, number> = {};
  const normalizedHeaders = headerRow.map(h => h.trim().toUpperCase().replace(/[^A-Z0-9]/g, ""));

  for (const [field, aliasList] of Object.entries(aliases)) {
    const aliasSet = new Set(aliasList.map(a => a.toUpperCase().replace(/[^A-Z0-9]/g, "")));
    const idx = normalizedHeaders.findIndex(h => aliasSet.has(h));
    if (idx !== -1) {
      map[field] = idx;
    }
  }
  return map;
}

function normaliseFeedStatus(s: string): CanonicalTransaction["status"] {
  const u = (s ?? "").toUpperCase().trim();
  if (["ALLOTTED", "SUCCESS", "SUCCESSFUL", "Y", "YES", "PROCESSED", "CONFIRMED"].includes(u)) return "successful";
  if (["REJECTED", "AUTO REJECTED", "REJECT"].includes(u)) return "rejected";
  if (["FAILED", "FAILURE", "BOUNCE", "BOUNCED"].includes(u)) return "failed";
  // The registrars word a bounce many ways ("REJ", "REJECTED BY BANK", "SIP DISHONOURED",
  // "UNSUCCESSFUL", "PAYMENT FAILED"). Anything else fell to "successful" below, so a bounced SIP
  // was counted as money collected and never reached the SIP Rejections page.
  if (/^REJ|REJECT/.test(u)) return "rejected";
  if (/FAIL|BOUNC|DISHON|UNSUCC|RETURN|UNPAID|NOT\s*(HONOUR|HONOR|ALLOT|PROCESS)|INSUFFICIENT|INVALID|INELIGIBLE|REF\s*TO\s*DRAWER/.test(u)) return "failed";
  if (["PENDING", "N", "INITIATED", "AWAITED"].includes(u)) return "pending";
  return "successful"; // a posted reverse-feed row is, by definition, processed
}

/**
 * Some feeds carry a bounce in the transaction's own TYPE text ("SIP Rejection", "Systematic
 * Investment - Dishonoured", "NACH Return") and leave the status column saying processed.
 * Read as processed, a bounced SIP never reached the SIP Rejections page. Only a row the status
 * column left at "successful" is changed, and never a reversal (it has its own handling).
 */
const TYPE_TEXT_BOUNCE = /REJECT|DISHON|BOUNC|NACH\s*RETURN|ECS\s*RETURN|RETURNED\s*(BY|FROM)?\s*BANK|UNSUCCESS|PAYMENT\s*FAIL|DEBIT\s*FAIL|(SIP|SYSTEMATIC|INSTAL?L?MENT)[^|]*(FAIL|UNPAID)/;
export function statusWithTypeText(
  status: CanonicalTransaction["status"],
  typeText: string,
  isReversal: boolean,
): CanonicalTransaction["status"] {
  if (status !== "successful" || isReversal) return status;
  const u = typeText.toUpperCase();
  if (/REJECT/.test(u)) return "rejected";
  return TYPE_TEXT_BOUNCE.test(u) ? "failed" : status;
}

/**
 * Unified reverse-feed parser. The decoder normalises every upload (CAMS xls,
 * KFin csv/xlsx, etc.) to pipe-delimited text, so we auto-detect the delimiter
 * (pipe / comma / tab), find the header row, build a column map from the
 * (greatly expanded) alias table, and classify each row by code + description.
 * PAN may be absent (folio-keyed feeds) — the processor resolves by folio then.
 */
export type ReverseFeedOptions = {
  /** Read systematic-transfer legs as STPs (see systematicLegOf) and CAMS's
   *  10-character `TRXN_NATUR` column. Flag `rtaSystematicLegs`. */
  systematicLegs?: boolean;
  /** Filled with the lines that held data but could not be read as a transaction (1-based data row). */
  unread?: number[];
};

export function parseReverseFeed(text: string, refPrefix = "feed", opts: ReverseFeedOptions = {}): CanonicalTransaction[] {
  const rows: CanonicalTransaction[] = [];
  const lines = text.split(/\r?\n/);
  if (!lines.length) return rows;

  const delim = detectDelimiter(lines.find((l) => l.trim() !== "") ?? "");
  const split = (line: string) => (delim === "," ? parseCsvRow(line) : line.split(delim));

  let dataStart = 0;
  let indexMap: Record<string, number> = DEFAULT_CAMS_MAP;
  if (looksLikeFeedHeader(lines[0] ?? "")) {
    dataStart = 1;
    indexMap = buildHeaderIndexMap(
      split(lines[0]),
      // A dBASE file cuts a column name to 10 characters: CAMS's TRXN_NATURE
      // arrives as TRXN_NATUR, so its rows had no nature at all.
      opts.systematicLegs ? { ...HEADER_ALIASES, typeDesc: [...HEADER_ALIASES.typeDesc, "TRXN_NATUR"] } : HEADER_ALIASES,
    );
    // A file whose only scheme column is `SCHEME` (some CAMS layouts put the
    // name there) still gets a name — but only once the precise aliases failed.
    if (indexMap.schemeName === undefined) {
      const generic = buildHeaderIndexMap(split(lines[0]), { schemeName: ["SCHEME"] });
      if (generic.schemeName !== undefined && generic.schemeName !== indexMap.schemeCode) indexMap.schemeName = generic.schemeName;
    }
    // If alias matching found nothing useful, fall back to positional defaults.
    if (indexMap.folioNumber === undefined && indexMap.pan === undefined) {
      indexMap = { ...DEFAULT_CAMS_MAP, ...indexMap };
    }
  }
  const maxIdx = Math.max(0, ...Object.values(indexMap));

  // Decide D/M vs M/D ONCE for the whole file (see detectDateOrder). Bounded to
  // the first slice of data rows so a 100k-row feed doesn't pay for a second
  // full split — a handful of rows with a day > 12 settles it, and a file that
  // never disambiguates keeps the D/M/Y default either way.
  const dateIdx = indexMap.orderDate;
  let dateOrder: DateOrder = "dmy";
  if (dateIdx !== undefined) {
    const samples: string[] = [];
    for (let i = dataStart; i < lines.length && samples.length < 5000; i++) {
      const line = lines[i];
      if (!line || !line.trim()) continue;
      const cols = split(line);
      const v = cols[dateIdx];
      if (v) samples.push(v.trim());
    }
    dateOrder = detectDateOrder(samples, { usClock: refPrefix === "cams" });
  }

  // A file with no transaction-number column used to key each row on its LINE
  // NUMBER (`cams_12`), so line 12 of the next such file overwrote line 12 of
  // this one — a different client's transaction. Key such rows on what they
  // are instead (folio, scheme, date, type, amount, units, NAV), counting
  // identical rows so two genuine twins in one file stay two.
  const seenNatural = new Map<string, number>();

  for (let i = dataStart; i < lines.length; i++) {
    const line = lines[i];
    if (!line || !line.trim()) continue;
    const cols = split(line);
    const val = (field: string) =>
      indexMap[field] === undefined ? "" : (cols[indexMap[field]] ?? "").trim();
    // A line shorter than the header has lost its empty cells at the end (an exporter trims them), not
    // its data: read it as long as it says whose it is, when, and how much. Every short line used to be
    // dropped with nothing said, so a file read "completed" with transactions missing.
    if (cols.length <= maxIdx) {
      // (a "Total" line is short too: it names no folio, and its date cell holds no date)
      const whole = /\d/.test(val("folioNumber") || val("pan"))
        && /^\d{4}-\d{2}-\d{2}$/.test(val("orderDate") ? normalizeDate(val("orderDate"), dateOrder) : "")
        && (val("amount") || val("units"));
      if (!whole) {
        if (cols.filter((c) => c.trim()).length >= 4 && !cols.some((c) => /^\s*(grand\s*|sub\s*)?totals?\b/i.test(c))) opts.unread?.push(i - dataStart + 1);
        continue;
      }
    }

    const ourType = classifyTransactionType(val("type"), val("typeDesc"), val("typeSub"));
    let direction = directionFor(ourType, val("type"), val("typeDesc"), val("typeSub"));

    const folioNumber = val("folioNumber");
    const pan = val("pan");
    if (!folioNumber && !pan) {
      // A total or footer has a few cells; a line full of data with nobody named on it is worth saying.
      if (val("orderDate") && val("amount") && val("schemeCode")) opts.unread?.push(i - dataStart + 1);
      continue;
    }

    const amountRaw = val("amount");
    const unitsRaw = val("units");
    const amountSigned = parseFloat(amountRaw.replace(/[, ]/g, "")) || 0;
    const unitsSigned = parseFloat(unitsRaw.replace(/[, ]/g, "")) || 0;
    // A switch / STP leg whose units are negative is the OUT leg, whatever its
    // code said: directionFor falls back to "inflow" when the text names no
    // leg, which booked money leaving a scheme as money entering it.
    if ((ourType === "switch" || ourType === "stp") && (unitsSigned < 0 || amountSigned < 0)) direction = "outflow";
    const isReversal = reversalOf(
      ourType, direction, amountSigned, unitsSigned, `${val("type")} ${val("typeDesc")} ${val("typeSub")}`,
    );
    // Decided after the reversal check on purpose: a reversed leg is still
    // recognised by the sign rules of the type it was read as.
    let rowType = ourType;
    if (opts.systematicLegs) {
      const leg = systematicLegOf(val("type"), val("typeDesc"), refPrefix);
      if (leg) { rowType = leg.type; direction = leg.direction; }
    }

    const orderDate = normalizeDate(val("orderDate"), dateOrder);
    let externalRef = val("externalRef");
    if (!externalRef) {
      const natural = [folioNumber, val("schemeCode") || val("schemeName"), orderDate, val("type"), amountSigned, unitsSigned, val("nav")].join("|");
      const n = (seenNatural.get(natural) ?? 0) + 1;
      seenNatural.set(natural, n);
      externalRef = `${refPrefix}:nk:${createHash("sha256").update(natural).digest("hex").slice(0, 24)}#${n}`;
    }

    const status = statusWithTypeText(
      normaliseFeedStatus(val("status")),
      `${val("type")} ${val("typeDesc")} ${val("typeSub")}`,
      isReversal,
    );

    rows.push({
      externalRef,
      pan,
      folioNumber,
      investorName: val("investorName") || undefined,
      amcCode: val("amcCode"),
      schemeCode: val("schemeCode"),
      schemeName: val("schemeName"),
      type: rowType,
      direction,
      amount: Math.abs(amountSigned),
      units: unitsSigned,
      nav: parseFloat(val("nav").replace(/[, ]/g, "")) || 0,
      orderDate,
      status,
      reasonCode: val("reasonCode") || undefined,
      // The reason a bounce gives is what the SIP Rejections page and the "why SIPs bounced" card
      // show; it was never set on a feed row, so both read "not recorded". Only a bounce carries it —
      // on a processed row the same column is just a remark.
      reasonDescription: (status === "rejected" || status === "failed") && val("reasonCode") ? val("reasonCode") : undefined,
      isReversal,
      raw: {
        type: val("type").slice(0, 40),
        desc: val("typeDesc").slice(0, 60) || undefined,
        sub: val("typeSub").slice(0, 40) || undefined,
        amount: amountRaw.slice(0, 30),
        units: unitsRaw.slice(0, 30),
        // The registrar's own status and reason words, kept so "why does this firm have no SIP rejections?"
        // can be answered from the data: a bounce worded in a way we do not recognise is stored as a
        // processed instalment, and without these words nothing shows it.
        status: val("status").slice(0, 40) || undefined,
        reason: val("reasonCode").slice(0, 60) || undefined,
      },
    });
  }
  return rows;
}

/** CAMS distributor feed — kept for the existing call sites. */
export function parseCamsFeed(text: string, opts: ReverseFeedOptions = {}): CanonicalTransaction[] {
  return parseReverseFeed(text, "cams", opts);
}

/** KFintech distributor feed — same unified path (delimiter auto-detected). */
export function parseKfintechFeed(text: string, opts: ReverseFeedOptions = {}): CanonicalTransaction[] {
  return parseReverseFeed(text, "kfin", opts);
}

const MONTHS: Record<string, string> = {
  JAN: "01", FEB: "02", MAR: "03", APR: "04", MAY: "05", JUN: "06",
  JUL: "07", AUG: "08", SEP: "09", OCT: "10", NOV: "11", DEC: "12",
};

/**
 * Which way round a file writes numeric dates.
 *
 * Indian RTA feeds are D/M/Y by default, but CAMS's "CSVWH" mailback emits
 * US-style M/D/Y — and the two are indistinguishable row by row whenever both
 * components are <= 12. Deciding per ROW (the old behaviour) got the
 * unambiguous rows right and silently shifted the ambiguous ones by months: a
 * real WBR2 sample parsed 112/232 rows correctly and misdated the other 120.
 * A file is written one way throughout, so decide ONCE from the whole column and
 * apply it uniformly.
 */
export type DateOrder = "dmy" | "mdy";

/**
 * Infer the date order from a file's date column. A component > 12 can only be
 * a day, so it pins the layout; if nothing in the sample disambiguates we keep
 * the Indian D/M/Y default. Bounded — a few hundred rows settle it in practice.
 */
export function detectDateOrder(
  samples: Iterable<string | undefined>,
  opts: { today?: string; usClock?: boolean } = {},
): DateOrder {
  let dayFirst = 0;
  let monthFirst = 0;
  let clocked = 0;
  let dmyFuture = 0;
  let mdyFuture = 0;
  // A trade is never dated after tomorrow (IST, with a day's slack).
  const limit = opts.today ?? new Date(Date.now() + 5.5 * 36e5 + 864e5).toISOString().slice(0, 10);
  const iso = (y: string, mon: number, day: number) => `${y}-${String(mon).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  for (const raw of samples) {
    const s = (raw ?? "").trim();
    const m = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
    if (!m) continue;
    const a = +m[1], b = +m[2];
    if (a > 12) dayFirst++;
    if (b > 12) monthFirst++;
    if (/\d{1,2}:\d{2}(:\d{2})?\s*(AM|PM)\s*$/i.test(s)) clocked++;
    if (a <= 12 && b <= 12) {
      if (iso(m[3], b, a) > limit) dmyFuture++;
      if (iso(m[3], a, b) > limit) mdyFuture++;
    }
  }
  if (dayFirst || monthFirst) return monthFirst > dayFirst ? "mdy" : "dmy";
  // Nothing in the column is over 12 — a DAILY feed of trades from the 1st–12th
  // of a month. Read D/M/Y, CAMS's month-first CSV put 255 Anmol Money and
  // Sandeep Garg trades (Rs 1.11 Cr) of 11 Aug in November and of 12 Aug / 12 Oct
  // in December (found 15 Oct 2026). Two more clues:
  // CAMS writes M/D/Y with a clock ("8/11/2026 12:00:00 AM"), and a trade
  // cannot be in the future.
  if (opts.usClock && clocked > 0) return "mdy";
  if (dmyFuture > 0 && mdyFuture === 0) return "mdy";
  return "dmy";
}

function normalizeDate(d: string | undefined, order: DateOrder = "dmy"): string {
  if (!d) return new Date().toISOString().slice(0, 10);
  const s = d.trim();
  // ISO (decoder already emits this for spreadsheet date cells).
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  // Bare YYYYMMDD — how a dBASE `D` field reads when it reaches us as raw text
  // rather than a parsed date cell (KFintech MFSD307 `TD_TRDT`).
  const ymd = s.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (ymd && +ymd[2] >= 1 && +ymd[2] <= 12 && +ymd[3] >= 1 && +ymd[3] <= 31) {
    return `${ymd[1]}-${ymd[2]}-${ymd[3]}`;
  }
  // DD-MM-YYYY / DD/MM/YYYY, or MM/DD/YYYY when `order` says so (with optional
  // time after). The file-level `order` decides; the per-row guard below only
  // salvages a row that contradicts it (an impossible month can only be a day),
  // so one malformed row can't drag the rest of the file with it.
  const dmy = s.match(/^(\d{1,2})[-\/](\d{1,2})[-\/](\d{4})/);
  if (dmy) {
    const a = parseInt(dmy[1], 10);
    const b = parseInt(dmy[2], 10);
    let day = order === "mdy" ? b : a;
    let mon = order === "mdy" ? a : b;
    if (mon > 12 && day <= 12) [day, mon] = [mon, day];
    return `${dmy[3]}-${String(mon).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }
  // DD-MON-YYYY (e.g. 31-May-2026).
  const dmon = s.match(/^(\d{1,2})[-\/ ]([A-Za-z]{3})[A-Za-z]*[-\/ ](\d{4})/);
  if (dmon) {
    const mm = MONTHS[dmon[2].toUpperCase()];
    if (mm) return `${dmon[3]}-${mm}-${dmon[1].padStart(2, "0")}`;
  }
  return s;
}

/**
 * Split one comma-delimited feed line into fields.
 *
 * Delegates to the shared RFC-4180 reader, which treats BOTH `"` and `'` as
 * quote characters. CAMS's "CSVWH" mailback format wraps every text field in
 * SINGLE quotes:
 *   'AMC_CODE','FOLIO_NO','PRODCODE','SCHEME',…
 *   'H','5904386/12','H02','HDFC Flexi Cap Fund - Regular Plan - Growth',…
 * The local splitter this replaced only understood double quotes, so every
 * value kept its apostrophes: pan `'AJNPB9093L'` matched no investor, and
 * order_date `'6/10/2011  12:00:00 AM'` failed its `::date` cast — which aborts
 * the surrounding Postgres transaction and takes the whole import down with it.
 * The header still mapped correctly (header normalisation strips
 * non-alphanumerics), so the file looked like it parsed while every row was
 * unusable — the worst failure shape to diagnose from the outside.
 *
 * `parseCsv` opens a quote only at field start, so an apostrophe inside an
 * unquoted name (O'Brien) stays literal.
 */
function parseCsvRow(line: string): string[] {
  return parseCsv(line)[0] ?? [];
}
