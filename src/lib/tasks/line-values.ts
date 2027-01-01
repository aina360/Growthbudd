/**
 * The request table's rows as edited on the web, and the way to and from what a
 * task stores (meta.request.lines). One place for the New task form and for
 * "Edit requests" on an existing task, so both save the same thing. Pure.
 */

import { requestAsksBank } from "@/lib/investors/bank-choice";
import { REQUEST_TYPE_BY_KEY } from "./request-types";
import { lineColumns, lineProblem, type LineMode } from "./request-lines";
import { asksInsuranceType, asksOldNewDetails, asksPaymentMode, asksPlatform, asksStartDate, hasTxnStatus, redemptionRouteProblem, STORED_TXN_STATUS_KEYS, type PaymentMode, type StoredTxnStatus, type TableLine } from "./request-table-rules";

/** A row as edited (strings, so a half-typed number survives). */
export type LineValues = {
  key: string;
  investorId: string;
  requestKey: string;
  insuranceType: string;
  schemeCode: string;
  schemeName: string;
  amcName: string;
  assetCategory: string;
  fromSchemeCode: string;
  fromSchemeName: string;
  amount: string;
  units: string;
  allUnits: boolean;
  folio: string;
  sipDay: string;
  /** A SIP registration's start date, YYYY-MM-DD (flag sipStartDate). */
  startDate: string;
  /** The bank to use, as a label (flag preferredBankChoice). */
  preferredBank: string;
  /** The platform it goes through, by name (flag taskPlatform). */
  platform: string;
  frequency: string;
  mode: "" | LineMode;
  /** How the client pays (rows that take money in). */
  paymentMode: "" | PaymentMode;
  oldDetails: string;
  newDetails: string;
  note: string;
  /** How the transaction went (Financial rows); "" = Pending. */
  txnStatus: "" | StoredTxnStatus;
  /** In Business Entries already (false: that entry was deleted); not edited here. */
  booked?: boolean;
};

export type FamilyMember = { id: string; name: string; role: string; isSelf: boolean };

let seq = 0;
export const emptyLine = (investorId = "", requestKey = ""): LineValues => ({
  key: `l${++seq}`,
  investorId,
  requestKey,
  insuranceType: "",
  schemeCode: "",
  schemeName: "",
  amcName: "",
  assetCategory: "",
  fromSchemeCode: "",
  fromSchemeName: "",
  amount: "",
  units: "",
  allUnits: false,
  folio: "",
  sipDay: "",
  startDate: "",
  preferredBank: "",
  platform: "",
  frequency: "monthly",
  mode: "",
  paymentMode: "",
  oldDetails: "",
  newDetails: "",
  note: "",
  txnStatus: "",
});

