/**
 * NSE MF Invest (NMF II) request bodies and answers — pure, no I/O, tested.
 * Field names, formats and endpoint paths are NSE's "Protocol for Non-NEAT
 * Front End", Mutual Fund Service System v1.9.6 (Nov 2025), checked again
 * against v1.9.8 (Aug 2026) and NSE's detailed FAQ of 9 Jul 2026.
 *
 * Every body carries our member_unique_id / member_mandate_no so an order
 * whose answer was lost can be found again in NSE's reports by it.
 */

import crypto from "crypto";
import { UPLOAD_RULES } from "./upload-rules";

export const NSE_PATHS = {
  order: "/nsemfdesk/api/v2/transaction/NORMAL",
  switch: "/nsemfdesk/api/v2/transaction/SWITCH",
  stp: "/nsemfdesk/api/v2/registration/product/STP",
  swp: "/nsemfdesk/api/v2/registration/product/SWP",
  stpCancel: "/nsemfdesk/api/v2/cancellation/STP_CAN",
  swpCancel: "/nsemfdesk/api/v2/cancellation/SWP_CAN",
  stpReport: "/nsemfdesk/api/v2/reports/STP_REG_REPORT",
  swpReport: "/nsemfdesk/api/v2/reports/SWP_REG_REPORT",
  payment: "/nsemfdesk/api/v2/payments/purchase_payment",
  upiStatus: "/nsemfdesk/api/v2/payments/upi_status_check",
  orderLifecycle: "/nsemfdesk/api/v2/reports/ORDER_LIFECYCLE",
  /** v1.9.8: replaced utility/KYC_CHECK. Clients of the firm's member code only. */
  clientKyc: "/nsemfdesk/api/v2/reports/CLIENT_KYC_REPORT",
  clientDetail: "/nsemfdesk/api/v2/reports/CLIENT_DETAIL_REPORT",
  xsipModify: "/nsemfdesk/api/v2/modification/product/XSIP_MOD",
  uccRegister: "/nsemfdesk/api/v2/registration/CLIENTCOMMON183",
  fatca: "/nsemfdesk/api/v2/registration/FATCA",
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
  xsipPause: "/nsemfdesk/api/v2/registration/XSIP_PAUSE",
  sipTopup: "/nsemfdesk/api/v2/registration/product/SIP_TOPUP",
  xsipInstDue: "/nsemfdesk/api/v2/reports/XSIP_INST_DUE_REPORT",
  allotment: "/nsemfdesk/api/v2/reports/ALLOTMENT_STATEMENT",
  redemptionPayout: "/nsemfdesk/api/v2/reports/REDEMPTION_PAYOUT_NON_DEMAT",
  uploadMandate: "/nsemfdesk/api/v2/fileupload/MANDATEIMG",
  uploadFatca: "/nsemfdesk/api/v2/fileupload/FATCAIMG",
  uploadAof: "/nsemfdesk/api/v2/fileupload/AOFIMG",
  uploadCheque: "/nsemfdesk/api/v2/fileupload/CANCELCHEQUE",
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
export function newMemberRef(kind: "P" | "R" | "X" | "M" | "S" | "T" | "W"): string {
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
        // NSE: "Y" for a demat redemption below 50 units; always "N" for folio holdings.
        min_redemption_flag: o.dematPhysical !== "P" && units != null && units < 50 ? "Y" : "N",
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
  /** Step-up, set when the SIP is registered (NSE has no step-up on an existing SIP). */
  stepUp?: StepUpInput | null;
  /** The mandate's limit, when the CRM knows it: base + step-up must stay below it. */
  mandateLimit?: number | null;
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
  if (x.stepUp) e.push(...validateStepUp(x, x.stepUp));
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
        step_up_required: x.stepUp ? "Y" : "N",
        step_up_start_date: x.stepUp ? dmy(x.stepUp.startDate) : "",
        step_up_end_date: x.stepUp?.endDate ? dmy(x.stepUp.endDate) : "",
        step_up_frequency: x.stepUp ? x.stepUp.frequency : "",
        step_up_amount: x.stepUp ? amt(x.stepUp.amount) : "",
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
export function linkProductType(kind: "purchase" | "redemption" | "xsip" | "switch" | "stp" | "swp" | "mandate" | "ucc"): string {
  switch (kind) {
    case "purchase":
      return "PUR";
    case "redemption":
      return "RED";
    case "xsip":
      return "XSIP_REG";
    case "switch":
      return "SWH_REG";
    case "stp":
      return "STP_REG";
    case "swp":
      return "SWP_REG";
    case "ucc":
      return "CL_ACT";
    default:
      return "MANDATE_AUTH";
  }
}

// ─── switch ─────────────────────────────────────────────────────────────────

export type SwitchInput = {
  clientCode: string;
  fromSchemeCode: string;
  toSchemeCode: string;
  buySellType: "FRESH" | "ADDITIONAL";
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
};

export function validateSwitch(x: SwitchInput): string[] {
  const e: string[] = [];
  if (!x.clientCode) e.push("The client has no NSE UCC.");
  if (!x.fromSchemeCode || !x.toSchemeCode) e.push("Pick both schemes.");
  if (x.fromSchemeCode && x.fromSchemeCode === x.toSchemeCode) e.push("Switch into a different scheme.");
  if (x.euin && !EUIN_RE.test(x.euin)) e.push("EUIN must be E followed by 6 digits.");
  if (x.dematPhysical === "P" && !x.folioNo) e.push("A switch needs the folio number.");
  const ways = [x.allUnits ? 1 : 0, x.units && x.units > 0 ? 1 : 0, x.amount && x.amount > 0 ? 1 : 0].reduce((a, b) => a + b, 0);
  if (ways !== 1) e.push("Switch either all units, a number of units, or an amount.");
  if (x.dematPhysical !== "P" && x.amount && x.amount > 0) e.push("A demat switch is by units.");
  if (x.dematPhysical !== "P" && x.allUnits) e.push("A demat switch cannot be all units.");
  return e;
}

export function switchPayload(x: SwitchInput) {
  const units = !x.allUnits && x.units && x.units > 0 ? x.units : null;
  const amount = x.allUnits || units ? null : x.amount && x.amount > 0 ? x.amount : null;
  return {
    transaction_details: [
      {
        order_ref_number: "",
        from_scheme_code: x.fromSchemeCode,
        to_scheme_code: x.toSchemeCode,
        buy_sell_type: x.buySellType,
        client_code: x.clientCode,
        demat_physical: x.dematPhysical,
        amount: amount != null ? amt(amount) : "",
        units: units != null ? units.toFixed(3) : "",
        all_units: x.allUnits ? "Y" : "N",
        folio_no: x.folioNo ?? "",
        remarks: "Placed from Aina CRM",
        kyc_flag: "Y",
        sub_broker_code: x.subBrokerCode ?? "",
        euin_number: x.euin ?? "",
        euin_declaration: x.euin ? "Y" : "N",
        sub_broker_arn: x.subBrokerArn ?? "",
        mobile_no: x.mobile ?? "",
        email: x.email ?? "",
        filler1: "",
        filler2: "",
        filler3: "",
        member_unique_id: x.memberUniqueId,
      },
    ],
  };
}

/** SWITCH answer: trxn_so_order_id (switch-out, our reference) + trxn_si_order_id. */
export function readSwitchAnswer(body: unknown): (NseAnswer & { inRef: string | null }) | null {
  const r = firstRecord(body);
  if (!r) return null;
  const status = s(r.trxn_status).toUpperCase() || null;
  return {
    success: status === "TRXN SUCCESS",
    ref: s(r.trxn_so_order_id) || s(r.trxn_order_id) || null,
    inRef: s(r.trxn_si_order_id) || null,
    remark: s(r.trxn_remark) || null,
    status,
  };
}

// ─── STP / SWP registration ─────────────────────────────────────────────────

export const PLAN_FREQUENCIES = ["MONTHLY", "WEEKLY", "FORTNIGHTLY", "QUARTERLY", "SEMI-ANNUAL", "ANNUAL"] as const;
export type PlanFrequency = (typeof PLAN_FREQUENCIES)[number];

type PlanCommon = {
  clientCode: string;
  folioNo?: string | null;
  /** ISO date; today or later. */
  startDate: string;
  frequency: PlanFrequency;
  installments: number;
  /** Physical: an amount or units; demat: units only. */
  amount?: number | null;
  units?: number | null;
  firstOrderToday: boolean;
  dematPhysical: DematPhysical;
  euin: string | null;
  subBrokerArn: string | null;
  subBrokerCode: string | null;
  memberUniqueId: string;
  mobile?: string | null;
  email?: string | null;
};

export type StpInput = PlanCommon & { fromSchemeCode: string; toSchemeCode: string; buySellType: "FRESH" | "ADDITIONAL" };
export type SwpInput = PlanCommon & { schemeCode: string; accountNo: string };

function validatePlan(p: PlanCommon, todayIso: string, what: string): string[] {
  const e: string[] = [];
  if (!p.clientCode) e.push("The client has no NSE UCC.");
  if (p.dematPhysical === "P" && !p.folioNo) e.push(`An ${what} needs the folio number.`);
  if (!PLAN_FREQUENCIES.includes(p.frequency)) e.push("Pick a frequency.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p.startDate)) e.push("Pick the start date.");
  else if (p.startDate < todayIso) e.push("The start date cannot be in the past.");
  if (!Number.isInteger(p.installments) || p.installments < 1 || p.installments > 1200) e.push("Enter the number of instalments.");
  const hasAmount = !!(p.amount && p.amount > 0);
  const hasUnits = !!(p.units && p.units > 0);
  if (p.dematPhysical === "P" ? hasAmount === hasUnits : !hasUnits || hasAmount) {
    e.push(p.dematPhysical === "P" ? "Enter either an amount or units per instalment." : "A demat plan is by units per instalment.");
  }
  if (p.euin && !EUIN_RE.test(p.euin)) e.push("EUIN must be E followed by 6 digits.");
  if (p.dematPhysical === "P" && !p.mobile && !p.email) e.push("The client needs a mobile number or an email address on file.");
  return e;
}

export function validateStp(x: StpInput, todayIso: string): string[] {
  const e = validatePlan(x, todayIso, "STP");
  if (!x.fromSchemeCode || !x.toSchemeCode) e.unshift("Pick both schemes.");
  else if (x.fromSchemeCode === x.toSchemeCode) e.unshift("Transfer into a different scheme.");
  return e;
}

export function validateSwp(x: SwpInput, todayIso: string): string[] {
  const e = validatePlan(x, todayIso, "SWP");
  if (!x.schemeCode) e.unshift("Pick a scheme.");
  if (!x.accountNo) e.push("The client has no bank account on NSE to pay the withdrawals into.");
  return e;
}

const planUnits = (p: PlanCommon) => (p.units && p.units > 0 ? p.units.toFixed(3) : "");
const planAmount = (p: PlanCommon) => (p.dematPhysical === "P" && p.amount && p.amount > 0 ? amt(p.amount) : "");

export function stpPayload(x: StpInput) {
  return {
    reg_data: [
      {
        client_code: x.clientCode,
        from_scheme_code: x.fromSchemeCode,
        to_scheme_code: x.toSchemeCode,
        buy_sell_type: x.buySellType,
        transaction_mode: x.dematPhysical === "P" ? "P" : "D",
        folio_no: x.folioNo ?? "",
        internal_ref_number: "",
        start_date: dmy(x.startDate),
        frequency_type: x.frequency,
        no_of_transfers: String(x.installments),
        to_date: "",
        installment_amount: planAmount(x),
        installment_units: planUnits(x),
        first_order_today: x.firstOrderToday ? "Y" : "N",
        sub_broker_code: x.subBrokerCode ?? "",
        euin_declaration: x.euin ? "Y" : "N",
        euin_number: x.euin ?? "",
        remarks: "",
        // The table calls it sub_broker_arn, NSE's sample sub_broker_arn_code.
        sub_broker_arn: x.subBrokerArn ?? "",
        sub_broker_arn_code: x.subBrokerArn ?? "",
        mobile: x.mobile ?? "",
        email: x.email ?? "",
        member_unique_id: x.memberUniqueId,
      },
    ],
  };
}

export function swpPayload(x: SwpInput) {
  const amount = planAmount(x);
  return {
    reg_data: [
      {
        client_code: x.clientCode,
        scheme_code: x.schemeCode,
        trans_mode: x.dematPhysical === "P" ? "P" : "D",
        folio_no: x.folioNo ?? "",
        internal_ref_no: "",
        start_date: dmy(x.startDate),
        frequency_type: x.frequency,
        no_of_withdrawals: String(x.installments),
        end_date: "",
        installment_amount: amount,
        // NSE's sample spells it this way; the table does not.
        installmenamount: amount,
        installment_units: planUnits(x),
        first_order_today: x.firstOrderToday ? "Y" : "N",
        sub_broker_code: x.subBrokerCode ?? "",
        euin_declaration: x.euin ? "Y" : "N",
        euin_number: x.euin ?? "",
        remarks: "",
        sub_broker_arn: x.subBrokerArn ?? "",
        mobile: x.mobile ?? "",
        email: x.email ?? "",
        account_no: x.accountNo,
        member_unique_id: x.memberUniqueId,
      },
    ],
  };
}

export function planCancelPayload(kind: "stp" | "swp", clientCode: string, regNo: string, remarks: string) {
  const key = kind === "stp" ? "stp_reg_no" : "swp_reg_no";
  return { can_data: [{ client_code: clientCode, [key]: regNo, remarks: (remarks || "Cancelled from Aina CRM").slice(0, 100) }] };
}

/** STP / SWP registration report by registration numbers, else by our references. */
export function planReportPayload(kind: "stp" | "swp", regIds: string[], memberIds: string[], fromIso: string, toIso: string) {
  const idKey = kind === "stp" ? "stp_reg_id" : "swp_reg_id";
  return regIds.length
    ? { [idKey]: regIds.join(","), client_code: "", from_date: "", to_date: "", member_unique_ids: "" }
    : { [idKey]: "", client_code: "", from_date: dmyDash(fromIso), to_date: dmyDash(toIso), member_unique_ids: memberIds.join(",") };
}

/** The registration number in an STP / SWP report row. */
export function planReportRef(kind: "stp" | "swp", row: Record<string, unknown>): string {
  return s(row[kind === "stp" ? "stp_registration_no" : "swp_registration_no"]);
}

// ─── payment for purchase orders ────────────────────────────────────────────

export const PAYMENT_MODES = ["UPI", "NETBANKING", "MANDATE", "NEFT", "RTGS", "CHEQUE"] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number];

export type PaymentInput = {
  mode: PaymentMode;
  clientCode: string;
  orderIds: string[];
  mandateId?: string | null;
  accountNo?: string | null;
  ifsc?: string | null;
  vpa?: string | null;
  utr?: string | null;
  chequeNo?: string | null;
  /** ISO date. */
  chequeDate?: string | null;
  callbackUrl?: string | null;
};

const VPA_RE = /^[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z]{2,64}$/;

export function validatePayment(p: PaymentInput, todayIso: string): string[] {
  const e: string[] = [];
  if (!p.clientCode) e.push("The client has no NSE UCC.");
  if (!p.orderIds.length) e.push("Pick an order to pay for.");
  if (p.orderIds.length > 50) e.push("NSE takes at most 50 orders in one payment.");
  const needsBank = p.mode === "UPI" || p.mode === "NETBANKING" || p.mode === "CHEQUE";
  if (needsBank && (!p.accountNo || !p.ifsc)) e.push("Pick the client's bank account.");
  if (p.mode === "MANDATE" && !p.mandateId) e.push("Pick an approved mandate.");
  if (p.mode === "UPI" && !VPA_RE.test((p.vpa ?? "").trim())) e.push("Enter the client's UPI ID (name@bank).");
  if ((p.mode === "NEFT" || p.mode === "RTGS") && !/^[A-Za-z0-9]{6,30}$/.test((p.utr ?? "").trim())) e.push("Enter the UTR number of the transfer.");
  if (p.mode === "CHEQUE") {
    if (!/^\d{6,7}$/.test((p.chequeNo ?? "").trim())) e.push("Enter the cheque number.");
    const d = p.chequeDate ?? "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) e.push("Pick the cheque date.");
    else if (d < addDaysIso(todayIso, -90) || d > addDaysIso(todayIso, 3)) e.push("NSE takes a cheque dated within the last 90 days or the next 3.");
  }
  return e;
}

export function paymentPayload(p: PaymentInput): Record<string, string> {
  const body: Record<string, string> = {
    payment_mode: p.mode,
    client_code: p.clientCode,
    order_ids: p.orderIds.join(","),
  };
  if (p.mode === "MANDATE") body.mandate_id = p.mandateId ?? "";
  if (p.mode === "UPI" || p.mode === "NETBANKING" || p.mode === "CHEQUE") {
    body.bank_account_no = (p.accountNo ?? "").replace(/\s+/g, "");
    body.ifsc = (p.ifsc ?? "").toUpperCase();
  }
  if (p.mode === "UPI") body.vpa = (p.vpa ?? "").trim();
  if (p.mode === "NEFT" || p.mode === "RTGS") body.neft_rtgs_utr_no = (p.utr ?? "").trim();
  if (p.mode === "CHEQUE") {
    body.cheque_no = (p.chequeNo ?? "").trim();
    body.cheque_date = dmy(p.chequeDate ?? "");
  }
  if ((p.mode === "UPI" || p.mode === "NETBANKING") && p.callbackUrl) body.callback_url = p.callbackUrl;
  return body;
}

export function readPaymentAnswer(body: unknown): { success: boolean; link: string | null; remark: string | null; ref: string | null; basket: string | null } | null {
  if (!body || typeof body !== "object") return null;
  const o = body as Record<string, unknown>;
  const st = s(o.status).toLowerCase();
  if (!st) return null;
  return {
    success: st === "success",
    link: s(o.short_url) || null,
    remark: s(o.remark) || null,
    ref: s(o.nse_upi_ref_no) || s(o.nse_nb_ref_no) || s(o.basket_id) || null,
    basket: s(o.basket_id) || null,
  };
}

/** A payment status word (UPI check, net-banking callback, order lifecycle) → ours; null = not known yet. */
export function paymentStatusFrom(v: unknown): "paid" | "failed" | "pending" | null {
  const x = s(v).toUpperCase();
  if (!x) return null;
  if (x === "SUCCESS" || x === "CAPTURED" || x === "PAID") return "paid";
  if (/FAIL|EXPIRED|REJECT|REFUND/.test(x)) return "failed";
  if (/PENDING|CREATED|AUTHORI[SZ]ED|INITIATED/.test(x)) return "pending";
  return null;
}

/** ORDER_LIFECYCLE product types, by our order kinds. */
export const LIFECYCLE_TYPES: Record<string, string> = { purchase: "PUR", redemption: "RED", switch: "SWITCH", xsip: "SIP", stp: "STP", swp: "SWP" };

/** ORDER_LIFECYCLE by order / registration numbers of one kind (50 at most). */
export function lifecyclePayload(orderIds: string[], todayIso: string, kind = "purchase") {
  const type = LIFECYCLE_TYPES[kind] ?? "PUR";
  return {
    from_date: dmyDash(addDaysIso(todayIso, -6)),
    to_date: dmyDash(todayIso),
    Product_type: type,
    product_type: type,
    product_id: orderIds.join(","),
    client_code: "",
  };
}

// ─── answers ────────────────────────────────────────────────────────────────

/** The first record of a list answer, whatever NSE called the list. */
export function firstRecord(body: unknown): Record<string, unknown> | null {
  if (!body || typeof body !== "object") return null;
  const o = body as Record<string, unknown>;
  for (const k of ["transaction_details", "reg_data", "can_data", "mod_data", "reg_details", "data"]) {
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

/** CLIENT_DETAIL_REPORT for up to 50 client codes (the dates are asked for but ignored then). */
export function clientDetailPayload(codes: string[], todayIso: string) {
  return { from_date: dmyDash(addDaysIso(todayIso, -6)), to_date: dmyDash(todayIso), client_code: codes.join(","), auth_status: "", date_type: "" };
}

/** NSE spells the payment reference two ways (v1.9.6 / v1.9.8). */
export function paymentRefOf(row: Record<string, unknown>): string | null {
  return s(row.payment_reference_number) || s(row.payment_reference_no) || null;
}

/** MANDATE_STATUS status → our mandate status. */
export function mandateStatusFromReport(status: unknown): "approved" | "rejected" | "cancelled" | "pending" | null {
  const v = s(status).toUpperCase();
  if (!v) return null;
  if (v.startsWith("APPROVED") || v === "ACTIVE") return "approved";
  // A paper mandate whose scan failed verification is uploaded again, not dead.
  if (/VERIFICATION FAIL/.test(v)) return "pending";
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

/** MANDATE_STATUS for one client: NSE ignores every other filter when only the client code is sent. */
// ─── amount bands: one fund, several NSE scheme codes ───────────────────────

/**
 * NSE lists a fund more than once: a normal code, and "L1"-style codes whose
 * minimum starts around ₹2 lakh. They share the ISIN and often the name, so an
 * RM easily picks the wrong one and NSE rejects the order ("Order Amount is
 * less than minimum specified for scheme").
 */
export type SchemeBand = {
  schemeCode: string;
  isin: string | null;
  purchaseAllowed: boolean;
  minPurchase: string | number | null;
  additionalMinPurchase: string | number | null;
  maxPurchase: string | number | null;
};

const money = (v: string | number | null | undefined): number | null => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};

/** true / false when the scheme master says; null when it gives no limits. */
export function bandFits(s: SchemeBand, amount: number, additional: boolean): boolean | null {
  const min = additional ? money(s.additionalMinPurchase) ?? money(s.minPurchase) : money(s.minPurchase);
  const max = money(s.maxPurchase);
  if (min == null && max == null) return null;
  if (min != null && amount < min) return false;
  if (max != null && amount > max) return false;
  return true;
}

const LARGE_BAND = /[-_ ]?L\d+$/i;

/** The code to buy for this amount: the one picked, the same fund's code for this amount, or why neither. */
export function pickPurchaseScheme<T extends SchemeBand>(
  chosen: T,
  siblings: T[],
  amount: number,
  additional: boolean
): { ok: true; scheme: T; switched: boolean } | { ok: false; error: string } {
  const fits = bandFits(chosen, amount, additional);
  if (fits === true) return { ok: true, scheme: chosen, switched: false };
  const others = siblings.filter((x) => x.schemeCode !== chosen.schemeCode && x.purchaseAllowed);
  if (fits === false) {
    const better = others
      .filter((x) => bandFits(x, amount, additional) === true)
      .sort((a, b) => (money(a.minPurchase) ?? 0) - (money(b.minPurchase) ?? 0))[0];
    if (better) return { ok: true, scheme: better, switched: true };
    const min = additional ? money(chosen.additionalMinPurchase) ?? money(chosen.minPurchase) : money(chosen.minPurchase);
    const max = money(chosen.maxPurchase);
    const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;
    const range = [min != null ? `at least ${inr(min)}` : null, max != null ? `at most ${inr(max)}` : null].filter(Boolean).join(" and ");
    return { ok: false, error: `NSE takes ${range} in ${chosen.schemeCode}${additional ? " (additional purchase)" : ""}.` };
  }
  // No limits in the scheme master: below ₹2 lakh, never the large-amount code when a normal one exists.
  if (LARGE_BAND.test(chosen.schemeCode) && amount < 200000) {
    const normal = others.find((x) => !LARGE_BAND.test(x.schemeCode));
    if (normal) return { ok: true, scheme: normal, switched: true };
  }
  return { ok: true, scheme: chosen, switched: false };
}

export function clientMandatesPayload(clientCode: string) {
  return { mandate_id: "", client_code: clientCode, from_date: "", to_date: "", memberMandateIds: "" };
}

/** One MANDATE_STATUS row as an nse_mandates row. The account is kept masked only. */
export type ImportedMandate = {
  mandateId: string;
  memberMandateNo: string;
  mandateType: "X" | "E";
  amount: string;
  accountMasked: string | null;
  bankName: string | null;
  startDate: string | null;
  endDate: string | null;
  status: "approved" | "rejected" | "cancelled" | "pending";
  exchangeStatus: string | null;
  umrn: string | null;
  remark: string | null;
};

export function mandateFromReport(row: Record<string, unknown>, clientCode: string): ImportedMandate | null {
  const mandateId = s(row.mandateId ?? row.mandate_id);
  if (!mandateId) return null;
  const code = s(row.clientCode ?? row.client_code);
  if (code && code.toUpperCase() !== clientCode.toUpperCase()) return null;
  const amount = Number(s(row.amount).replace(/,/g, ""));
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const collection = s(row.mandateCollectionType).toUpperCase();
  const type = s(row.mandateType).toUpperCase();
  const acct = s(row.bankAccountNumber ?? row.bank_account_number);
  const exchangeStatus = s(row.status) || null;
  return {
    mandateId,
    // NSE's own member mandate id when it has one; else a key that cannot clash with ours.
    memberMandateNo: s(row.memberMandateId ?? row.member_mandate_id) || `NSE-${mandateId}`,
    mandateType: /E-?NACH/.test(collection) ? "E" : type === "E" ? "E" : "X",
    amount: amount.toFixed(2),
    accountMasked: acct ? maskAccount(acct) : null,
    bankName: s(row.bankName) || null,
    startDate: isoFromNse(row.startDate),
    endDate: isoFromNse(row.endDate),
    status: mandateStatusFromReport(exchangeStatus) ?? "pending",
    exchangeStatus,
    umrn: s(row.umrnNo ?? row.umrn) || null,
    remark: s(row.remarks) || null,
  };
}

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

// ─── part 4: dates ──────────────────────────────────────────────────────────

const MONTHS: Record<string, string> = { jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06", jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12" };

/**
 * A date in any of the shapes NSE's reports use: "2024-04-08",
 * "05/12/2024" (DD/MM), "01 Apr 2025". US-ordered pay-out dates go through
 * usIsoFromNse instead.
 */
export function anyIsoFromNse(v: unknown): string | null {
  const t = s(v);
  if (!t) return null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const named = /^(\d{1,2})[\s-]+([A-Za-z]{3})[A-Za-z]*[\s-]+(\d{4})/.exec(t);
  if (named && MONTHS[named[2].toLowerCase()]) return `${named[3]}-${MONTHS[named[2].toLowerCase()]}-${named[1].padStart(2, "0")}`;
  return isoFromNse(t);
}

/** "09/15/2024 12:00:00 AM" — the pay-out report writes month first. */
export function usIsoFromNse(v: unknown): string | null {
  const m = /^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s(v));
  if (!m) return anyIsoFromNse(v);
  return `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
}

/** Same day of the month, n months on (the month's last day when it has fewer). */
export function addMonthsIso(iso: string, months: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

/** Whole months from a to b when b falls on a's day of the month, else null. */
export function monthsBetween(a: string, b: string): number | null {
  const [ay, am, ad] = a.split("-").map(Number);
  const [by, bm, bd] = b.split("-").map(Number);
  if (ad !== bd) return null;
  return (by - ay) * 12 + (bm - am);
}

const PERIOD_MONTHS: Record<string, number> = { MONTHLY: 1, QUARTERLY: 3, "SEMI-ANNUAL": 6, ANNUAL: 12 };
const PERIOD_DAYS: Record<string, number> = { WEEKLY: 7, FORTNIGHTLY: 14, DAILY: 1 };

/** The date of the n-th instalment (1 = the start date). */
export function instalmentDate(startIso: string, frequency: string, n: number): string {
  const f = frequency.toUpperCase();
  if (PERIOD_MONTHS[f]) return addMonthsIso(startIso, PERIOD_MONTHS[f] * (n - 1));
  return addDaysIso(startIso, (PERIOD_DAYS[f] ?? 30) * (n - 1));
}

/** Days in one instalment period, for "nothing paid for a while". */
export function periodDays(frequency: string): number {
  const f = frequency.toUpperCase();
  return PERIOD_MONTHS[f] ? PERIOD_MONTHS[f] * 30 : PERIOD_DAYS[f] ?? 30;
}

// ─── part 4: step-up and top-up ─────────────────────────────────────────────

export const STEP_UP_FREQUENCIES = ["semi-annual", "annual"] as const;
export type StepUpInput = { amount: number; frequency: (typeof STEP_UP_FREQUENCIES)[number]; startDate: string; endDate?: string | null };

/** NSE's step-up rules (XSIP registration, step_up_* fields). */
export function validateStepUp(base: { startDate: string; amount: number; frequency: string; installments: number; mandateLimit?: number | null }, su: StepUpInput): string[] {
  const e: string[] = [];
  if (!(su.amount > 0)) e.push("Enter the step-up amount.");
  if (!STEP_UP_FREQUENCIES.includes(su.frequency)) e.push("Step-up is every six months or every year.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(su.startDate)) e.push("Pick when the step-up starts.");
  else {
    if (su.startDate.slice(8) !== base.startDate.slice(8)) e.push("The step-up must start on the SIP's own day of the month.");
    if (su.startDate <= base.startDate) e.push("The step-up starts after the SIP's first instalment.");
  }
  if (su.endDate) {
    const gap = monthsBetween(su.startDate, su.endDate);
    const need = su.frequency === "annual" ? 12 : 6;
    if (gap == null || gap <= need) e.push(`The step-up must run for more than ${need} months, ending on the SIP's day of the month.`);
    if (su.endDate > instalmentDate(base.startDate, base.frequency, base.installments)) e.push("The step-up cannot end after the SIP.");
  }
  if (base.mandateLimit && base.amount + su.amount >= base.mandateLimit) e.push("The SIP plus one step-up must stay below the mandate's limit.");
  return e;
}

export type TopUpInput = {
  clientCode: string;
  regNo: string;
  instalmentAmount: number;
  amount: number;
  startDate: string;
  endDate: string;
  mobile: string | null;
  email: string | null;
};

/** NSE's annual top-up rules (SIP_TOPUP). `base` is the SIP being topped up. */
export function validateTopUp(x: TopUpInput, base: { startDate: string; frequency: string; installments: number }, todayIso: string): string[] {
  const e: string[] = [];
  if (!(x.amount > 0)) e.push("Enter the top-up amount.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(x.startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(x.endDate)) return [...e, "Pick when the top-up starts and ends."];
  if (x.startDate <= todayIso) e.push("The top-up must start on a future date.");
  if (x.startDate.slice(8) !== base.startDate.slice(8)) e.push("The top-up must start on the SIP's own day of the month.");
  if (x.startDate < base.startDate) e.push("The top-up cannot start before the SIP.");
  if (x.endDate > instalmentDate(base.startDate, base.frequency, base.installments)) e.push("The top-up cannot end after the SIP.");
  const gap = monthsBetween(x.startDate, x.endDate);
  if (gap == null || gap < 12 || gap % 12 !== 0) e.push("A top-up runs in whole years: the end date is 1, 2, 3… years after the start.");
  if (!x.mobile && !x.email) e.push("NSE needs the client's mobile or email for a top-up.");
  return e;
}

export function topUpPayload(x: TopUpInput) {
  return {
    reg_data: [
      {
        client_code: x.clientCode,
        req_type: "XSP",
        sip_reg_no: x.regNo,
        installment_amount: amt(x.instalmentAmount),
        topup_frequency: "ANNUALLY",
        topup_amount: amt(x.amount),
        start_date: dmy(x.startDate),
        end_date: dmy(x.endDate),
        internal_ref_no: "",
        primary_holder_mobile: x.mobile ?? "",
        primary_holder_email: x.email ?? "",
      },
    ],
  };
}

// ─── part 4: pause ──────────────────────────────────────────────────────────

/** Pause (the next two instalments) or resume an XSIP from a future date. */
export function pausePayload(regNo: string, effectiveIso: string, pause: boolean, remarks: string) {
  return { pause_data: [{ sip_reg_no: regNo, effective_date: dmy(effectiveIso), pause_flag: pause ? "Y" : "N", remarks: remarks.slice(0, 255) }] };
}

export function validatePause(effectiveIso: string, todayIso: string, nextDueIso: string | null, frequency: string | null): string[] {
  const e: string[] = [];
  if ((frequency ?? "").toUpperCase() === "DAILY") e.push("NSE does not pause a daily SIP.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveIso)) e.push("Pick the date the pause takes effect.");
  else {
    if (effectiveIso <= todayIso) e.push("The pause must take effect on a future date.");
    if (nextDueIso && effectiveIso >= nextDueIso) e.push("The pause must take effect before the next instalment.");
  }
  return e;
}

/** v1.9.8 XSIP_MOD: a new amount on a running SIP; NSE asks the client to authorise it. */
export function xsipModifyPayload(m: { regNo: string; amount: number; mobile: string | null; email: string | null; remarks: string }) {
  return {
    mod_data: [
      {
        sys_reg_no: m.regNo,
        primary_holder_email: m.email ?? "",
        primary_holder_mobile: m.mobile ?? "",
        sub_broker_code: "",
        sub_broker_arn: "",
        euin_number: "",
        folio_no: "",
        trans_mode: "",
        amount: amt(m.amount),
        units: "",
        remarks: m.remarks.slice(0, 100),
        send_2fa: "Y",
        send_comm: "Y",
        filler_1: "",
        filler_2: "",
        member_unique_id: "",
      },
    ],
  };
}

export function readModifyAnswer(body: unknown): { success: boolean; remark: string | null } | null {
  const r = firstRecord(body);
  const st = s(r?.status).toUpperCase();
  if (!r || !st) return null;
  return { success: /SUCCESS/.test(st), remark: s(r.status_remarks) || null };
}

export function readPauseAnswer(body: unknown): { success: boolean; remark: string | null } | null {
  if (!body || typeof body !== "object") return null;
  const list = (body as Record<string, unknown>).pause_data;
  const r = Array.isArray(list) ? (list[0] as Record<string, unknown> | undefined) : undefined;
  if (!r) return null;
  const st = s(r.pause_status).toUpperCase();
  if (!st) return null;
  return { success: st === "SUCCESS", remark: s(r.pause_remark) || null };
}

// ─── part 4: tracking ───────────────────────────────────────────────────────

const n2 = (v: unknown): number | null => {
  const x = Number(s(v).replace(/,/g, ""));
  return s(v) && Number.isFinite(x) ? x : null;
};

export function instalmentsPayload(regIds: string[]) {
  return { xsip_reg_id: regIds.join(","), client_code: "", from_date: "", to_date: "" };
}

export type InstalmentFacts = { regNo: string; nextDue: string | null; paid: number | null; amountPaid: number | null; lastPaid: string | null };

export function instalmentFromReport(row: Record<string, unknown>): InstalmentFacts | null {
  const regNo = s(row.sip_reg_number) || s(row.xsip_reg_id) || s(row.sip_reg_no);
  if (!regNo) return null;
  const paid = n2(row.no_of_installments_paid);
  return {
    regNo,
    nextDue: anyIsoFromNse(row.due_date),
    paid: paid == null ? null : Math.round(paid),
    amountPaid: n2(row.total_installment_amt_paid),
    lastPaid: anyIsoFromNse(row.prev_paid_date),
  };
}

/** NSE's allotment statement needs a date window of at most 30 days around the orders. */
export function allotmentPayload(orderIds: string[], fromIso: string, toIso: string) {
  return {
    order_ids: orderIds.join(","),
    from_date: dmyDash(fromIso),
    to_date: dmyDash(toIso),
    order_type: "ALL",
    sub_order_type: "ALL",
    client_code: "",
    transaction_type: "",
    order_status: "",
    settlement_type: "",
    member_unique_ids: "",
  };
}

export type AllotmentFacts = { orderNo: string; units: number; nav: number | null; amount: number | null; on: string | null; folio: string | null };

export function allotmentFromReport(row: Record<string, unknown>): AllotmentFacts | null {
  const orderNo = s(row.orderno) || s(row.order_no);
  const units = n2(row.allottedqty);
  if (!orderNo || units == null || units <= 0) return null;
  if (s(row.validflag) && !/^Y/i.test(s(row.validflag))) return null;
  return { orderNo, units, nav: n2(row.allottednav), amount: n2(row.allotmentamt), on: anyIsoFromNse(row.reportdate), folio: s(row.foliono) || null };
}

export function payoutPayload(orderIds: string[], fromIso: string, toIso: string) {
  return { report_type: "Order Date", from_date: dmyDash(fromIso), to_date: dmyDash(toIso), amc_code: "", order_id: orderIds.join(","), member_unique_ids: "" };
}

export type PayoutFacts = { orderId: string; amount: number | null; on: string | null; status: string | null; mode: string | null };

export function payoutFromReport(row: Record<string, unknown>): PayoutFacts | null {
  const orderId = s(row.order_id);
  if (!orderId) return null;
  return {
    orderId,
    amount: n2(row.allotted_amount),
    on: usIsoFromNse(row.funds_payout_date),
    status: s(row.funds_payout_status) || null,
    mode: s(row.payout_desc) || null,
  };
}

/** The earliest-to-latest window, cut into NSE's 30-day pieces. */
export function windows30(fromIso: string, toIso: string): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  let a = fromIso;
  while (a <= toIso && out.length < 12) {
    const b = addDaysIso(a, 29) < toIso ? addDaysIso(a, 29) : toIso;
    out.push([a, b]);
    a = addDaysIso(b, 1);
  }
  return out;
}

// ─── part 4: signed forms ───────────────────────────────────────────────────

export { UPLOAD_MAX_BYTES, UPLOAD_RULES } from "./upload-rules";

export type UploadInput =
  | { kind: "mandate"; clientCode: string; mandateId: string; ext: string; base64: string }
  | { kind: "fatca"; clientCode: string; pan: string; ext: string; base64: string }
  | { kind: "aof"; clientCode: string; ext: string; base64: string }
  | { kind: "cheque"; clientCode: string; accountNo: string; ifsc: string; accountType: string; ext: string; base64: string };

/** A file name NSE takes: letters, digits, underscore; within its length limit. */
export function uploadFileName(kind: UploadInput["kind"], clientCode: string, ext: string, today: string): string {
  const base = `${kind}_${clientCode}_${today.replace(/-/g, "")}`.replace(/[^A-Za-z0-9_]/g, "");
  return `${base.slice(0, 30 - ext.length - 1)}.${ext.toLowerCase()}`;
}

export function validateUpload(u: UploadInput, bytes: number): string[] {
  const e: string[] = [];
  const rule = UPLOAD_RULES[u.kind];
  if (!rule.ext.includes(u.ext.toLowerCase())) e.push(`NSE takes this form as ${rule.text}.`);
  if (bytes <= 0) e.push("The file is empty.");
  if (bytes > rule.maxMb * 1024 * 1024) e.push(`The file is larger than ${rule.maxMb} MB.`);
  if (!u.clientCode) e.push("The client has no NSE UCC.");
  if (u.kind === "mandate" && !/^\d{1,15}$/.test(u.mandateId)) e.push("Pick the mandate the scan is for.");
  if (u.kind === "fatca") {
    if (!/^[A-Z]{5}\d{4}[A-Z]$/.test(u.pan)) e.push("The client's PAN is not valid.");
    else if (u.pan[3] === "P") e.push("NSE takes a FATCA form scan only for a non-individual or HUF client.");
  }
  if (u.kind === "cheque" && (!u.accountNo || !IFSC_RE.test(u.ifsc))) e.push("Pick the bank the cheque is from.");
  return e;
}

export function uploadPayload(u: UploadInput, fileName: string): Record<string, string> {
  switch (u.kind) {
    case "mandate":
      return { client_code: u.clientCode, mandate_id: u.mandateId, file_name: fileName, file_data: u.base64 };
    case "fatca":
      return { file_name: fileName, pan_no: u.pan, file_data: u.base64 };
    case "aof":
      return { client_code: u.clientCode, file_name: fileName, document_type: "NRM", file_data: u.base64 };
    case "cheque":
      return { file_name: fileName, client_code: u.clientCode, account_no: u.accountNo, ifsc: u.ifsc, account_type: u.accountType || "SB", file_data: u.base64 };
  }
}

export function uploadPath(kind: UploadInput["kind"]): string {
  return kind === "mandate" ? NSE_PATHS.uploadMandate : kind === "fatca" ? NSE_PATHS.uploadFatca : kind === "aof" ? NSE_PATHS.uploadAof : NSE_PATHS.uploadCheque;
}

export function readUploadAnswer(body: unknown): { success: boolean; remark: string | null } | null {
  if (!body || typeof body !== "object") return null;
  const o = body as Record<string, unknown>;
  const st = s(o.status);
  if (!st) return null;
  return { success: st === "100", remark: s(o.message) || null };
}

// ─── part 4: cart ───────────────────────────────────────────────────────────

/** NSE's rules for paying several purchases at once (purchase_payment). */
export function validateBasket(orders: Array<{ clientCode: string; kind: string; exchangeRef: string | null; amount: number | null }>, mode: PaymentMode, mandateLimit: number | null): string[] {
  const e: string[] = [];
  if (!orders.length) return ["Pick at least one order."];
  if (orders.length > 50) e.push("NSE takes at most 50 orders in one payment.");
  if (new Set(orders.map((o) => o.clientCode)).size > 1) e.push("Orders paid together must be for the same client code.");
  if (orders.some((o) => o.kind !== "purchase")) e.push("Only purchases are paid this way.");
  if (orders.some((o) => !o.exchangeRef)) e.push("An order has no NSE number yet.");
  // Each order is its own debit, so the limit covers the largest, not the sum.
  const largest = orders.reduce((a, o) => Math.max(a, o.amount ?? 0), 0);
  if (mode === "MANDATE" && mandateLimit != null && mandateLimit < largest) e.push("The mandate's limit is below the amount of an order.");
  return e;
}

/**
 * A running SIP whose expected instalment is more than a week past with
 * nothing NSE reports as paid. A fact about NSE's record, not a verdict.
 */
export function sipLooksBehind(
  o: { kind: string; status: string; startDate: string | null; frequency: string | null; lastPaidDate: string | null; pausedFrom: string | null; trackedAt?: unknown },
  today: string
): boolean {
  if (o.kind !== "xsip" || o.status !== "accepted" || !o.startDate || !o.frequency || o.pausedFrom || !o.trackedAt) return false;
  const expected = o.lastPaidDate ? instalmentDate(o.lastPaidDate, o.frequency, 2) : o.startDate;
  return addDaysIso(expected, 7) < today;
}
