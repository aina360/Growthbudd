"use client";

/**
 * BusinessEntryForm — header + Zoho-style scheme sub-form for a Business Closing
 * Entry. Each line picks a scheme from the shared MF catalog (category + AMC
 * auto-fill, with a free-text fallback for PMS/AIF), its own amount and
 * transaction type, plus a "from scheme" for switch / STP / SWP.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, Trash2, Loader2, Search, Save } from "lucide-react";
import { SelectField } from "@/components/ui/SelectField";
import { MultiSelectField } from "@/components/ui/MultiSelectField";
import { confirmDialog } from "@/components/ui/ConfirmProvider";
import { platformOptions, associateOptions, productOptions, type DropdownRow } from "@/lib/business/dropdowns";
import { DateField } from "@/components/ui/DateField";
import { SchemeAutocomplete } from "@/components/mf/SchemeAutocomplete";
import { useToast } from "@/components/ui/Toast";
import { classifyAssetClass } from "@/lib/business/asset-class";
import { COB_TYPE, SIF_TYPES, WEEKLY_SIP_TYPE, ZOHO_TYPES, isSifType, zohoTypeFromValue, zohoValue } from "@/lib/business/zoho-types";
import { failureReason } from "@/lib/business/failure-reason";
import { SIP_ENTRY_DATES_FLAG, SIP_START_DATE_FLAG } from "@/lib/tasks/request-table-rules";
import { ENTRY_PAN_FLAG } from "@/lib/business/entry-pan";
import { PAN_PROBLEM, panProblem } from "@/lib/leads/pan-field";
import { ENTRY_BANK_FLAG, PREFERRED_BANK_FLAG, txnAsksBank } from "@/lib/investors/bank-choice";
import { useBankChoices } from "@/components/investors/useBankChoices";
import { CLIENT_PICKER_IDS_FLAG, clientPickerIds, type ClientPickerIds } from "@/lib/investors/picker-ids";
import { isFieldAllowed } from "@/lib/auth/field-gate";
import { formatDate } from "@/lib/format";
import { isSipPause, SIP_PAUSE_MONTHS, sipResumeDate } from "@/lib/business/sip-pause";
import {
  newEntryStatus, ENTRY_STATUS_FLAG, ENTRY_STATUS_LABEL, ENTRY_TRANSACTION_TYPES, ENTRY_TXN_TYPE_FLAG, ENTRY_BUSINESS_TYPES, ENTRY_BUSINESS_TYPE_FLAG, BUSINESS_TYPE_LABEL, SIP_NO_ASSET_CLASS_FLAG,
  TRANSACTION_TYPE_LABEL, isSipLine, takesUnits, ENTRY_ASSOCIATE_FLAG, ENTRY_SHORT_FORM_FLAG, moveSifLines, offersTxnType, asksFrequency, frequencyOnTypeChange,
} from "@/lib/business/entry-options";
import { useFirmFlag } from "@/components/common/FirmFlags";
import { ENTRY_ADD_BELOW_FLAG } from "@/lib/business/entry-on-status";
import { LINE_REMARKS_MAX } from "@/lib/business/line-limits";

/**
 * Per-product-type behaviour for each Schemes line. Only Mutual Fund uses the
 * AMFI scheme catalog + the full SIP/Switch/STP/SWP transaction set; PMS / AIF /
 * SIF / Bond / NCD are free-typed instruments with the transaction types that
 * actually apply to them.
 */
interface ProductConfig {
  schemeLabel: string;
  schemePlaceholder: string;
  /** Use the MF catalog autocomplete (true) or a plain text input (false). */
  catalog: boolean;
  /** Transaction types allowed for this product (subset of TXN_OPTS keys). */
  txnTypes: string[];
  /** Product-specific labels for txn types (e.g. equity calls a Lumpsum a "Buy"
   *  and a Redemption a "Sell"). Falls back to the generic TXN_OPTS label. */
  txnLabels?: Record<string, string>;
  /** Default asset class for new/converted lines. */
  defaultAssetClass?: string;
  /** Asset class is fixed for this product (e.g. Bond/NCD = Debt) — shown read-only. */
  lockAssetClass?: boolean;
}
const PRODUCT_CONFIG: Record<string, ProductConfig> = {
  mutual_fund: { schemeLabel: "Scheme", schemePlaceholder: "Search your Scheme Master…", catalog: true,
    txnTypes: ["lumpsum", "additional_purchase", "sip", "sip_topup", "sip_stop", "switch", "stp", "swp", "redemption", "other"] },
  // Direct Equity is bought/sold, not SIP'd/switched — show Buy/Sell, not the MF set.
  direct_equity: { schemeLabel: "Stock / scrip", schemePlaceholder: "Stock name or symbol (e.g. RELIANCE)…", catalog: false,
    txnTypes: ["lumpsum", "additional_purchase", "redemption", "other"],
    txnLabels: { lumpsum: "Buy", additional_purchase: "Buy (add-on)", redemption: "Sell" },
    defaultAssetClass: "equity" },
  pms: { schemeLabel: "Strategy", schemePlaceholder: "PMS strategy name…", catalog: false,
    txnTypes: ["lumpsum", "additional_purchase", "redemption", "other"], defaultAssetClass: "equity" },
  aif: { schemeLabel: "Scheme / fund", schemePlaceholder: "AIF scheme name…", catalog: false,
    txnTypes: ["lumpsum", "additional_purchase", "redemption", "other"], defaultAssetClass: "other" },
  sif: { schemeLabel: "Strategy", schemePlaceholder: "SIF strategy name…", catalog: false,
    txnTypes: ["lumpsum", "additional_purchase", "sip", "sip_topup", "sip_stop", "redemption", "other"], defaultAssetClass: "equity" },
  bond: { schemeLabel: "Bond / instrument", schemePlaceholder: "Bond name / ISIN…", catalog: false,
    txnTypes: ["lumpsum", "redemption", "other"], defaultAssetClass: "debt", lockAssetClass: true },
  ncd: { schemeLabel: "NCD / instrument", schemePlaceholder: "NCD name / ISIN…", catalog: false,
    txnTypes: ["lumpsum", "redemption", "other"], defaultAssetClass: "debt", lockAssetClass: true },
  p2p: { schemeLabel: "Platform / plan", schemePlaceholder: "P2P platform / plan…", catalog: false,
    txnTypes: ["lumpsum", "additional_purchase", "redemption", "other"], defaultAssetClass: "debt" },
  las: { schemeLabel: "Facility", schemePlaceholder: "Loan-against-securities facility…", catalog: false,
    txnTypes: ["lumpsum", "redemption", "other"], defaultAssetClass: "other" },
  other: { schemeLabel: "Item", schemePlaceholder: "Product / item name…", catalog: false,
    txnTypes: ["lumpsum", "additional_purchase", "sip", "sip_topup", "sip_stop", "redemption", "other"] },
};
// A type the firm added itself behaves like "Other".
const productCfg = (pt: string): ProductConfig => PRODUCT_CONFIG[pt] ?? PRODUCT_CONFIG.other;
const TXN_OPTS: [string, string][] = [
  ["lumpsum", "Lumpsum"], ["additional_purchase", "Additional Purchase"], ["sip", "SIP"],
  ["sip_topup", "SIP Top-Up"], ["sip_stop", "SIP Stop"], ["other", "Others"],
  ["switch", "Switch"], ["stp", "STP"], ["swp", "SWP"], ["redemption", "Redemption"],
];
const FREQ_OPTS: [string, string][] = [
  ["one_time", "One-time"], ["daily", "Daily"], ["weekly", "Weekly"], ["monthly", "Monthly"], ["quarterly", "Quarterly"], ["half_yearly", "Half-yearly"], ["yearly", "Yearly"],
];
const CLASS_OPTS: [string, string][] = [
  ["equity", "Equity"], ["hybrid", "Hybrid"], ["debt", "Debt"], ["liquid", "Liquid"], ["gold", "Gold"], ["other", "Other"],
];
const STATUS_OPTS = ["draft", "confirmed"];
/** With the firm's switch: None first, and Reject. */
const MORE_STATUS_OPTS = ["none", "draft", "confirmed", "rejected"];
const NEEDS_FREQ = new Set(["sip", "sip_stop", "stp", "swp"]);
const NEEDS_FROM = new Set(["switch", "stp", "swp"]);
/** Recurring installments (amount is per-installment, not a one-time figure). */
const RECURRING_TXN = new Set(["sip", "sip_stop", "stp", "swp"]);
/** Money leaving the book — never adds to "business booked". A SIP Stop is a
 *  reduction of the SIP book, so it likewise must not count as positive business. */
