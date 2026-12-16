/**
 * NSE MF Invest (NMF II) request bodies and answers — pure, no I/O, tested.
 * Field names, formats and endpoint paths are NSE's "Protocol for Non-NEAT
 * Front End", Mutual Fund Service System v1.9.6 (Nov 2025).
 *
 * Every body carries our member_unique_id / member_mandate_no so an order
 * whose answer was lost can be found again in NSE's reports by it.
 */

import crypto from "crypto";

export const NSE_PATHS = {
  order: "/nsemfdesk/api/v2/transaction/NORMAL",
  xsip: "/nsemfdesk/api/v2/registration/product/XSIP",
  xsipReport: "/nsemfdesk/api/v2/reports/XSIP_REG_REPORT",
  orderCancel: "/nsemfdesk/api/v2/cancellation/ORDER_CAN",
  xsipCancel: "/nsemfdesk/api/v2/cancellation/XSIP_CAN",
  mandate: "/nsemfdesk/api/v2/registration/product/MANDATE",
  orderStatus: "/nsemfdesk/api/v2/reports/ORDER_STATUS",
  provOrders: "/nsemfdesk/api/v2/reports/PROV_ORDERS",
  mandateStatus: "/nsemfdesk/api/v2/reports/MANDATE_STATUS",
  getLink: "/nsemfdesk/api/v2/reports/GET_LINK",
  resendComm: "/nsemfdesk/api/v2/registration/RESEND_COMM",
  masterDownload: "/nsemfdesk/api/v2/reports/MASTER_DOWNLOAD",
  clientMaster: "/nsemfdesk/api/v2/reports/client_master_report",
} as const;

export type DematPhysical = "P" | "C" | "N";

export const XSIP_FREQUENCIES = ["MONTHLY", "WEEKLY", "FORTNIGHTLY", "QUARTERLY", "SEMI-ANNUAL", "ANNUAL"] as const;
export type XsipFrequency = (typeof XSIP_FREQUENCIES)[number];

/** NSE's XSIP cancellation reason codes (XSIP_CAN "remarks"). 13 takes free text. */
export const XSIP_CANCEL_REASONS: Record<string, string> = {
  "01": "Non availability of funds",
  "02": "Scheme not performing",
  "03": "Service issue",
  "04": "Load revised",
  "05": "Wish to invest in other schemes",
  "06": "Change in fund manager",
  "07": "Goal achieved",
  "08": "Not comfortable with market volatility",
  "09": "Will be restarting SIP after a few months",
  "10": "Modifications in bank / mandate / date etc",
  "11": "Decided to invest elsewhere",
  "12": "Not the right time to invest",
  "13": "Other",
};

// ─── small formats ──────────────────────────────────────────────────────────

/** "2026-12-16" → "16/12/2026". */
export function dmy(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) throw new Error(`Not a date: ${iso}`);
  return `${m[3]}/${m[2]}/${m[1]}`;
}

/** "16/12/2026" (or 16-12-2026) → "2026-12-16"; anything else → null. */
export function isoFromNse(v: unknown): string | null {
  const m = /^\s*(\d{2})[/-](\d{2})[/-](\d{4})/.exec(String(v ?? ""));
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}

/** An amount as NSE wants it: plain decimal, no grouping, at most 2 places. */
export function amt(n: number): string {
  return (Math.round(n * 100) / 100).toString();
}

const ALNUM = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/**
 * Our reference for one request — 20 characters (NSE's limit), unique per
 * firm. "A" + a kind letter + 18 random characters.
 */
export function newMemberRef(kind: "P" | "R" | "X" | "M"): string {
  const bytes = crypto.randomBytes(18);
  let s = "";
  for (const b of bytes) s += ALNUM[b % ALNUM.length];
  return `A${kind}${s}`;
}

export function maskAccount(acct: string): string {
  const d = acct.replace(/\s+/g, "");
  return d.length <= 4 ? d : `XXXX${d.slice(-4)}`;
}