/** Parse a typed rupee / unit figure ("5,00,000" → 500000); null when blank or bad. */
export const lineNum = (s: string): number | null => {
  const t = s.replace(/,/g, "").trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

/** A stored row, ready to edit. */
export function lineValuesOf(l: Partial<TableLine>): LineValues {
  const s = (v: unknown) => (v == null ? "" : String(v));
  return {
    ...emptyLine(s(l.investorId), s(l.requestKey)),
    insuranceType: s(l.insuranceType),
    schemeCode: s(l.schemeCode),
    schemeName: s(l.schemeName),
    amcName: s(l.amcName),
    assetCategory: s(l.assetCategory),
    fromSchemeCode: s(l.fromSchemeCode),
    fromSchemeName: s(l.fromSchemeName),
    amount: s(l.amount),
    units: s(l.units),
    allUnits: l.allUnits === true,
    folio: s(l.folio),
    sipDay: s(l.sipDay),
    startDate: s(l.startDate),
    preferredBank: s(l.preferredBank),
    platform: s(l.platform),
    frequency: s(l.frequency) || "monthly",
    mode: l.mode ?? "",
    paymentMode: l.paymentMode ?? "",
    oldDetails: s(l.oldDetails),
    newDetails: s(l.newDetails),
    note: s(l.note),
    txnStatus: STORED_TXN_STATUS_KEYS.find((k) => k === l.txnStatus) ?? "",
    booked: typeof l.booked === "boolean" ? l.booked : undefined,
  };
}

/** The table's rows as the API takes them, or an error to show. */
export function tableLinesOf(
  lines: LineValues[],
  who: { clientId: string; clientName: string; /** The rows are for a lead; clientName is its name. */ lead?: boolean; members: Array<Pick<FamilyMember, "id" | "name">> },
  firm: { sipStartDate?: boolean; bankChoice?: boolean; redemptionRoute?: boolean; platform?: boolean } = {},
): { lines: TableLine[] } | { error: string } {
  if (!who.clientId && !who.lead) return { error: "Pick the client these requests are for." };
  const used = lines.filter((l) => l.requestKey || l.schemeName.trim() || l.amount.trim());
  if (!used.length) return { error: "Add at least one request." };
  const out: TableLine[] = [];
  for (const [i, l] of used.entries()) {
    const cols = lineColumns(REQUEST_TYPE_BY_KEY[l.requestKey]);
    const amount = lineNum(l.amount);
    const units = lineNum(l.units);
    if ((cols.has("amount") && l.amount.trim() && amount == null) || (cols.has("units") && !l.allUnits && l.units.trim() && units == null)) {
      return { error: `Row ${i + 1}: enter amounts and units as numbers.` };
    }
    const id = who.lead ? "" : l.investorId || who.clientId;
    const line: TableLine = {
      investorId: id,
      investorName: who.members.find((m) => m.id === id)?.name ?? who.clientName,
      requestKey: l.requestKey,
      ...(asksInsuranceType(l.requestKey) && l.insuranceType ? { insuranceType: l.insuranceType } : {}),
      ...(cols.has("scheme") && l.schemeName.trim()
        ? {
            schemeName: l.schemeName.trim(),
            ...(l.schemeCode ? { schemeCode: l.schemeCode } : {}),
            ...(l.amcName ? { amcName: l.amcName } : {}),
            ...(l.assetCategory ? { assetCategory: l.assetCategory } : {}),
          }
        : {}),
      ...(cols.has("fromScheme") && l.fromSchemeName.trim()
        ? { fromSchemeName: l.fromSchemeName.trim(), ...(l.fromSchemeCode ? { fromSchemeCode: l.fromSchemeCode } : {}) }
        : {}),
      ...(cols.has("amount") && amount != null ? { amount } : {}),
      ...(cols.has("units") && l.allUnits ? { allUnits: true } : {}),
      ...(cols.has("units") && !l.allUnits && units != null ? { units } : {}),
      ...(cols.has("folio") && l.folio.trim() ? { folio: l.folio.trim() } : {}),
      ...(cols.has("sipDay") && l.sipDay ? { sipDay: l.sipDay } : {}),
      ...(cols.has("frequency") && l.frequency ? { frequency: l.frequency } : {}),
      ...(firm.sipStartDate && asksStartDate(l.requestKey) && l.startDate ? { startDate: l.startDate } : {}),
      ...(firm.bankChoice && requestAsksBank(l.requestKey) && l.preferredBank ? { preferredBank: l.preferredBank } : {}),
      ...(firm.platform && asksPlatform(l.requestKey) && l.platform ? { platform: l.platform } : {}),
      ...(cols.has("mode") && l.mode ? { mode: l.mode } : {}),
      ...(asksPaymentMode(l.requestKey) && l.paymentMode ? { paymentMode: l.paymentMode } : {}),
      ...(asksOldNewDetails(l.requestKey) && l.oldDetails.trim() ? { oldDetails: l.oldDetails.trim() } : {}),
      ...(asksOldNewDetails(l.requestKey) && l.newDetails.trim() ? { newDetails: l.newDetails.trim() } : {}),
      ...(l.note.trim() ? { note: l.note.trim() } : {}),
      ...(l.txnStatus && hasTxnStatus(l.requestKey, "", true) ? { txnStatus: l.txnStatus } : {}),
      ...(l.booked === undefined ? {} : { booked: l.booked }),
    };
    const problem = lineProblem(line, i, who.lead) ?? (firm.redemptionRoute ? redemptionRouteProblem(line, i) : null);
    if (problem) return { error: problem };
    out.push(line);
  }
  return { lines: out };
}