const OUTFLOW_TXN = new Set(["redemption", "swp", "sip_stop"]);

type Line = {
  key: string;
  schemeCode: string;
  schemeName: string;
  amcName: string;
  assetCategory: string;
  assetClass: string;
  txnType: string;
  /** A firm's own label for the type (Zoho picklist, lib/business/zoho-types.ts); "" = standard. */
  typeLabel: string;
  amount: string;
  /** Units redeemed or switched (Redemption and Switch lines), and "every unit held" instead of a number. */
  units: string;
  allUnits: boolean;
  frequency: string;
  sipDate: string;
  /** The SIP's start date, YYYY-MM-DD (flag sipStartDate or sipEntryDates). */
  sipStartDate: string;
  /** The SIP reminder date, YYYY-MM-DD (flag sipEntryDates). */
  sipReminderDate: string;
  /** A "SIP Pause" line: months paused ("1".."12") and the date it begins. */
  sipPauseMonths: string;
  sipPauseDate: string;
  /** The bank to use, as a label (flag preferredBankChoice). */
  preferredBank: string;
  fromSchemeCode: string;
  fromSchemeName: string;
  fromAssetClass: string;
  folioNo: string;
  /** This row's own remarks (the line's `notes`). */
  notes: string;
};

let _k = 0;
const blankLine = (): Line => ({
  key: `l${++_k}`, schemeCode: "", schemeName: "", amcName: "", assetCategory: "", assetClass: "equity",
  txnType: "lumpsum", typeLabel: "", amount: "", units: "", allUnits: false, frequency: "", sipDate: "", sipStartDate: "", sipReminderDate: "", sipPauseMonths: "", sipPauseDate: "", preferredBank: "", fromSchemeCode: "", fromSchemeName: "", fromAssetClass: "", folioNo: "", notes: "",
});
/** A blank line already set to the product's first type and default class. */
function blankLineFor(pt: string): Line {
  const c = productCfg(pt);
  const l = blankLine();
  l.txnType = c.txnTypes[0];
  if (c.defaultAssetClass) l.assetClass = c.defaultAssetClass;
  return l;
}
/** Has the person typed anything into this line? */
const lineTouched = (l: Line) => !!(l.schemeName.trim() || l.amount.trim());
/** A redemption or switch can be given as units (or all units) instead of an amount. */
const byUnits = (l: Line) => takesUnits(l.txnType) && (l.allUnits || Number(l.units) > 0);
/** A line is ready to save: a scheme, and an amount (or, for a redemption or switch, its units). */
const lineReady = (l: Line) => !!l.schemeName.trim() && (Number(l.amount) > 0 || byUnits(l));

function inr(n: number): string {
  if (!Number.isFinite(n)) return "₹0";
  return `₹${Math.round(n).toLocaleString("en-IN")}`;
}

type InitialEntry = {
  id: string;
  investorId: string | null;
  clientName: string;
  productType: string;
  platform?: string | null;
  chequeNo?: string | null;
  clientBank?: string | null;
  /** The PAN typed on this entry; null = the client's own. */
  pan?: string | null;
  chequeDate?: string | null;
  transactionType?: string | null;
  businessType?: string | null;
  associateName?: string | null;
  businessDate: string;
  status: string;
  rmId: string | null;
  amcName: string | null;
  folioNo: string | null;
  notes: string | null;
};
type InitialLine = any;