export const EUIN_RE = /^E\d{6}$/i;
export const ARN_RE = /^ARN-\d{1,10}$/i;
export const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;

/** NSE answers a blank field as " ". */
const s = (v: unknown): string => (v == null ? "" : String(v).trim());

// ─── orders: purchase / redemption ──────────────────────────────────────────

export type OrderInput = {
  kind: "purchase" | "redemption";
  clientCode: string;
  schemeCode: string;
  /** Purchase only. */
  buySellType?: "FRESH" | "ADDITIONAL";
  amount?: number | null;
  units?: number | null;
  allUnits?: boolean;
  folioNo?: string | null;
  dematPhysical: DematPhysical;
  euin: string | null;
  subBrokerArn: string | null;
  subBrokerCode: string | null;
  memberUniqueId: string;
  mobile?: string | null;
  email?: string | null;
  remarks?: string | null;
};

/** What is wrong with an order before it is sent. Empty = fine. */
export function validateOrder(o: OrderInput): string[] {
  const e: string[] = [];
  if (!o.clientCode) e.push("The client has no NSE UCC.");
  if (!o.schemeCode) e.push("Pick a scheme.");
  if (o.euin && !EUIN_RE.test(o.euin)) e.push("EUIN must be E followed by 6 digits.");
  if (o.kind === "purchase") {
    if (!o.amount || o.amount <= 0) e.push("Enter the amount.");
    if (o.buySellType === "ADDITIONAL" && o.dematPhysical === "P" && !o.folioNo) e.push("An additional purchase needs the folio number.");
  } else {
    if (o.dematPhysical !== "P") e.push("Demat redemptions need the client's DP account — place them on NSE's Member Desk.");
    if (!o.folioNo) e.push("A redemption needs the folio number.");
    const ways = [o.allUnits ? 1 : 0, o.units && o.units > 0 ? 1 : 0, o.amount && o.amount > 0 ? 1 : 0].reduce((a, b) => a + b, 0);
    if (ways !== 1) e.push("Redeem either all units, a number of units, or an amount.");
  }
  return e;
}

export function orderPayload(o: OrderInput) {
  const purchase = o.kind === "purchase";
  const units = !purchase && !o.allUnits && o.units && o.units > 0 ? o.units : null;
  const amount = o.allUnits ? null : units ? null : o.amount && o.amount > 0 ? o.amount : null;
  return {
    transaction_details: [
      {
        order_ref_number: "",
        scheme_code: o.schemeCode,
        trxn_type: purchase ? "P" : "R",
        buy_sell_type: purchase ? (o.buySellType ?? "FRESH") : "",
        client_code: o.clientCode,
        demat_physical: o.dematPhysical,
        order_amount: amount != null ? amt(amount) : "",
        folio_no: o.folioNo ?? "",
        remarks: (o.remarks ?? "").slice(0, 200),
        kyc_flag: "Y",
        sub_broker_code: o.subBrokerCode ?? "",
        euin_number: o.euin ?? "",
        euin_declaration: o.euin ? "Y" : "N",
        // NSE: "Y" for a redemption below 50 units, "N" otherwise.
        min_redemption_flag: units != null && units < 50 ? "Y" : "N",
        dpc_flag: "Y",
        all_units: !purchase && o.allUnits ? "Y" : "N",
        redemption_units: units != null ? String(units) : "",
        sub_broker_arn: o.subBrokerArn ?? "",
        bank_ref_no: "",
        account_no: "",
        mobile_no: o.mobile ?? "",
        email: o.email ?? "",
        mandate_id: "",
        filler1: "",
        member_unique_id: o.memberUniqueId,
      },
    ],
  };
}

// ─── XSIP registration ──────────────────────────────────────────────────────

export type XsipInput = {
  clientCode: string;
  memberCode: string;
  amcCode: string;
  schemeCode: string;
  amount: number;
  frequency: XsipFrequency;
  /** ISO date; today or later. */
  startDate: string;
  installments: number;
  mandateId: string;
  firstOrderToday: boolean;
  folioNo?: string | null;
  dematPhysical: DematPhysical;
  euin: string | null;
  subBrokerArn: string | null;
  subBrokerCode: string | null;
  memberUniqueId: string;
  mobile?: string | null;
  email?: string | null;
};