export function BusinessEntryForm({
  initial,
  initialLines,
  members,
  currentUserId,
  prefillClient,
  zohoTypes = false,
  dropdowns,
}: {
  initial?: InitialEntry;
  initialLines?: InitialLine[];
  members: { id: string; name: string }[];
  currentUserId: string;
  /** Pre-select the client on a NEW entry (e.g. opened from a blueprint action). */
  prefillClient?: { id: string; name: string };
  /** The firm has the "zohoImport" flag: offer Zoho's own types in the picklist. */
  zohoTypes?: boolean;
  /** The firm's Product type and Platform lists (Settings → Dropdown options). */
  dropdowns: { products: DropdownRow[]; platforms: DropdownRow[]; associates: DropdownRow[] };
}) {
  const router = useRouter();
  const toast = useToast();
  const isEdit = !!initial;

  const [investorId, setInvestorId] = useState(initial?.investorId ?? prefillClient?.id ?? "");
  const [clientName, setClientName] = useState(initial?.clientName ?? prefillClient?.name ?? "");
  // A NEW entry may book several products at once — each gets its own schemes
  // section and is saved as its own entry. An existing entry is one product.
  const [productTypes, setProductTypes] = useState<string[]>([initial?.productType ?? "mutual_fund"]);
  const [platform, setPlatform] = useState(initial?.platform ?? "");
  // A Physical entry's cheque (flag businessEntryPhysical).
  const [chequeNo, setChequeNo] = useState(initial?.chequeNo ?? "");
  const [chequeDate, setChequeDate] = useState(initial?.chequeDate ?? "");
  const [physicalOn, setPhysicalOn] = useState(false);
  // A SIP line's start date (flag sipStartDate). The value is kept and sent
  // back whether or not the box shows, so an edit never wipes it.
  const [startDateOn, setStartDateOn] = useState(false);
  // The SIP reminder date (flag sipEntryDates), which also asks the start date.
  const [reminderDateOn, setReminderDateOn] = useState(false);
  // None / Reject statuses, the Transaction Type field, no Asset class on a SIP line.
  const moreStatuses = useFirmFlag(ENTRY_STATUS_FLAG);
  const [txnTypeOn, setTxnTypeOn] = useState(false);
  const [noSipClass, setNoSipClass] = useState(false);
  const [transactionType, setTransactionType] = useState(initial?.transactionType ?? "");
  const [businessTypeOn, setBusinessTypeOn] = useState(false);
  const [businessType, setBusinessType] = useState(initial?.businessType ?? "");
  // The shorter form (flag entryShortForm) and the Associate Name box (flag entryAssociateName).
  const [shortForm, setShortForm] = useState(false);
  const [associateOn, setAssociateOn] = useState(false);
  const [associateName, setAssociateName] = useState(initial?.associateName ?? "");
  // Pick which of the client's banks a purchase, redemption or SIP uses (flag preferredBankChoice).
  const [bankOn, setBankOn] = useState(false);
  // One bank for the entry, from the client's profile (flag businessEntryBank).
  const [entryBankOn, setEntryBankOn] = useState(false);
  const [clientBank, setClientBank] = useState(initial?.clientBank ?? "");
  // The PAN box (flag businessEntryPan): filled from the client's profile, or
  // typed. null = as on the profile; a string = what the person typed.
  const [panOn, setPanOn] = useState(false);
  const [typedPan, setTypedPan] = useState<string | null>(initial?.pan ?? null);
  // An edit sends the PAN only when the box or the client changed.
  const [panChanged, setPanChanged] = useState(false);
  // The client search shows PAN and CAN under each name (flag clientPickerIds);
  // the PAN only where the firm's licence shows PAN at all.
  const [pickerIds, setPickerIds] = useState<{ on: boolean; pan: boolean }>({ on: false, pan: false });
  useEffect(() => {
    fetch("/api/me").then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        setPhysicalOn(j?.license?.featureFlags?.businessEntryPhysical === true);
        const entryDates = j?.license?.featureFlags?.[SIP_ENTRY_DATES_FLAG] === true;
        setStartDateOn(j?.license?.featureFlags?.[SIP_START_DATE_FLAG] === true || entryDates);
        setReminderDateOn(entryDates);
        setBankOn(j?.license?.featureFlags?.[PREFERRED_BANK_FLAG] === true);
        setTxnTypeOn(j?.license?.featureFlags?.[ENTRY_TXN_TYPE_FLAG] === true);
        setBusinessTypeOn(j?.license?.featureFlags?.[ENTRY_BUSINESS_TYPE_FLAG] === true);
        setNoSipClass(j?.license?.featureFlags?.[SIP_NO_ASSET_CLASS_FLAG] === true);
        setShortForm(j?.license?.featureFlags?.[ENTRY_SHORT_FORM_FLAG] === true);
        setAssociateOn(j?.license?.featureFlags?.[ENTRY_ASSOCIATE_FLAG] === true);
        setEntryBankOn(j?.license?.featureFlags?.[ENTRY_BANK_FLAG] === true);
        setPanOn(j?.license?.featureFlags?.[ENTRY_PAN_FLAG] === true && isFieldAllowed(j?.license, "investor", "pan"));
        const idsOn = j?.license?.featureFlags?.[CLIENT_PICKER_IDS_FLAG] === true;
        setPickerIds({ on: idsOn, pan: idsOn && isFieldAllowed(j?.license, "investor", "pan") });
      }).catch(() => {});
  }, []);
  const isPhysical = physicalOn && /physical/i.test(platform);
  const [businessDate, setBusinessDate] = useState(initial?.businessDate ?? new Date().toISOString().slice(0, 10));
  const [status, setStatus] = useState(initial && MORE_STATUS_OPTS.includes(initial.status) ? initial.status : newEntryStatus(moreStatuses));
  const [rmId, setRmId] = useState(initial?.rmId ?? currentUserId);
  // AMC and Folio are not entry-level fields — each scheme row carries its own
  // (the AMC from the MF catalog), since one entry can mix AMCs and folios. The
  // entry-level amcName / folioNo are derived from the lines on save.
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [busy, setBusy] = useState(false);

  const [linesBy, setLinesBy] = useState<Record<string, Line[]>>(() => ({
    [initial?.productType ?? "mutual_fund"]:
      initialLines && initialLines.length
        ? initialLines.map((l: any) => ({
            key: `l${++_k}`,
            schemeCode: l.schemeCode ?? "", schemeName: l.schemeName ?? "", amcName: l.amcName ?? "",
            assetCategory: l.assetCategory ?? "", assetClass: l.assetClass ?? "equity",
            txnType: l.txnType ?? "lumpsum", typeLabel: l.typeLabel ?? "", amount: l.amount != null ? String(l.amount) : "",
            units: l.units != null ? String(Number(l.units)) : "", allUnits: l.allUnits === true,
            frequency: l.frequency ?? "", sipDate: l.sipDate ?? "", sipStartDate: l.sipStartDate ?? "", sipReminderDate: l.sipReminderDate ?? "", preferredBank: l.preferredBank ?? "", fromSchemeCode: l.fromSchemeCode ?? "", fromSchemeName: l.fromSchemeName ?? "",
            sipPauseMonths: l.sipPauseMonths != null ? String(l.sipPauseMonths) : "", sipPauseDate: l.sipPauseDate ?? "",
            fromAssetClass: l.fromAssetClass ?? "",
            // An entry saved before Folio moved to the rows keeps its one folio, on every row without its own.
            folioNo: l.folioNo ?? initial?.folioNo ?? "",
            notes: l.notes ?? "",
          }))
        : [blankLine()],
  }));
  const linesOf = (pt: string) => linesBy[pt] ?? [];
  const setLinesOf = (pt: string) => (fn: (ls: Line[]) => Line[]) =>
    setLinesBy((m) => ({ ...m, [pt]: fn(m[pt] ?? []) }));

  // What the entry already holds stays on offer, listed or not.
  const products = productOptions(dropdowns.products, initial?.productType);
  const platforms = platformOptions(dropdowns.platforms, initial?.platform);
  const associates = associateOptions(dropdowns.associates, initial?.associateName);
  const productLabel = (pt: string) => products.find((o) => o.value === pt)?.label ?? pt;
  const multi = productTypes.length > 1;
  const bankLists = useBankChoices((bankOn || entryBankOn) && investorId ? [investorId] : []);
  const clientBanks = bankLists[investorId];
  const onlyBank = !isEdit && clientBanks?.length === 1 ? clientBanks[0] : "";
  // A client with one bank: it is that one, still changeable to "Not set".
  useEffect(() => {
    if (entryBankOn && onlyBank) setClientBank(onlyBank);
  }, [entryBankOn, onlyBank, investorId]);
  const banks = (bankOn && bankLists[investorId]) || [];

  /** Another client has other banks: the rows forget the one picked. */
  function changeClient(id: string, name: string) {
    if (id !== investorId) setClientBank("");
    // A PAN typed for one person is not carried to another.
    if (id !== investorId) { setTypedPan(null); setPanChanged(true); }
    if (id !== investorId) setLinesBy((m) => Object.fromEntries(Object.entries(m).map(([pt, ls]) => [pt, ls.map((l) => ({ ...l, preferredBank: "" }))])));
    setInvestorId(id);
    setClientName(name);
  }

  /** Editing an entry: switch its one product and re-normalise every line to
   *  the new product's rules (an out-of-range transaction type, the default
   *  asset class, no catalog code outside catalog mode). */
  function changeProduct(pt: string) {
    const from = productTypes[0];
    if (pt === from) return;
    const c = productCfg(pt);
    setProductTypes([pt]);
    setLinesBy((m) => ({
      [pt]: (m[from] ?? []).map((l) => ({
        ...l,
        txnType: c.txnTypes.includes(l.txnType) ? l.txnType : c.txnTypes[0],
        typeLabel: c.txnTypes.includes(l.txnType) && !(l.typeLabel === COB_TYPE.label && pt !== "mutual_fund")
          && !(isSifType(l.typeLabel) && pt !== "mutual_fund" && pt !== "sif") ? l.typeLabel : "",
        assetClass: c.lockAssetClass && c.defaultAssetClass
          ? c.defaultAssetClass // fixed for this product (e.g. Bond/NCD = Debt)
          : !c.catalog && c.defaultAssetClass && (!l.assetClass || l.assetClass === "equity")
            ? c.defaultAssetClass
            : l.assetClass,
        schemeCode: c.catalog ? l.schemeCode : "",
      })),
    }));
  }

  /** A new entry: tick or untick products. A product dropped with schemes
   *  typed in asks first; at least one product always stays. */
  async function pickProducts(next: string[]) {
    if (next.length === 0) return;
    const dropped = productTypes.filter((p) => !next.includes(p) && linesOf(p).some(lineTouched));
    if (dropped.length) {
      const ok = await confirmDialog({
        title: `Remove ${dropped.map(productLabel).join(", ")}?`,
        message: "The schemes typed under it will be cleared.",
        confirmLabel: "Remove",
        tone: "danger",
      });
      if (!ok) return;
    }
    // Keep the order they were picked in.
    const order = [...productTypes.filter((p) => next.includes(p)), ...next.filter((p) => !productTypes.includes(p))];
    setProductTypes(order);
    setLinesBy((m) => {
      const out: Record<string, Line[]> = {};
      for (const p of order) out[p] = m[p]?.length ? m[p] : [blankLineFor(p)];
      return out;
    });
  }

  async function save() {
    if (!clientName.trim()) { toast.error("Pick or enter a client", "Missing client"); return; }
    if (panOn && panChanged && panProblem(typedPan)) { toast.error(PAN_PROBLEM, "PAN Card"); return; }
    const typed = productTypes.map((pt) => ({ pt, cleaned: linesOf(pt).filter(lineReady) }));
    const empty = typed.find((p) => p.cleaned.length === 0);
    if (empty) {
      toast.error(multi ? `Add at least one line with an amount under ${productLabel(empty.pt)}` : "Add at least one scheme with an amount", "No schemes");
      return;
    }
    // A SIF row among mutual fund schemes is saved on a SIF entry.
    const parts = moveSifLines(typed);
    const several = parts.length > 1;
    if (isEdit && several) {
      toast.error("A SIF row is saved as a SIF entry of its own. Remove it here and add it as a new entry.", "SIF");
      return;
    }
    setBusy(true);
    try {
      // Entry-level AMC is derived from the lines (first scheme that carries one)
      // — kept for list/detail summaries now that AMC lives per scheme.
      const headerAmc = (ls: Line[]) => ls.find((l) => l.amcName?.trim())?.amcName?.trim() || null;
      const toLines = (cleaned: Line[]) => cleaned.map((l) => ({
          schemeCode: l.schemeCode || null, schemeName: l.schemeName.trim(), amcName: l.amcName || null,
          assetCategory: l.assetCategory || null, assetClass: l.assetClass,
          txnType: l.txnType, typeLabel: l.typeLabel || null, amount: Number(l.amount) || 0,
          units: !l.allUnits && Number(l.units) > 0 ? Number(l.units) : null,
          allUnits: l.allUnits,
          // Where the box is not asked (a plain SIP on the short form), the SIP is monthly.
          frequency: NEEDS_FREQ.has(l.txnType) ? l.frequency || (asksFrequency(shortForm, l.txnType, l.typeLabel, l.frequency) ? null : "monthly") : null,
          sipDate: l.txnType === "sip" ? l.sipDate || null : null,
          sipStartDate: l.txnType === "sip" ? l.sipStartDate || null : null,
          sipReminderDate: l.txnType === "sip" ? l.sipReminderDate || null : null,
          sipPauseMonths: isSipPause(l.typeLabel) ? Number(l.sipPauseMonths) || null : null,
          sipPauseDate: isSipPause(l.typeLabel) ? l.sipPauseDate || null : null,
          preferredBank: txnAsksBank(l.txnType) ? l.preferredBank || null : null,
          fromSchemeCode: NEEDS_FROM.has(l.txnType) ? l.fromSchemeCode || null : null,
          fromSchemeName: NEEDS_FROM.has(l.txnType) ? l.fromSchemeName || null : null,
          fromAssetClass: NEEDS_FROM.has(l.txnType) ? l.fromAssetClass || null : null,
          folioNo: l.folioNo || null,
          notes: l.notes.trim() || null,
        }));
      const first = parts[0];
      const body = {
        investorId: investorId || null,
        clientName: clientName.trim(),
        productType: first.pt, platform: platform.trim() || null, businessDate, status, rmId: rmId || null,
        ...(physicalOn ? { chequeNo: isPhysical ? chequeNo.trim() || null : null, chequeDate: isPhysical ? chequeDate || null : null } : {}),
        ...(entryBankOn ? { clientBank: clientBank || null } : {}),
        ...(txnTypeOn ? { transactionType: transactionType || null } : {}),
        ...(associateOn ? { associateName: associateName || null } : {}),
        ...(businessTypeOn ? { businessType: businessType || null } : {}),
        ...(panOn && panChanged ? { pan: typedPan || null } : {}),
        amcName: headerAmc(first.cleaned),
        // One product: the first row's folio stands for the entry. Several products: each row carries its own.
        folioNo: several ? null : first.cleaned.find((l) => l.folioNo.trim())?.folioNo.trim() || null,
        notes: notes.trim() || null,
        lines: toLines(first.cleaned),
        // Several products: one entry each, saved together.
        ...(!isEdit && several
          ? { products: parts.map((p) => ({ productType: p.pt, amcName: headerAmc(p.cleaned), lines: toLines(p.cleaned) })) }
          : {}),
      };
      const res = await fetch(isEdit ? `/api/business-entries/${initial!.id}` : "/api/business-entries", {
        method: isEdit ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { toast.error(failureReason(j), "Save failed"); return; }
      const saved = Array.isArray(j.ids) ? j.ids.length : 1;
      toast.success(isEdit ? "Entry updated" : saved > 1 ? `${saved} business entries saved` : "Business entry saved");
      router.push(saved > 1 ? "/dashboard/business-entries" : `/dashboard/business-entries/${isEdit ? initial!.id : j.id}`);
      router.refresh();
    } catch {
      toast.error("Network error — please try again", "Save failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="card-surface p-5 grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <div className="sm:col-span-2 lg:col-span-1">
          <Label>Client</Label>
          <ClientField ids={pickerIds} value={clientName} onPick={(c) => changeClient(c.id, c.name)} onText={(v) => changeClient("", v)} />
        </div>
        {panOn && <ClientPanField investorId={investorId} typed={typedPan} onType={(v) => { setTypedPan(v); setPanChanged(true); }} />}
        <div>
          <Label>Product type</Label>
          {isEdit ? (
            <SelectField value={productTypes[0]} onChange={(e) => changeProduct(e.target.value)} className="w-full">
              {products.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </SelectField>
          ) : (
            <MultiSelectField
              values={productTypes}
              onChange={(v) => { void pickProducts(v); }}
              options={products.map((o) => ({ value: o.value, label: o.label }))}
              placeholder="Pick one or more"
              className="w-full"
            />
          )}
        </div>
        <div>
          <Label>Platform</Label>
          <SelectField value={platform} onChange={(e) => setPlatform(e.target.value)} className="w-full" searchable searchPlaceholder="Search platforms…">
            <option value="">Not set</option>
            {platforms.map((p) => <option key={p} value={p}>{p}</option>)}
          </SelectField>
        </div>
        {associateOn && (
          <div>
            <Label>Associate Name</Label>
            <SelectField value={associateName} onChange={(e) => setAssociateName(e.target.value)} className="w-full" searchable searchPlaceholder="Search names…">
              <option value="">Not set</option>
              {associates.map((n) => <option key={n} value={n}>{n}</option>)}
            </SelectField>
          </div>
        )}
        {txnTypeOn && (
          <div>
            <Label>Transaction Type</Label>
            <SelectField value={transactionType} onChange={(e) => setTransactionType(e.target.value)} className="w-full">
              <option value="">Not set</option>
              {ENTRY_TRANSACTION_TYPES.map((v) => <option key={v} value={v}>{TRANSACTION_TYPE_LABEL[v]}</option>)}
            </SelectField>
          </div>
        )}
        {businessTypeOn && (
          <div>
            <Label>Business Type</Label>
            <SelectField value={businessType} onChange={(e) => setBusinessType(e.target.value)} className="w-full">
              <option value="">Not set</option>
              {ENTRY_BUSINESS_TYPES.map((v) => <option key={v} value={v}>{BUSINESS_TYPE_LABEL[v]}</option>)}
            </SelectField>
          </div>
        )}
        {entryBankOn && (
          <div>
            <Label>Bank</Label>
            <SelectField value={clientBank} onChange={(e) => setClientBank(e.target.value)} disabled={!clientBank && !clientBanks?.length} className="w-full">
              <option value="">
                {!investorId ? "Pick the client first" : !clientBanks ? "Loading…" : clientBanks.length ? "Not set" : "No bank on the client's profile"}
              </option>
              {[...(clientBanks ?? []), ...(clientBank && !clientBanks?.includes(clientBank) ? [clientBank] : [])].map((b) => <option key={b} value={b}>{b}</option>)}
            </SelectField>
          </div>
        )}
        {isPhysical && (
          <>
            <div>
              <Label>Cheque no.</Label>
              <input
                value={chequeNo}
                onChange={(e) => setChequeNo(e.target.value)}
                maxLength={40}
                placeholder="Cheque number"
                className="w-full rounded-md border border-border px-2 py-2 text-sm focus:outline-none focus:border-brand-cyan"
              />
            </div>
            <div>
              <Label>Cheque date</Label>
              <DateField value={chequeDate} onChange={(e) => setChequeDate(e.target.value)} className="w-full" />
            </div>
          </>
        )}
        <div>
          <Label>Business date</Label>
          <DateField value={businessDate} onChange={(e) => setBusinessDate(e.target.value)} className="w-full" />
        </div>
        <div>
          <Label>Relationship manager</Label>
          <SelectField value={rmId} onChange={(e) => setRmId(e.target.value)} className="w-full">
            {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </SelectField>
        </div>
        <div>
          <Label>Status</Label>
          <SelectField value={status} onChange={(e) => setStatus(e.target.value)} className="w-full">
            {/* A status the entry holds stays on offer, listed or not. */}
            {[...new Set([...(moreStatuses ? MORE_STATUS_OPTS : STATUS_OPTS), status])].map((v) => <option key={v} value={v}>{ENTRY_STATUS_LABEL[v] ?? v}</option>)}
          </SelectField>
        </div>
        <div className="sm:col-span-2 lg:col-span-3">
          <Label>Notes (optional)</Label>
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2}
            className="w-full rounded-lg border border-border bg-card px-3 py-2 text-sm focus:outline-none focus:border-brand-cyan/60 focus:ring-2 focus:ring-brand-cyan/15" />
        </div>
      </div>

      {/* One schemes sub-form per product */}
      {productTypes.map((pt) => (
        <ProductLines
          key={pt}
          productType={pt}
          title={multi ? productLabel(pt) : null}
          lines={linesOf(pt)}
          setLines={setLinesOf(pt)}
          zohoTypes={zohoTypes}
          startDateOn={startDateOn}
          reminderDateOn={reminderDateOn}
          banks={banks}
          noSipClass={noSipClass}
          shortForm={shortForm}
        />
      ))}

      <div className="flex justify-end gap-2">
        <button type="button" onClick={() => router.back()} className="btn-secondary text-sm">Cancel</button>
        <button type="button" onClick={save} disabled={busy} className="btn-primary text-sm inline-flex items-center gap-1.5 disabled:opacity-50">
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
          {isEdit ? "Save changes" : "Save entry"}
        </button>
      </div>
    </div>
  );
}

/** The schemes sub-form for ONE product: its lines, and totals by type. */
function ProductLines({
  productType,
  title,
  lines,
  setLines,
  zohoTypes,
  startDateOn,
  reminderDateOn,
  banks,
  noSipClass,
  shortForm,
}: {
  productType: string;
  /** The product's name, shown when the entry books several products. */
  title: string | null;
  lines: Line[];
  setLines: (fn: (ls: Line[]) => Line[]) => void;
  zohoTypes: boolean;
  startDateOn: boolean;
  reminderDateOn: boolean;
  /** The client's banks; empty when the firm does not choose one. */
  banks: string[];
  /** The firm does not ask a SIP line its asset class; it follows the scheme. */
  noSipClass: boolean;
  /** No Asset class box, no one-time SIP, a shorter Type list with SIF in it. */
  shortForm: boolean;
}) {
  const cfg = productCfg(productType);

  function patchLine(i: number, p: Partial<Line>) {
    setLines((ls) => ls.map((l, idx) => (idx === i ? { ...l, ...p } : l)));
  }
  const addBelow = useFirmFlag(ENTRY_ADD_BELOW_FLAG);
  function addLine() {
    setLines((ls) => [...ls, blankLineFor(productType)]);
  }

  // Totals are grouped BY TRANSACTION TYPE and never summed across types — a
  // monthly SIP installment, a one-time Lumpsum, and a Redemption (outflow) are
  // different units + directions, so a single combined figure is meaningless.
  const byType = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of lines) {
      const a = Number(l.amount) || 0;
      if (a <= 0) continue;
      m.set(l.txnType, (m.get(l.txnType) ?? 0) + a);
    }
    return TXN_OPTS.filter(([v]) => m.has(v)).map(([v, lab]) => ({ type: v, label: cfg.txnLabels?.[v] ?? lab, amount: m.get(v)! }));
  }, [lines, cfg]);
  const liquidNet = useMemo(() => {
    let inn = 0, out = 0;
    for (const l of lines) {
      const a = Number(l.amount) || 0;
      if (l.assetClass === "liquid" && ["lumpsum", "additional_purchase", "switch", "stp"].includes(l.txnType)) inn += a;
      if ((l.assetClass === "liquid" && ["swp", "redemption"].includes(l.txnType)) || (l.fromAssetClass === "liquid" && ["switch", "stp"].includes(l.txnType))) out += a;
    }
    return inn - out;
  }, [lines]);

  const addButton = (
    <button type="button" onClick={addLine} className="btn-secondary text-xs inline-flex items-center gap-1.5">
      <Plus className="size-3.5" /> Add {cfg.schemeLabel.toLowerCase()}
    </button>
  );

  return (
    <div className="card-surface p-5">
      <div className="flex items-center justify-between mb-3">
        <h3 className="font-semibold text-sm">{title ?? (productType === "mutual_fund" ? "Schemes" : cfg.schemeLabel + "s")}</h3>
        {addBelow ? null : addButton}
      </div>

      <div className="space-y-3">
        {lines.map((l, i) => {
          const hideClass = shortForm || (noSipClass && isSipLine(l.txnType, l.typeLabel));
          // A SIF strategy is not in the Scheme Master: its name is typed.
          const catalog = cfg.catalog && !isSifType(l.typeLabel);
          const offerSif = (shortForm && (productType === "mutual_fund" || productType === "sif")) || isSifType(l.typeLabel);
          const otherLabel = l.typeLabel && l.typeLabel !== COB_TYPE.label && !isSifType(l.typeLabel) && l.typeLabel !== WEEKLY_SIP_TYPE.label && !ZOHO_TYPES.some((t) => t.label === l.typeLabel) ? l.typeLabel : "";
          return (
          <div key={l.key} className="rounded-lg border border-border p-3 bg-secondary/20">
            <div className="grid lg:grid-cols-12 gap-2.5">
              <div className={hideClass ? "lg:col-span-7" : "lg:col-span-5"}>
                <Label sm>{isSifType(l.typeLabel) ? "Strategy" : cfg.schemeLabel}</Label>
                {catalog ? (
                  <SchemeAutocomplete
                    size="sm"
                    defaultValue={l.schemeName}
                    onClear={() => patchLine(i, { schemeName: "", schemeCode: "", amcName: "" })}
                    onSelect={(s) => patchLine(i, {
                      schemeName: s.schemeName, schemeCode: s.schemeCode, amcName: s.amc ?? "",
                      assetCategory: s.category ?? "", assetClass: classifyAssetClass(s.category, s.schemeName),
                    })}
                    placeholder={cfg.schemePlaceholder}
                  />
                ) : (
                  <input
                    value={l.schemeName}
                    onChange={(e) => patchLine(i, { schemeName: e.target.value, schemeCode: "" })}
                    placeholder={isSifType(l.typeLabel) ? "SIF strategy name…" : cfg.schemePlaceholder}
                    className="w-full h-8 rounded-lg border border-border bg-card px-2.5 text-xs focus:outline-none focus:border-brand-cyan/60 focus:ring-2 focus:ring-brand-cyan/15"
                  />
                )}
                {catalog && (l.amcName || l.assetCategory) && (
                  <div className="text-2xs text-muted-foreground mt-1 truncate">
                    {l.amcName ? <><span className="font-medium text-foreground/70">AMC:</span> {l.amcName}</> : null}
                    {l.amcName && l.assetCategory ? " · " : ""}
                    {l.assetCategory}
                  </div>
                )}
              </div>
              <div className="lg:col-span-2">
                <Label sm>Type</Label>
                <SelectField
                  size="sm"
                  value={l.typeLabel ? zohoValue(l.typeLabel) : l.txnType}
                  onChange={(e) => {
                    // A Zoho type sets the standard type it counts as, and keeps its own label.
                    const z = zohoTypeFromValue(e.target.value);
                    const frequency = frequencyOnTypeChange(shortForm, l.typeLabel, z?.txnType ?? e.target.value, z?.label ?? "");
                    patchLine(i, {
                      ...(z ? { txnType: z.txnType, typeLabel: z.label } : { txnType: e.target.value, typeLabel: "" }),
                      ...(frequency === undefined ? {} : { frequency }),
                      // A mutual fund scheme picked earlier is not a SIF strategy's code.
                      ...(z && isSifType(z.label) ? { schemeCode: "", amcName: "", assetCategory: "" } : {}),
                    });
                  }}
                  className="w-full"
                >
                  {TXN_OPTS.filter(([v]) => cfg.txnTypes.includes(v) && (offersTxnType(shortForm, v) || (v === l.txnType && !l.typeLabel))).flatMap(([v, lab]) => [
                    <option key={v} value={v}>{cfg.txnLabels?.[v] ?? lab}</option>,
                    // Weekly SIP sits under SIP (the short form).
                    ...(v === "sip" && productType === "mutual_fund" && (shortForm || l.typeLabel === WEEKLY_SIP_TYPE.label)
                      ? [<option key="weekly_sip" value={zohoValue(WEEKLY_SIP_TYPE.label)}>{WEEKLY_SIP_TYPE.label}</option>]
                      : []),
                  ])}
                  {productType === "mutual_fund" && (!shortForm || l.typeLabel === COB_TYPE.label) && <option value={zohoValue(COB_TYPE.label)}>{COB_TYPE.label}</option>}
                  {offerSif && SIF_TYPES.map((t) => <option key={t.label} value={zohoValue(t.label)}>{t.label}</option>)}
                  {(zohoTypes && productType === "mutual_fund") || otherLabel ? (
                    <optgroup label="Zoho">
                      {zohoTypes && productType === "mutual_fund" && ZOHO_TYPES.map((t) => <option key={t.label} value={zohoValue(t.label)}>{t.label}</option>)}
                      {otherLabel && <option value={zohoValue(otherLabel)}>{otherLabel}</option>}
                    </optgroup>
                  ) : null}
                </SelectField>
              </div>
              {!hideClass && <div className="lg:col-span-2">
                <Label sm>Asset class</Label>
                <SelectField
                  size="sm"
                  value={l.assetClass}
                  onChange={(e) => patchLine(i, { assetClass: e.target.value })}
                  disabled={cfg.lockAssetClass}
                  className={`w-full ${cfg.lockAssetClass ? "opacity-70 cursor-not-allowed" : ""}`}
                >
                  {CLASS_OPTS.map(([v, lab]) => <option key={v} value={v}>{lab}</option>)}
                </SelectField>
              </div>}
              <div className="lg:col-span-2">
                <Label sm>Amount (₹){takesUnits(l.txnType) ? <span className="text-muted-foreground"> · or units</span> : null}</Label>
                <input type="number" min={0} inputMode="numeric" value={l.amount} onChange={(e) => patchLine(i, { amount: e.target.value })}
                  className="w-full h-8 rounded-lg border border-border bg-card px-2.5 text-xs tabular-nums focus:outline-none focus:border-brand-cyan/60 focus:ring-2 focus:ring-brand-cyan/15" />
              </div>
              <div className="lg:col-span-1 flex items-end">
                <button type="button" onClick={() => setLines((ls) => ls.length > 1 ? ls.filter((_, idx) => idx !== i) : ls)}
                  className="size-8 grid place-items-center rounded-md text-muted-foreground hover:bg-rose-50 hover:text-rose-600 transition-colors" title="Remove">
                  <Trash2 className="size-4" />
                </button>
              </div>

              {/* Second row: the scheme's folio, units, frequency + from-scheme, then the row's remarks */}
              <div className="lg:col-span-12 grid lg:grid-cols-12 gap-2.5 pt-1">
                  <div className="lg:col-span-3">
                    <Label sm>Folio no. <span className="text-muted-foreground">(optional)</span></Label>
                    <input
                      value={l.folioNo}
                      onChange={(e) => patchLine(i, { folioNo: e.target.value })}
                      maxLength={60}
                      placeholder="Folio / account no."
                      className="w-full h-8 rounded-lg border border-border bg-card px-2.5 text-xs focus:outline-none focus:border-brand-cyan/60 focus:ring-2 focus:ring-brand-cyan/15"
                    />
                  </div>
                  {(takesUnits(l.txnType) || l.allUnits || l.units.trim() !== "") && (
                    <div className="lg:col-span-3">
                      <Label sm>Units <span className="text-muted-foreground">(optional)</span></Label>
                      <div className="flex items-center gap-2">
                        <input
                          value={l.units}
                          onChange={(e) => patchLine(i, { units: e.target.value })}
                          disabled={l.allUnits}
                          inputMode="decimal"
                          placeholder="Units"
                          aria-label={`Row ${i + 1} units`}
                          className="min-w-0 flex-1 h-8 rounded-lg border border-border bg-card px-2.5 text-xs tabular-nums text-right focus:outline-none focus:border-brand-cyan/60 focus:ring-2 focus:ring-brand-cyan/15 disabled:opacity-60"
                        />
                        <label className="flex shrink-0 cursor-pointer items-center gap-1 text-2xs" title={l.txnType === "switch" ? "Switch every unit held" : "Redeem every unit held"}>
                          <input type="checkbox" checked={l.allUnits} onChange={(e) => patchLine(i, { allUnits: e.target.checked, units: e.target.checked ? "" : l.units })} />
                          All units
                        </label>
                      </div>
                    </div>
                  )}
                  {NEEDS_FREQ.has(l.txnType) && asksFrequency(shortForm, l.txnType, l.typeLabel, l.frequency) && (
                    <div className="lg:col-span-3">
                      <Label sm>Frequency</Label>
                      <SelectField size="sm" value={l.frequency} onChange={(e) => patchLine(i, { frequency: e.target.value })} className="w-full">
                        <option value="">Select…</option>
                        {/* A recurring line is never "one-time", and Daily is a SIP's; a line already holding either keeps it. */}
                        {FREQ_OPTS.filter(([v]) => l.frequency === v || ((!shortForm || v !== "one_time") && (v !== "daily" || l.txnType === "sip" || l.txnType === "sip_stop"))).map(([v, lab]) => <option key={v} value={v}>{lab}</option>)}
                      </SelectField>
                    </div>
                  )}
                  {isSipPause(l.typeLabel) && (
                    <>
                      <div className="lg:col-span-3">
                        <Label sm>SIP Pause (Months)</Label>
                        <SelectField size="sm" value={l.sipPauseMonths} onChange={(e) => patchLine(i, { sipPauseMonths: e.target.value })} className="w-full">
                          <option value="">Select…</option>
                          {SIP_PAUSE_MONTHS.map((n) => <option key={n} value={String(n)}>{n}</option>)}
                        </SelectField>
                      </div>
                      <div className="lg:col-span-3">
                        <Label sm>Pause Date</Label>
                        <DateField value={l.sipPauseDate} onChange={(e) => patchLine(i, { sipPauseDate: e.target.value })} className="w-full" />
                      </div>
                      <div className="lg:col-span-3">
                        <Label sm>Start Date</Label>
                        <input
                          readOnly
                          tabIndex={-1}
                          aria-label={`Row ${i + 1} start date`}
                          value={sipResumeDate(l.sipPauseDate, l.sipPauseMonths) ? formatDate(sipResumeDate(l.sipPauseDate, l.sipPauseMonths)) : ""}
                          placeholder="Worked out"
                          className="w-full h-8 rounded-lg border border-border bg-secondary px-2.5 text-xs text-muted-foreground focus:outline-none"
                        />
                        <div className="text-2xs text-muted-foreground mt-0.5">Pause Date + months.</div>
                      </div>
                    </>
                  )}
                  {l.txnType === "sip" && (
                    <div className="lg:col-span-3">
                      <Label sm>SIP date (ECS day) <span className="text-muted-foreground">· 1–28</span></Label>
                      <input
                        inputMode="numeric"
                        value={l.sipDate}
                        onChange={(e) => patchLine(i, { sipDate: e.target.value })}
                        placeholder="e.g. 5"
                        className="w-full h-8 rounded-lg border border-border bg-card px-2.5 text-xs focus:outline-none focus:border-brand-cyan/60 focus:ring-2 focus:ring-brand-cyan/15"
                      />
                      <div className="text-2xs text-muted-foreground mt-0.5">Drives the SIP reminder workflow.</div>
                    </div>
                  )}
                  {l.txnType === "sip" && startDateOn && (
                    <div className="lg:col-span-3">
                      <Label sm>SIP Start Date</Label>
                      <DateField value={l.sipStartDate} onChange={(e) => patchLine(i, { sipStartDate: e.target.value })} className="w-full" />
                    </div>
                  )}
                  {l.txnType === "sip" && reminderDateOn && (
                    <div className="lg:col-span-3">
                      <Label sm>SIP Reminder Date</Label>
                      <DateField value={l.sipReminderDate} onChange={(e) => patchLine(i, { sipReminderDate: e.target.value })} className="w-full" />
                    </div>
                  )}
                  {txnAsksBank(l.txnType) && (banks.length > 1 || l.preferredBank) && (
                    <div className="lg:col-span-4">
                      <Label sm>Preferred bank <span className="text-muted-foreground">(optional)</span></Label>
                      <SelectField size="sm" value={l.preferredBank} onChange={(e) => patchLine(i, { preferredBank: e.target.value })} className="w-full">
                        <option value="">Choose bank…</option>
                        {/* A bank since changed on the profile stays on offer for the entry that holds it. */}
                        {[...new Set([...banks, ...(l.preferredBank ? [l.preferredBank] : [])])].map((b) => <option key={b} value={b}>{b}</option>)}
                      </SelectField>
                    </div>
                  )}
                  {NEEDS_FROM.has(l.txnType) && (
                    <>
                      <div className={shortForm ? "lg:col-span-12" : "lg:col-span-6"}>
                        <Label sm>From scheme (source)</Label>
                        <SchemeAutocomplete size="sm" defaultValue={l.fromSchemeName}
                          onClear={() => patchLine(i, { fromSchemeName: "", fromSchemeCode: "" })}
                          onSelect={(s) => patchLine(i, { fromSchemeName: s.schemeName, fromSchemeCode: s.schemeCode, fromAssetClass: classifyAssetClass(s.category, s.schemeName) })}
                          placeholder="Source scheme…" />
                      </div>
                      {!shortForm && <>
                      <div className="lg:col-span-3">
                        <Label sm>From class</Label>
                        <SelectField size="sm" value={l.fromAssetClass} onChange={(e) => patchLine(i, { fromAssetClass: e.target.value })} className="w-full">
                          <option value="">Select…</option>
                          {CLASS_OPTS.map(([v, lab]) => <option key={v} value={v}>{lab}</option>)}
                        </SelectField>
                      </div>
                      {/* Destination class for the switch / STP / SWP — the
                          money moves INTO this asset class (= the line's scheme
                          class above; kept in sync). */}
                      <div className="lg:col-span-3">
                        <Label sm>To class</Label>
                        <SelectField size="sm" value={l.assetClass} onChange={(e) => patchLine(i, { assetClass: e.target.value })} className="w-full">
                          <option value="">Select…</option>
                          {CLASS_OPTS.map(([v, lab]) => <option key={v} value={v}>{lab}</option>)}
                        </SelectField>
                      </div>
                      </>}
                    </>
                  )}
                  <div className="lg:col-span-12">
                    <Label sm>Remarks <span className="text-muted-foreground">(optional)</span></Label>
                    <textarea
                      value={l.notes}
                      onChange={(e) => patchLine(i, { notes: e.target.value })}
                      rows={1}
                      maxLength={LINE_REMARKS_MAX}
                      aria-label={`Row ${i + 1} remarks`}
                      className="block w-full min-h-8 rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs focus:outline-none focus:border-brand-cyan/60 focus:ring-2 focus:ring-brand-cyan/15"
                    />
                  </div>
              </div>
            </div>
          </div>
          );
        })}
      </div>
      {addBelow ? <div className="mt-3">{addButton}</div> : null}

      {/* Totals */}
      <div className="mt-4 pt-3 border-t space-y-2">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <span className="text-xs font-medium text-muted-foreground">Business by type</span>
          <div className="flex flex-wrap items-center justify-end gap-2">
            {byType.length === 0 ? (
              <span className="text-xs text-muted-foreground">Add schemes to see totals by type.</span>
            ) : (
              byType.map((t) => (
                <span
                  key={t.type}
                  className={`chip ${OUTFLOW_TXN.has(t.type) ? "bg-rose-50 text-rose-700" : RECURRING_TXN.has(t.type) ? "bg-amber-50 text-amber-700" : "bg-emerald-50 text-emerald-700"}`}
                  title={OUTFLOW_TXN.has(t.type) ? "Outflow — money leaving the book" : RECURRING_TXN.has(t.type) ? "Recurring — amount is per installment" : "One-time inflow"}
                >
                  {t.label}:{" "}
                  <span className="font-bold tabular-nums">
                    {OUTFLOW_TXN.has(t.type) ? "−" : ""}{inr(t.amount)}
                  </span>
                  {RECURRING_TXN.has(t.type) ? <span className="opacity-70"> /installment</span> : null}
                </span>
              ))
            )}
          </div>
        </div>
        {liquidNet !== 0 && (
          <div className="flex justify-end">
            <span className="chip bg-sky-50 text-sky-700">Liquid net {inr(liquidNet)}</span>
          </div>
        )}
      </div>
    </div>
  );
}

function Label({ children, sm }: { children: React.ReactNode; sm?: boolean }) {
  return <span className={`block font-medium text-muted-foreground ${sm ? "text-2xs mb-0.5" : "text-xs mb-1"}`}>{children}</span>;
}

/** The PAN box: the picked client's PAN from their profile, and open to typing. The profile is not changed. */
function ClientPanField({ investorId, typed, onType }: { investorId: string; typed: string | null; onType: (v: string) => void }) {
  const [loaded, setLoaded] = useState<{ id: string; pan: string | null; failed: boolean } | null>(null);
  useEffect(() => {
    if (!investorId) return;
    let live = true;
    fetch(`/api/business-entries/client-pan?investorId=${investorId}`)
      .then(async (r) => {
        if (!r.ok) throw new Error();
        const j = await r.json();
        if (live) setLoaded({ id: investorId, pan: j.pan ?? null, failed: false });
      })
      .catch(() => { if (live) setLoaded({ id: investorId, pan: null, failed: true }); });
    return () => { live = false; };
  }, [investorId]);
  // Another client's PAN is never shown while the picked one is loading.
  const now = investorId && loaded?.id === investorId ? loaded : null;
  const profile = now?.pan ?? "";
  const value = typed ?? profile;
  // Said once a whole PAN's worth is in the box, not at the first letter.
  const wrong = !!typed && typed.length === 10 && !!panProblem(typed);
  const note = wrong ? PAN_PROBLEM
    : typed === "" && profile ? "Left empty, the client's PAN is used."
    : typed && typed !== profile && investorId ? `Saved on this entry only. The client's profile ${profile ? `has ${profile}` : "is not changed"}.`
    : "";
  return (
    <div>
      <Label>PAN Card</Label>
      <input
        value={value}
        onChange={(e) => onType(e.target.value.replace(/\s+/g, "").toUpperCase().slice(0, 10))}
        aria-label="PAN Card"
        autoComplete="off"
        spellCheck={false}
        placeholder={!investorId ? "Type it, or pick a client" : !now ? "Loading…" : now.failed ? "Could not load it. Type it here" : "None on the profile. Type it here"}
        className="w-full h-9 rounded-lg border border-border bg-card px-3 text-sm tabular-nums focus:outline-none focus:border-brand-cyan/60 focus:ring-2 focus:ring-brand-cyan/15"
      />
      {note && <div className={`text-2xs mt-0.5 ${wrong ? "text-rose-600" : "text-muted-foreground"}`}>{note}</div>}
    </div>
  );
}

/** Inline client search over /api/investors (free-text allowed for prospects). */
function ClientField({ value, onPick, onText, ids }: { value: string; onPick: (c: { id: string; name: string }) => void; onText: (v: string) => void; ids: { on: boolean; pan: boolean } }) {
  const [q, setQ] = useState(value);
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState<Array<{ id: string; name: string; email?: string | null } & ClientPickerIds>>([]);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const reqId = useRef(0);

  function onChange(v: string) {
    setQ(v); onText(v); setOpen(true);
    const query = v.trim();
    if (query.length < 2) { setResults([]); return; }
    const id = ++reqId.current; setBusy(true);
    setTimeout(async () => {
      try {
        const j = await fetch(`/api/investors?q=${encodeURIComponent(query)}&limit=20`).then((r) => r.json()).catch(() => ({}));
        const list = (j.investors ?? j.rows ?? j.data ?? []) as any[];
        if (id === reqId.current) setResults(list.map((x) => ({ id: x.id, name: x.name, email: x.email, ...clientPickerIds(x, ids.pan) })));
      } finally {
        if (id === reqId.current) setBusy(false);
      }
    }, 200);
  }

  return (
    <div ref={ref} className="relative">
      <div className="relative">
        <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
        <input
          value={q}
          onChange={(e) => onChange(e.target.value)}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          placeholder={ids.on ? (ids.pan ? "Search by name, PAN, mobile or email…" : "Search by name, mobile or email…") : "Search clients or type a name…"}
          className="w-full h-9 rounded-lg border border-border bg-card pl-9 pr-3 text-sm focus:outline-none focus:border-brand-cyan/60 focus:ring-2 focus:ring-brand-cyan/15"
        />
        {busy && <Loader2 className="absolute right-2.5 top-1/2 -translate-y-1/2 size-3.5 animate-spin text-brand-cyan" />}
      </div>
      {open && results.length > 0 && (
        <ul className="absolute left-0 right-0 top-full mt-1 z-50 max-h-60 overflow-y-auto card-elevated bg-card p-1 animate-scale-in">
          {results.map((r) => (
            <li key={r.id}>
              <button type="button" onMouseDown={(e) => { e.preventDefault(); onPick({ id: r.id, name: r.name }); setQ(r.name); setOpen(false); }}
                className="w-full text-left rounded-md px-2.5 py-1.5 text-xs hover:bg-secondary transition">
                <span className="font-medium">{r.name}</span>
                {ids.on ? (
                  (r.pan || r.can || r.email) && (
                    <span className="block text-muted-foreground">
                      {[r.pan && `PAN ${r.pan}`, r.can && `CAN ${r.can}`, r.email].filter(Boolean).join(" · ")}
                    </span>
                  )
                ) : (
                  r.email && <span className="text-muted-foreground"> · {r.email}</span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