export function validateXsip(x: XsipInput, todayIso: string): string[] {
  const e: string[] = [];
  if (!x.clientCode) e.push("The client has no NSE UCC.");
  if (!x.schemeCode || !x.amcCode) e.push("Pick a scheme from NSE's scheme list.");
  if (!x.amount || x.amount <= 0) e.push("Enter the SIP amount.");
  if (!XSIP_FREQUENCIES.includes(x.frequency)) e.push("Pick a frequency.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(x.startDate)) e.push("Pick the start date.");
  else if (x.startDate < todayIso) e.push("The start date cannot be in the past.");
  if (!Number.isInteger(x.installments) || x.installments < 1 || x.installments > 1200) e.push("Enter the number of instalments.");
  if (!x.mandateId) e.push("Pick an approved mandate.");
  if (x.euin && !EUIN_RE.test(x.euin)) e.push("EUIN must be E followed by 6 digits.");
  return e;
}

export function xsipPayload(x: XsipInput) {
  return {
    reg_data: [
      {
        amc_code: x.amcCode,
        sch_code: x.schemeCode,
        client_code: x.clientCode,
        bank_ref_no: "",
        trans_mode: x.dematPhysical === "P" ? "P" : "D",
        dp_txn_mode: x.dematPhysical,
        start_date: dmy(x.startDate),
        frequency_type: x.frequency,
        frequency_allowed: "1",
        installment_amount: amt(x.amount),
        status: "1",
        member_code: x.memberCode,
        folio_no: x.folioNo ?? "",
        sip_remarks: "",
        installment_no: String(x.installments),
        convenience_fee: "0",
        xsip_mandate_id: x.mandateId,
        sub_broker_code: x.subBrokerCode ?? "",
        euin_number: x.euin ?? "",
        euin_declaration: x.euin ? "Y" : "N",
        dpc_flag: "Y",
        first_order_today: x.firstOrderToday ? "Y" : "N",
        isip_mandate: "",
        sub_broker_arn: x.subBrokerArn ?? "",
        end_date: "",
        primary_holder_mobile: x.mobile ?? "",
        primary_holder_email: x.email ?? "",
        step_up_required: "N",
        step_up_start_date: "",
        step_up_end_date: "",
        step_up_frequency: "",
        step_up_amount: "",
        filler_1: "",
        filler_2: "",
        filler_3: "",
        filler_4: "",
        filler_5: "",
        member_unique_id: x.memberUniqueId,
      },
    ],
  };
}

// ─── mandates ───────────────────────────────────────────────────────────────

export type MandateInput = {
  clientCode: string;
  amount: number;
  /** X = physical / scan, E = eNACH. */
  mandateType: "X" | "E";
  accountNo: string;
  accountType: "SB" | "CB" | "NE" | "NO";
  ifsc: string;
  startDate: string;
  endDate: string;
  memberMandateNo: string;
};

export function validateMandate(m: MandateInput, todayIso: string): string[] {
  const e: string[] = [];
  if (!m.clientCode) e.push("The client has no NSE UCC.");
  if (!m.amount || m.amount <= 0) e.push("Enter the maximum debit amount.");
  if (!/^\d{6,40}$/.test(m.accountNo.replace(/\s+/g, ""))) e.push("Enter the full bank account number.");
  if (!IFSC_RE.test(m.ifsc.toUpperCase())) e.push("Enter a valid IFSC.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(m.startDate) || m.startDate < todayIso) e.push("The start date cannot be in the past.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(m.endDate) || m.endDate <= m.startDate) e.push("The end date must be after the start date.");
  return e;
}

export function mandatePayload(m: MandateInput) {
  return {
    reg_data: [
      {
        client_code: m.clientCode,
        amount: amt(m.amount),
        mandate_type: m.mandateType,
        account_no: m.accountNo.replace(/\s+/g, ""),
        ac_type: m.accountType,
        ifsc_code: m.ifsc.toUpperCase(),
        micr_code: "",
        start_date: dmy(m.startDate),
        end_date: dmy(m.endDate),
        member_mandate_no: m.memberMandateNo,
      },
    ],
  };
}

// ─── cancellations, links ───────────────────────────────────────────────────

export function orderCancelPayload(clientCode: string, orderNo: string, remarks: string) {
  return { can_data: [{ client_code: clientCode, order_no: orderNo, remarks: remarks.slice(0, 500) }] };
}

export function xsipCancelPayload(clientCode: string, regNo: string, reasonCode: string, text: string) {
  const code = XSIP_CANCEL_REASONS[reasonCode] ? reasonCode : "13";
  const remarks = code === "13" ? `13:(${(text || "Cancelled by the client").slice(0, 90)})` : code;
  return { can_data: [{ client_code: clientCode, xsip_reg_no: regNo, remarks }] };
}

/** GET_LINK / RESEND_COMM product type for what we placed. */
export function linkProductType(kind: "purchase" | "redemption" | "xsip" | "mandate"): string {
  return kind === "purchase" ? "PUR" : kind === "redemption" ? "RED" : kind === "xsip" ? "XSIP_REG" : "MANDATE_AUTH";
}

// ─── answers ────────────────────────────────────────────────────────────────

/** The first record of a list answer, whatever NSE called the list. */
export function firstRecord(body: unknown): Record<string, unknown> | null {
  if (!body || typeof body !== "object") return null;
  const o = body as Record<string, unknown>;
  for (const k of ["transaction_details", "reg_data", "can_data", "reg_details", "data"]) {
    const v = o[k];
    if (Array.isArray(v) && v[0] && typeof v[0] === "object") return v[0] as Record<string, unknown>;
  }
  return null;
}

export type NseAnswer = { success: boolean; ref: string | null; remark: string | null; status: string | null };

/** NORMAL order answer: trxn_status TRXN SUCCESS / TRXN FAILED, trxn_order_id. */
export function readOrderAnswer(body: unknown): NseAnswer | null {
  const r = firstRecord(body);
  if (!r) return null;
  const status = s(r.trxn_status).toUpperCase() || null;
  return { success: status === "TRXN SUCCESS", ref: s(r.trxn_order_id) || null, remark: s(r.trxn_remark) || null, status };
}

/** Registration answer (XSIP, mandate): reg_status REG_SUCCESS / REG_FAILED, reg_id. */
export function readRegAnswer(body: unknown): NseAnswer | null {
  const r = firstRecord(body);
  if (!r) return null;
  const status = s(r.reg_status).toUpperCase() || null;
  return { success: status === "REG_SUCCESS", ref: s(r.reg_id) || null, remark: s(r.reg_remark) || null, status };
}

/** Cancellation answer: can_status CAN SUCCESS / CAN_SUCCESS. */
export function readCancelAnswer(body: unknown): NseAnswer | null {
  const r = firstRecord(body);
  if (!r) return null;
  const status = s(r.can_status).toUpperCase() || null;
  return { success: !!status && /SUCCESS/.test(status), ref: null, remark: s(r.can_remark) || null, status };
}

/** A report's rows; a failed report with "no record" is an empty list, any other failure an error. */
export function readReport(body: unknown): { ok: true; rows: Record<string, unknown>[] } | { ok: false; error: string } {
  if (!body || typeof body !== "object") return { ok: false, error: "NSE's report answer was empty" };
  const o = body as Record<string, unknown>;
  const st = s(o.response_status).toUpperCase();
  if (st === "S") return { ok: true, rows: Array.isArray(o.report_data) ? (o.report_data as Record<string, unknown>[]) : [] };
  const err = s(o.error_remark) || s(o.response_status_remarks) || s(o.message) || "NSE's report failed";
  if (/no\s*record|not\s*found|no\s*data/i.test(err)) return { ok: true, rows: [] };
  return { ok: false, error: err };
}

/** ORDER_STATUS order_status → our order status; null keeps the current one. */
export function orderStatusFromReport(orderStatus: unknown): "accepted" | "invalid" | "cancelled" | null {
  const v = s(orderStatus).toUpperCase();
  if (!v) return null;
  if (/CANCEL/.test(v)) return "cancelled";
  if (v === "VALID") return "accepted";
  if (v === "INVALID") return "invalid";
  return null;
}

/** XSIP_REG_REPORT status (e.g. "CXL") → our order status; null keeps the current one. */
export function xsipStatusFromReport(status: unknown): "accepted" | "invalid" | "cancelled" | null {
  const v = s(status).toUpperCase();
  if (!v) return null;
  if (/CXL|CANCEL/.test(v)) return "cancelled";
  if (/REJ|INVALID|FAIL|EXPIRED/.test(v)) return "invalid";
  if (/^(ACT|ACTIVE|LIVE|REGISTERED|APPROVED)/.test(v)) return "accepted";
  return null;
}

/** "2026-12-16" → "16-12-2026" (the client master and XSIP reports' format). */
export function dmyDash(iso: string): string {
  return dmy(iso).replace(/\//g, "-");
}

/** India's calendar date today, YYYY-MM-DD. */
export function indiaTodayIso(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** iso ± days, YYYY-MM-DD. */
export function addDaysIso(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** MANDATE_STATUS status → our mandate status. */
export function mandateStatusFromReport(status: unknown): "approved" | "rejected" | "cancelled" | "pending" | null {
  const v = s(status).toUpperCase();
  if (!v) return null;
  if (v.startsWith("APPROVED") || v === "ACTIVE") return "approved";
  if (/REJECT|FAIL/.test(v)) return "rejected";
  if (/CANCEL/.test(v)) return "cancelled";
  return "pending";
}

// ─── client master (finding a client's UCC by PAN) ──────────────────────────

export type NseBank = { index: number; accountType: string; accountMasked: string; ifsc: string; bankName: string; isDefault: boolean };
export type NseUccMatch = {
  clientCode: string;
  name: string;
  pan: string | null;
  holding: string | null;
  taxStatus: string | null;
  clientType: string | null;
  banks: NseBank[];
};

export function clientMasterPayload(q: { pan?: string; clientCode?: string }) {
  return { client_code: q.clientCode ?? "", pan: q.pan ?? "", PAN: q.pan ?? "", from_date: "", to_date: "" };
}

/** Banks registered on the UCC, account numbers masked (the full number stays on the server). */
export function uccBanks(r: Record<string, unknown>): NseBank[] {
  const out: NseBank[] = [];
  for (let i = 1; i <= 5; i++) {
    const acct = s(r[`account_no_${i}`]);
    if (!acct) continue;
    out.push({
      index: i,
      accountType: s(r[`account_type_${i}`]) || "SB",
      accountMasked: maskAccount(acct),
      ifsc: s(r[`ifsc_code_${i}`]).toUpperCase(),
      bankName: s(r[`bank_name_${i}`]),
      isDefault: /^Y/i.test(s(r[`default_bank_flag_${i}`])),
    });
  }
  return out;
}

export function readUccMatch(r: Record<string, unknown>): NseUccMatch | null {
  const code = s(r.client_code);
  if (!code) return null;
  const name = [r.primary_holder_first_name, r.primary_holder_middle_name, r.primary_holder_last_name].map(s).filter(Boolean).join(" ");
  return {
    clientCode: code,
    name,
    pan: s(r.primary_holder_pan).toUpperCase() || null,
    holding: s(r.holding_nature) || null,
    taxStatus: s(r.tax_status) || null,
    clientType: s(r.client_type) || null,
    banks: uccBanks(r),
  };
}

// ─── scheme master (MASTER_DOWNLOAD, file SCH) ──────────────────────────────

export type NseSchemeRow = {
  schemeCode: string;
  schemeName: string;
  amcCode: string | null;
  isin: string | null;
  purchaseAllowed: boolean;
  redemptionAllowed: boolean;
  sipAllowed: boolean;
  minPurchase: number | null;
  additionalMinPurchase: number | null;
  maxPurchase: number | null;
  purchaseMultiple: number | null;
  raw: Record<string, string>;
};

const norm = (h: string) => h.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");

function pick(headers: string[], ...patterns: RegExp[]): number {
  for (const p of patterns) {
    const i = headers.findIndex((h) => p.test(h));
    if (i >= 0) return i;
  }
  return -1;
}

const flag = (v: string | undefined, dflt: boolean) => (v == null || v.trim() === "" ? dflt : /^(y|yes|1|true|active)$/i.test(v.trim()));
const num = (v: string | undefined) => {
  const n = Number(String(v ?? "").replace(/,/g, "").trim());
  return v != null && v.trim() !== "" && Number.isFinite(n) ? n : null;
};

/**
 * NSE's scheme master is a pipe-separated text file with a header row. The
 * spec does not print the header, so columns are found by name; every row is
 * also kept whole in `raw`. Throws when no scheme-code column can be found.
 */
export function parseSchemeMaster(text: string): NseSchemeRow[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== "");
  if (!lines.length) return [];
  const headers = lines[0].split("|").map(norm);
  const iCode = pick(headers, /^scheme_code$/, /^sch_code$/, /^schemecode$/, /scheme_code$/);
  const iName = pick(headers, /^scheme_name$/, /^sch_name$/, /scheme_name/, /^name$/);
  if (iCode < 0 || iName < 0) throw new Error(`Could not read NSE's scheme master (columns: ${lines[0].slice(0, 200)})`);
  const iAmc = pick(headers, /^amc_code$/, /^amc$/, /amc_code/);
  const iIsin = pick(headers, /^isin$/, /isin/);
  const iPur = pick(headers, /^purchase_allowed$/, /purchase_allowed/, /purchase_flag/);
  const iRed = pick(headers, /^redemption_allowed$/, /redemption_allowed/, /redemption_flag/);
  const iSip = pick(headers, /^sip_flag$/, /sip_allowed/, /^sip$/, /sip_flag/);
  const iMin = pick(headers, /^minimum_purchase_amount$/, /min.*purchase.*amount/, /^min_pur/);
  const iAdd = pick(headers, /^additional_purchase_amount$/, /additional.*purchase.*amount/, /^add.*min/);
  const iMax = pick(headers, /^maximum_purchase_amount$/, /max.*purchase.*amount/, /^max_pur/);
  const iMul = pick(headers, /^purchase_amount_multiplier$/, /purchase.*multiplier/, /multiplier/);

  const out: NseSchemeRow[] = [];
  const seen = new Set<string>();
  for (const line of lines.slice(1)) {
    const cells = line.split("|");
    const code = (cells[iCode] ?? "").trim();
    const name = (cells[iName] ?? "").trim();
    if (!code || !name || seen.has(code)) continue;
    seen.add(code);
    const raw: Record<string, string> = {};
    headers.forEach((h, i) => {
      if (h) raw[h] = (cells[i] ?? "").trim();
    });
    out.push({
      schemeCode: code,
      schemeName: name,
      amcCode: iAmc >= 0 ? (cells[iAmc] ?? "").trim() || null : null,
      isin: iIsin >= 0 ? (cells[iIsin] ?? "").trim().toUpperCase() || null : null,
      purchaseAllowed: iPur >= 0 ? flag(cells[iPur], true) : true,
      redemptionAllowed: iRed >= 0 ? flag(cells[iRed], true) : true,
      sipAllowed: iSip >= 0 ? flag(cells[iSip], true) : true,
      minPurchase: iMin >= 0 ? num(cells[iMin]) : null,
      additionalMinPurchase: iAdd >= 0 ? num(cells[iAdd]) : null,
      maxPurchase: iMax >= 0 ? num(cells[iMax]) : null,
      purchaseMultiple: iMul >= 0 ? num(cells[iMul]) : null,
      raw,
    });
  }
  return out;
}
