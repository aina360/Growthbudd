/**
 * COPIED VERBATIM from the CRM's src/lib/tasks/request-types.ts (pure, no
 * imports) — keep the two identical: the dashboards classify tasks by these keys.
 */

/**
 * Task request types — ONE list of the financial and non-financial requests a
 * task can be, with the fields each one asks for and the checklist it starts
 * with. Safe for server and client.
 *
 * Why it exists: the New task form offered "Financial" as a type and saved the
 * word `financial`, which no dashboard recognised — the RM desk, the Branch
 * dashboard, the Operations queue and the Tasks list's financial filter all
 * classify by the specific request (FINANCIAL_TASK_TYPES, the Operations
 * Dashboard's KIND_SQL), so every "Financial" task counted as non-financial.
 * The form now asks for the category, then the request, and saves the
 * request's key; the dashboards read the keys from here.
 *
 * Keys are stored in `tasks.type`. Existing keys keep their spelling
 * (purchase, redemption, switch, sip_registration, sip_stop, stp, swp,
 * mandate_create, mandate_renewal, sip_rejection_followup, kyc_renewal,
 * nominee_update, collect_document) so old tasks and automations still match.
 *
 * A financial request carries one or more SCHEME ROWS (a client often invests
 * in several schemes at once). On the task: the rows → meta.request.rows, the
 * total amount → meta.boValue and the mode → meta.boChannel (what the
 * Operations Dashboard reads for value and online/offline). A request with a
 * `business` mapping also books a Business entry — one line per row — so
 * Operations never keys the same transaction twice (lib/business/create-entry).
 */

/** `insurance` is offered only to a firm with the `insuranceTasks` flag (Investment Options, 2026-11-20). */
export type TaskCategory = "general" | "financial" | "non_financial" | "insurance" | "equity";

/** The per-firm flag that adds the Insurance category to the New task form (config/feature-flags.ts). */
export const INSURANCE_TASKS_FLAG = "insuranceTasks";
/** Firm flag: adds Equity Team, with the firm's own request list (We Care Freedom Wealth, 2027-01-01). */
export const EQUITY_TASKS_FLAG = "equityTasks";
/** Firm flag: the longer list of service requests (mandate, SIP cancel, minor to major …). */
export const MORE_SERVICE_TYPES_FLAG = "moreServiceTypes";

/** Fields asked once for the whole request. */
export type RequestField = "amount" | "mode" | "folio";
/** Fields asked on each scheme row. */
export type RowField = "scheme" | "fromScheme" | "amount" | "units" | "folio" | "sipDay" | "frequency";

/** Business entry transaction types (business_entries.TXN_TYPES) a request books. */
export type BusinessTxn = "sip" | "sip_stop" | "lumpsum" | "additional_purchase" | "switch" | "stp" | "swp" | "redemption" | "other";

export type RequestType = {
  key: string;
  label: string;
  category: Exclude<TaskCategory, "general">;
  /** Asked once for the request. */
  fields: RequestField[];
  /** Asked per scheme row; empty = the request has no scheme rows. */
  rowFields: RowField[];
  /** Scheme rows search the MF scheme catalog (false = free text, e.g. PMS / AIF). */
  catalog?: boolean;
  /** Books a Business entry with this transaction type and product; `typeLabel`
   *  is the line's own name for it (lib/business/zoho-types). */
  business?: { txnType: BusinessTxn; productType: "mutual_fund" | "pms" | "aif" | "sif"; typeLabel?: string };
  /** The checklist a new task of this kind starts with. */
  checklist: string[];
  /** Offered only to a firm with the moreServiceTypes flag (stored tasks still read everywhere). */
  more?: boolean;
  /** One of a firm's own requests: offered only in its own list (ownServiceList). */
  own?: boolean;
  /** Field labels for this request, where the generic one would mislead (an insurance policy has no folio). */
  labels?: Partial<Record<RequestField, string>>;
};

/** Insurance requests ask for the policy number in the folio slot and the premium (or claim) in the amount slot. */
const POLICY = { folio: "Policy number" };

/** The Equity Team's requests (flag `equityTasks`), worded and ordered as the firm gave them. */
const EQUITY_REQUESTS: Array<[key: string, label: string]> = [
  ["eq_account_transfer_closure", "Account Transfer Cum Closure Request"],
  ["eq_address_change", "Address Change"],
  ["eq_api_authorisation", "Authorisation to Place Instructions (API)"],
  ["eq_bank_details", "Bank Details Change & Add"],
  ["eq_broker_code", "Broker Code Change"],
  ["eq_bsda", "BSDA"],
  ["eq_cdsl_login", "CDSL Login (Off market Stock Transfer)"],
  ["eq_cheque_revalidation", "Cheque Revalidation"],
  ["eq_cms_cheque", "CMS Cheque Deposit"],
  ["eq_courier", "Courier Details"],
  ["eq_daily_work", "Daily work"],
  ["eq_dividend_claim", "Dividend Claim"],
  ["eq_dormant_activation", "Dormant Account Activation"],
  ["eq_dp_holding", "DP Holding Statement"],
  ["eq_family_declaration", "Family Declaration (One Mo & Email id in all family member)"],
  ["eq_huf_demat", "HUF Demat A/c Open"],
  ["eq_ipo", "IPO"],
  ["eq_kyc_kra", "KYC & KRA"],
  ["eq_ledger_report", "Ledger Report"],
  ["eq_mobile_app", "Mobile Application"],
  ["eq_name_change", "Name Change"],
  ["eq_nomination", "Nomination"],
  ["eq_nre_nro", "NRE/NRO A/c Open"],
  ["eq_off_market_dis", "Off Market Stock Transfer DIS Slip"],
  ["eq_online_closure", "Online Account Closure"],
  ["eq_other", "Other"],
  ["eq_pl_report", "P & L Report"],
  ["eq_pan_aadhaar", "Pan & Adhar Linking"],
  ["eq_physical_demat_open", "Physical Demat A/c Open"],
  ["eq_dematerialisation", "Physical Share Dematerialization (DEMAT)"],
  ["eq_segment_activation", "Segment Activation"],
  ["eq_trading_demat_open", "Trading & Demat A/c Open"],
  ["eq_transaction_statement", "Transaction Statement"],
  ["eq_transmission_death", "Transmission Case (Death)"],
  ["eq_unlisted_share", "Unlisted Share Product"],
];

const REQUEST_TYPE_LIST: RequestType[] = [
  // ── Financial ──
  {
    key: "purchase", label: "Purchase (lumpsum)", category: "financial", fields: ["mode"],
    rowFields: ["scheme", "amount", "folio"], catalog: true,
    business: { txnType: "lumpsum", productType: "mutual_fund" },
    checklist: ["Transaction form / online link sent to client", "Payment received", "Submitted on the platform", "Allotment confirmed"],
  },
  {
    key: "additional_purchase", label: "Additional purchase", category: "financial", fields: ["mode"],
    rowFields: ["scheme", "amount", "folio"], catalog: true,
    business: { txnType: "additional_purchase", productType: "mutual_fund" },
    checklist: ["Online link / form sent to client", "Payment received", "Submitted on the platform", "Allotment confirmed"],
  },
  {
    key: "redemption", label: "Redemption", category: "financial", fields: ["mode"],
    rowFields: ["scheme", "amount", "units", "folio"], catalog: true,
    business: { txnType: "redemption", productType: "mutual_fund" },
    checklist: ["Redemption request signed / OTP approved", "Submitted on the platform", "Units processed by the RTA", "Proceeds credited to the client"],
  },
  {
    key: "switch", label: "Switch", category: "financial", fields: ["mode"],
    rowFields: ["fromScheme", "scheme", "amount", "units", "folio"], catalog: true,
    business: { txnType: "switch", productType: "mutual_fund" },
    checklist: ["Switch request signed / OTP approved", "Submitted on the platform", "Switch processed by the RTA"],
  },
  {
    key: "sip_registration", label: "SIP registration", category: "financial", fields: ["mode"],
    rowFields: ["scheme", "amount", "sipDay", "frequency", "folio"], catalog: true,
    business: { txnType: "sip", productType: "mutual_fund" },
    checklist: ["SIP form / online link sent to client", "Mandate in place for the amount", "SIP registered on the platform", "First instalment confirmed"],
  },
  {
    key: "sip_modification", label: "SIP modification", category: "financial", fields: ["mode"],
    rowFields: ["scheme", "amount", "sipDay", "frequency", "folio"], catalog: true,
    checklist: ["Change request signed", "Submitted on the platform", "Change confirmed by the RTA"],
  },
  {
    key: "sip_stop", label: "SIP stop", category: "financial", fields: ["mode"],
    rowFields: ["scheme", "amount", "folio"], catalog: true,
    business: { txnType: "sip_stop", productType: "mutual_fund" },
    checklist: ["Cancellation request signed", "Submitted on the platform", "Cancellation confirmed by the RTA"],
  },
  {
    key: "stp", label: "STP", category: "financial", fields: ["mode"],
    rowFields: ["fromScheme", "scheme", "amount", "sipDay", "frequency", "folio"], catalog: true,
    business: { txnType: "stp", productType: "mutual_fund" },
    checklist: ["STP form signed", "Submitted on the platform", "STP registered"],
  },
  {
    key: "swp", label: "SWP", category: "financial", fields: ["mode"],
    rowFields: ["scheme", "amount", "sipDay", "frequency", "folio"], catalog: true,
    business: { txnType: "swp", productType: "mutual_fund" },
    checklist: ["SWP form signed", "Submitted on the platform", "SWP registered"],
  },
  {
    key: "mandate_create", label: "New mandate", category: "financial", fields: ["amount", "mode"], rowFields: [],
    checklist: ["Mandate form signed / e-mandate sent", "Bank approval received", "Mandate active"],
  },
  {
    key: "mandate_renewal", label: "Mandate renewal", category: "financial", fields: ["amount", "mode"], rowFields: [],
    checklist: ["Renewal form signed / e-mandate sent", "Bank approval received", "Mandate active"],
  },
  {
    key: "sip_rejection_followup", label: "SIP rejection follow-up", category: "financial", fields: [],
    rowFields: ["scheme", "amount", "folio"], catalog: true,
    checklist: ["Rejection reason checked with the client", "Bank / mandate issue fixed", "Instalment retried or SIP re-registered"],
  },
  {
    key: "pms", label: "PMS", category: "financial", fields: ["mode"],
    rowFields: ["scheme", "amount"], catalog: false,
    business: { txnType: "lumpsum", productType: "pms" },
    checklist: ["Client documents collected", "Agreement signed", "Funds transferred", "Account activated"],
  },
  {
    key: "aif", label: "AIF", category: "financial", fields: ["mode"],
    rowFields: ["scheme", "amount"], catalog: false,
    business: { txnType: "lumpsum", productType: "aif" },
    checklist: ["Client documents collected", "Contribution agreement signed", "Funds transferred", "Units allotted"],
  },

  // A firm's own financial requests (flag extraFinancialRequests; We Care
  // Freedom Wealth, 2026-12-29 — in the words of their Zoho list), offered
  // after the list above.
  ...(([
    ["fn_equity_purchase", "Equity Purchase"],
    ["fn_liquid_purchase", "Liquid Purchase"],
    ["fn_liquid_to_equity", "Liquid to Equity Purchase"],
    ["fn_sip_rejection_purchase", "SIP Rejection Purchase"],
  ] as const).map(([key, label]): RequestType => ({
    key, label, category: "financial", fields: ["mode"], rowFields: ["scheme", "amount", "folio"], catalog: true, own: true,
    business: { txnType: "lumpsum", productType: "mutual_fund" },
    checklist: ["Online link / form sent to client", "Payment received", "Submitted on the platform", "Allotment confirmed"],
  }))),
  {
    key: "fn_daily_sip", label: "Daily SIP", category: "financial", fields: ["mode"],
    rowFields: ["scheme", "amount", "folio"], catalog: true, own: true,
    business: { txnType: "sip", productType: "mutual_fund", typeLabel: "Daily SIP" },
    checklist: ["SIP form / online link sent to client", "Mandate in place for the amount", "SIP registered on the platform", "First instalment confirmed"],
  },
  {
    key: "fn_sip_pause", label: "SIP Pause", category: "financial", fields: ["mode"],
    rowFields: ["scheme", "amount", "folio"], catalog: true, own: true,
    business: { txnType: "other", productType: "mutual_fund", typeLabel: "SIP Pause" },
    checklist: ["Pause request signed / confirmed", "Submitted on the platform", "Pause confirmed by the RTA"],
  },
  ...(([
    ["fn_equity_redemption", "Equity Redemption"],
    ["fn_liquid_redemption", "Liquid Redemption"],
  ] as const).map(([key, label]): RequestType => ({
    key, label, category: "financial", fields: ["mode"], rowFields: ["scheme", "amount", "units", "folio"], catalog: true, own: true,
    business: { txnType: "redemption", productType: "mutual_fund" },
    checklist: ["Redemption request signed / OTP approved", "Submitted on the platform", "Units processed by the RTA", "Proceeds credited to the client"],
  }))),
  {
    key: "fn_sif", label: "SIF", category: "financial", fields: ["mode"],
    rowFields: ["scheme", "amount", "folio"], catalog: false, own: true,
    business: { txnType: "lumpsum", productType: "sif" },
    checklist: ["Client documents collected", "Application signed", "Funds transferred", "Units allotted"],
  },
  {
    key: "fn_sif_redemption", label: "SIF Redemption", category: "financial", fields: ["mode"],
    rowFields: ["scheme", "amount", "units", "folio"], catalog: false, own: true,
    business: { txnType: "redemption", productType: "sif" },
    checklist: ["Redemption request signed", "Submitted on the platform", "Redemption processed", "Proceeds credited to the client"],
  },

  // ── Non-financial ──
  {
    key: "kyc_renewal", label: "KYC / KYC update", category: "non_financial", fields: [], rowFields: [],
    checklist: ["KYC form, PAN and address proof collected", "IPV / video KYC done", "Submitted to the KRA", "KRA status verified"],
  },
  {
    key: "nominee_update", label: "Nominee update", category: "non_financial", fields: ["folio"], rowFields: [],
    checklist: ["Nomination form signed", "ID proof of the nominee", "Submitted to the RTA", "Confirmation received"],
  },
  {
    key: "bank_change", label: "Bank change", category: "non_financial", fields: ["folio"], rowFields: [],
    checklist: ["Change of bank form signed", "Cancelled cheque / bank proof", "Submitted to the RTA", "Confirmation received"],
  },
  {
    key: "contact_change", label: "Address / contact change", category: "non_financial", fields: ["folio"], rowFields: [],
    checklist: ["Change request signed", "Proof collected", "Submitted to the RTA", "Confirmation received"],
  },
  {
    key: "folio_consolidation", label: "Folio consolidation", category: "non_financial", fields: ["folio"], rowFields: [],
    checklist: ["Consolidation request signed", "Submitted to the RTA", "Consolidated folio confirmed"],
  },
  {
    key: "account_statement", label: "Account statement", category: "non_financial", fields: ["folio"], rowFields: [],
    checklist: ["Statement requested", "Statement sent to the client"],
  },
  {
    key: "collect_document", label: "Collect document", category: "non_financial", fields: [], rowFields: [],
    checklist: ["Document list shared with the client", "Documents received", "Documents verified"],
  },
  {
    key: "onboarding", label: "Onboarding / UCC creation", category: "non_financial", fields: [], rowFields: [],
    checklist: ["KYC verified", "UCC created on the platform", "FATCA and nominee done", "Client activated"],
  },
  // The longer list (moreServiceTypes; Investment Options, 2026-12-07 — "some
  // non-financial transaction types are not shown").
  {
    key: "mandate", label: "Bank mandate (OTM) registration / cancellation", category: "non_financial", fields: [], rowFields: [], more: true,
    checklist: ["Mandate form signed", "Cancelled cheque / bank proof", "Submitted on the platform / bank", "Mandate approved"],
  },
  {
    key: "systematic_cancel", label: "SIP / STP / SWP pause or cancellation", category: "non_financial", fields: [], rowFields: ["scheme", "folio"], catalog: true, more: true,
    checklist: ["Request signed / confirmed by the client", "Submitted to the RTA / platform", "Cancellation confirmed"],
  },
  {
    key: "minor_to_major", label: "Minor to major", category: "non_financial", fields: ["folio"], rowFields: [], more: true,
    checklist: ["Minor attaining majority form signed", "KYC of the new major", "Bank proof and signature", "Submitted to the RTA", "Confirmation received"],
  },
  {
    key: "transmission", label: "Transmission (death of holder)", category: "non_financial", fields: ["folio"], rowFields: [], more: true,
    checklist: ["Death certificate collected", "Transmission form and claimant KYC", "Bank proof of the claimant", "Submitted to the RTA", "Units transmitted"],
  },
  {
    key: "fatca_pan_update", label: "FATCA / PAN / Aadhaar update", category: "non_financial", fields: ["folio"], rowFields: [], more: true,
    checklist: ["Form / declaration signed", "Proof collected", "Submitted to the RTA", "Confirmation received"],
  },
  {
    key: "signature_update", label: "Signature / name change", category: "non_financial", fields: ["folio"], rowFields: [], more: true,
    checklist: ["Request signed", "Proof collected", "Submitted to the RTA", "Confirmation received"],
  },
  {
    key: "arn_change", label: "Broker (ARN) change / transfer in", category: "non_financial", fields: ["folio"], rowFields: [], more: true,
    checklist: ["Change of broker form signed", "Submitted to the AMC / RTA", "Folio mapped to our ARN"],
  },
  {
    key: "pledge", label: "Pledge / lien marking or release", category: "non_financial", fields: ["folio"], rowFields: [], more: true,
    checklist: ["Request signed", "Submitted to the RTA", "Confirmation received"],
  },
  {
    key: "service_other", label: "Other service request", category: "non_financial", fields: ["folio"], rowFields: [],
    checklist: [],
  },

  // A firm's own non-financial requests (flag ownServiceList; We Care Freedom
  // Wealth, 2026-12-12 — their Zoho "Request For" list, in their words).
  { key: "nf_address_change", label: "Address Change", category: "non_financial", fields: ["folio"], rowFields: [], own: true, checklist: ["Change request signed", "Proof collected", "Submitted to the RTA", "Confirmation received"] },
  { key: "nf_bank_details", label: "Bank Details Change", category: "non_financial", fields: ["folio"], rowFields: [], own: true, checklist: ["Change of bank form signed", "Cancelled cheque / bank proof", "Submitted to the RTA", "Confirmation received"] },
  { key: "nf_broker_code", label: "Broker Code Change", category: "non_financial", fields: ["folio"], rowFields: [], own: true, checklist: ["Change of broker form signed", "Submitted to the AMC / RTA", "Folio mapped to our ARN"] },
  { key: "nf_can", label: "CAN", category: "non_financial", fields: [], rowFields: [], own: true, checklist: [] },
  { key: "nf_cheque_revalidation", label: "Cheque Revalidation", category: "non_financial", fields: ["folio"], rowFields: [], own: true, checklist: [] },
  { key: "nf_complaint", label: "Complaint", category: "non_financial", fields: ["folio"], rowFields: [], own: true, checklist: [] },
  { key: "nf_daily_work", label: "Daily work", category: "non_financial", fields: [], rowFields: [], own: true, checklist: [] },
  { key: "nf_emandate_mfu", label: "E-Mandate - MFU", category: "non_financial", fields: [], rowFields: [], own: true, checklist: [] },
  { key: "nf_emandate_nse", label: "E-Mandate - NSE", category: "non_financial", fields: [], rowFields: [], own: true, checklist: [] },
  { key: "nf_email_change", label: "Email Change", category: "non_financial", fields: ["folio"], rowFields: [], own: true, checklist: [] },
  { key: "nf_file", label: "File", category: "non_financial", fields: [], rowFields: [], own: true, checklist: [] },
  { key: "nf_fy_cg_report", label: "FY & CG Report", category: "non_financial", fields: ["folio"], rowFields: [], own: true, checklist: [] },
  { key: "nf_kyc_kra", label: "KYC & KRA", category: "non_financial", fields: [], rowFields: [], own: true, checklist: ["KYC form, PAN and address proof collected", "IPV / video KYC done", "Submitted to the KRA", "KRA status verified"] },
  { key: "nf_mf_entry_check", label: "MF Entry check (Website)", category: "non_financial", fields: [], rowFields: [], own: true, checklist: [] },
  { key: "nf_mobile_app", label: "Mobile Application", category: "non_financial", fields: [], rowFields: [], own: true, checklist: [] },
  { key: "nf_mobile_change", label: "Mobile Change", category: "non_financial", fields: ["folio"], rowFields: [], own: true, checklist: [] },
  { key: "nf_name_change", label: "Name Change", category: "non_financial", fields: ["folio"], rowFields: [], own: true, checklist: [] },
  { key: "nf_nominee_change", label: "Nominee Change", category: "non_financial", fields: ["folio"], rowFields: [], own: true, checklist: ["Nomination form signed", "ID proof of the nominee", "Submitted to the RTA", "Confirmation received"] },
  { key: "nf_outside_investment", label: "Outside Investment Details", category: "non_financial", fields: ["folio"], rowFields: [], own: true, checklist: [] },
  { key: "nf_outside_redemption", label: "Outside Redemption", category: "non_financial", fields: ["folio"], rowFields: [], own: true, checklist: [] },
  { key: "nf_outside_stp", label: "Outside STP", category: "non_financial", fields: ["folio"], rowFields: [], own: true, checklist: [] },
  { key: "nf_outside_switch", label: "Outside Switch", category: "non_financial", fields: ["folio"], rowFields: [], own: true, checklist: [] },
  { key: "nf_outside_swp", label: "Outside SWP", category: "non_financial", fields: ["folio"], rowFields: [], own: true, checklist: [] },
  { key: "nf_pan_aadhaar", label: "PAN & Aadhaar Linking", category: "non_financial", fields: [], rowFields: [], own: true, checklist: [] },
  { key: "nf_physical_kyc", label: "Physical KYC", category: "non_financial", fields: [], rowFields: [], own: true, checklist: [] },
  { key: "nf_physical_mandate", label: "Physical Mandate", category: "non_financial", fields: [], rowFields: [], own: true, checklist: [] },
  { key: "nf_stp", label: "STP", category: "non_financial", fields: ["folio"], rowFields: [], own: true, checklist: [] },
  { key: "nf_swapp_mandate", label: "Swapp Mandate", category: "non_financial", fields: [], rowFields: [], own: true, checklist: [] },
  { key: "nf_tax_status", label: "Tax Status Change", category: "non_financial", fields: ["folio"], rowFields: [], own: true, checklist: [] },
  { key: "nf_unit_transfer", label: "Transfer of Unit", category: "non_financial", fields: ["folio"], rowFields: [], own: true, checklist: [] },
  { key: "nf_ucc_iin", label: "UCC/IIN", category: "non_financial", fields: [], rowFields: [], own: true, checklist: [] },
  { key: "nf_valuation_report", label: "Valuation Report", category: "non_financial", fields: ["folio"], rowFields: [], own: true, checklist: [] },
  { key: "nf_video_kyc", label: "Video KYC", category: "non_financial", fields: [], rowFields: [], own: true, checklist: [] },
  { key: "nf_wealth_elite", label: "Wealth Elite/Redvision", category: "non_financial", fields: [], rowFields: [], own: true, checklist: [] },
  { key: "nf_website", label: "Website", category: "non_financial", fields: [], rowFields: [], own: true, checklist: [] },
  { key: "nf_zoho_crm", label: "Zoho CRM", category: "non_financial", fields: [], rowFields: [], own: true, checklist: [] },
  { key: "nf_zoho_entry", label: "Zoho Entry", category: "non_financial", fields: [], rowFields: [], own: true, checklist: [] },

  // ── Insurance (firms with the insuranceTasks flag) ──
  // The work Investment Options' team logged in Zoho's IO Task (Task Type: GI
  // Insurance – New Business / Renewal / Financial / Non-Financial, GI Claim,
  // Life Insurance; Type: Quote Preparation, New Policy Entry, Policy Renewal,
  // Premium Collection Follow-up, Claim Intimation, HPR Claim, Pre & Post Claim
  // Reminder …). General and life insurance share the list; the title says which.
  {
    key: "ins_quote", label: "Quote preparation", category: "insurance", fields: ["amount"], rowFields: [],
    labels: { amount: "Expected premium (₹)" },
    checklist: ["Client requirement and details collected", "Quotes taken from insurers", "Comparison shared with the client", "Client decision recorded"],
  },
  {
    key: "ins_new_policy", label: "New policy (proposal)", category: "insurance", fields: ["amount", "mode"], rowFields: [],
    labels: { amount: "Premium (₹)" },
    checklist: ["Proposal form and KYC documents collected", "Medical / inspection done (if required)", "Premium paid to the insurer", "Policy issued", "Policy copy sent to the client", "Policy entered in the CRM"],
  },
  {
    key: "ins_renewal", label: "Policy renewal", category: "insurance", fields: ["folio", "amount", "mode"], rowFields: [],
    labels: { ...POLICY, amount: "Renewal premium (₹)" },
    checklist: ["Renewal notice / quote received", "Shared with the client", "Changes confirmed (members, sum insured, IDV)", "Premium paid", "Renewed policy received", "Renewed policy sent to the client"],
  },
  {
    key: "ins_premium_collection", label: "Premium collection follow-up", category: "insurance", fields: ["folio", "amount", "mode"], rowFields: [],
    labels: { ...POLICY, amount: "Premium due (₹)" },
    checklist: ["Due-date reminder sent to the client", "Premium cheque / payment collected", "Paid / deposited with the insurer", "Receipt sent to the client"],
  },
  {
    key: "ins_payment", label: "Insurance policy payment", category: "insurance", fields: ["folio", "amount", "mode"], rowFields: [],
    labels: { ...POLICY, amount: "Amount (₹)" },
    checklist: ["Payment link / cheque details shared", "Payment received", "Payment confirmed by the insurer"],
  },
  {
    key: "ins_endorsement", label: "Endorsement / policy change", category: "insurance", fields: ["folio"], rowFields: [],
    labels: POLICY,
    checklist: ["Change request and documents from the client", "Submitted to the insurer", "Endorsement received", "Endorsement copy sent to the client"],
  },
  {
    key: "ins_policy_entry", label: "New policy entry", category: "insurance", fields: ["folio", "amount"], rowFields: [],
    labels: { ...POLICY, amount: "Premium (₹)" },
    checklist: ["Policy copy received", "Policy entered in the CRM", "Policy copy shared with the client"],
  },
  {
    key: "ins_claim_intimation", label: "Claim intimation", category: "insurance", fields: ["folio", "amount"], rowFields: [],
    labels: { ...POLICY, amount: "Claim amount (₹)" },
    checklist: ["Claim intimated to the insurer / TPA", "Claim number received", "Document list shared with the client"],
  },
  {
    key: "ins_claim_followup", label: "Claim documents & follow-up (HPR / reimbursement)", category: "insurance", fields: ["folio", "amount"], rowFields: [],
    labels: { ...POLICY, amount: "Claim amount (₹)" },
    checklist: ["Claim documents collected", "Claim file submitted", "Queries answered", "Settlement received", "Settlement shared with the client"],
  },
  {
    key: "ins_pre_post_claim", label: "Pre & post hospitalisation claim reminder", category: "insurance", fields: ["folio"], rowFields: [],
    labels: POLICY,
    checklist: ["Reminder sent to the client", "Bills and documents collected", "Claim submitted", "Settlement received"],
  },
  {
    key: "ins_life_service", label: "Life insurance service (maturity / loan / surrender / death claim)", category: "insurance", fields: ["folio", "amount"], rowFields: [],
    labels: { ...POLICY, amount: "Amount (₹)" },
    checklist: ["Request form and documents collected", "Submitted to the insurer", "Insurer acknowledgement received", "Payment / service completed"],
  },
  {
    key: "ins_other", label: "Other insurance request", category: "insurance", fields: ["folio"], rowFields: [],
    labels: POLICY,
    checklist: [],
  },

  // ── Equity Team (firms with the equityTasks flag) ──
  ...EQUITY_REQUESTS.map(([key, label]): RequestType => ({ key, label, category: "equity", fields: [], rowFields: [], own: true, checklist: [] })),
];

/**
 * The last sub-task of EVERY request, financial or not: once the work is done
 * the data the registrar (CAMS / KFintech) holds is checked against it —
 * the transaction, folio, nominee, bank or contact change really shows there.
 * Added here, not in each list above, so a new request type cannot forget it.
 */
export const RTA_DATA_CHECK = "RTA data check";

export const REQUEST_TYPES: RequestType[] = REQUEST_TYPE_LIST.map((r) => ({
  ...r,
  // An insurance or demat request has no mutual-fund registrar record to check.
  checklist: r.category === "insurance" || r.category === "equity" || r.checklist.includes(RTA_DATA_CHECK) ? r.checklist : [...r.checklist, RTA_DATA_CHECK],
}));

/**
 * Redemption sub-tasks by route, for a firm with the `redemptionOnlineOffline`
 * flag (config/feature-flags.ts). Replaces the default redemption checklist:
 * the New task form shows Online / Offline and fills the list from the choice.
 */
export const REDEMPTION_ROUTE_CHECKLISTS: Record<"online" | "offline", string[]> = {
  offline: [
    "Redemption slip to client",
    "Redemption received from client",
    "Sign redemption slip",
    "Send to AMC",
    "RTA data check",
    "Payment check with client",
  ],
  online: ["Entry on platform", "Make client confirm", "RTA data check", "Payment goes to client"],
};

export const REQUEST_TYPE_BY_KEY: Record<string, RequestType> = Object.fromEntries(REQUEST_TYPES.map((r) => [r.key, r]));

/** Flag `ownServiceList`: the firm's own non-financial list, in its own order. */
export const OWN_SERVICE_LIST_FLAG = "ownServiceList";

export const OWN_SERVICE_KEYS: string[] = [
  "account_statement", "nf_address_change", "nf_bank_details", "nf_broker_code",
  "nf_can", "nf_cheque_revalidation", "collect_document", "nf_complaint",
  "nf_daily_work", "nf_emandate_mfu", "nf_emandate_nse", "nf_email_change",
  "nf_file", "folio_consolidation", "nf_fy_cg_report", "nf_kyc_kra",
  "nf_mf_entry_check", "minor_to_major", "nf_mobile_app", "nf_mobile_change",
  "nf_name_change", "nf_nominee_change", "nominee_update", "service_other",
  "nf_outside_investment", "nf_outside_redemption", "nf_outside_stp", "nf_outside_switch",
  "nf_outside_swp", "nf_pan_aadhaar", "nf_physical_kyc", "nf_physical_mandate",
  "nf_stp", "nf_swapp_mandate", "nf_tax_status", "nf_unit_transfer",
  "transmission", "nf_ucc_iin", "nf_valuation_report", "nf_video_kyc",
  "nf_wealth_elite", "nf_website", "nf_zoho_crm", "nf_zoho_entry",
];

/** Flag `extraFinancialRequests`: the firm's own requests, after the financial list. */
export const EXTRA_FINANCIAL_FLAG = "extraFinancialRequests";

/**
 * Flag `trimmedFinancialList`: a firm with its own financial requests (Equity /
 * Liquid Purchase, Equity Redemption …) does not offer the standard ones they
 * stand in for. A saved task keeps the request it holds.
 */
export const TRIMMED_FINANCIAL_FLAG = "trimmedFinancialList";
export const TRIMMED_FINANCIAL_KEYS: readonly string[] = [
  "purchase", "additional_purchase", "redemption", "sip_modification",
  "mandate_create", "mandate_renewal", "sip_rejection_followup",
];

export const requestTypesFor = (c: Exclude<TaskCategory, "general">, more = false, ownList = false, extraFinancial = false, trimmed = false) => {
  if (c === "equity") return REQUEST_TYPES.filter((r) => r.category === c);
  if (ownList && c === "non_financial") return OWN_SERVICE_KEYS.map((k) => REQUEST_TYPE_BY_KEY[k]);
  const list = REQUEST_TYPES.filter((r) => r.category === c && !r.own && (more || !r.more) && !(trimmed && TRIMMED_FINANCIAL_KEYS.includes(r.key)));
  return extraFinancial && c === "financial" ? [...list, ...REQUEST_TYPES.filter((r) => r.own && r.category === c)] : list;
};

/** Flag `taskSifRequests`: SIF and SIF Redemption alone, for a firm without the
 *  rest of the extra list (which already holds them). */
export const SIF_REQUESTS_FLAG = "taskSifRequests";
export const withSifRequests = (list: RequestType[], c: Exclude<TaskCategory, "general">, sif: boolean): RequestType[] =>
  sif && c === "financial"
    ? [...list, ...["fn_sif", "fn_sif_redemption"].map((k) => REQUEST_TYPE_BY_KEY[k]).filter((r) => !list.includes(r))]
    : list;

/** A task whose request table (lib/tasks/request-lines) holds different
 *  requests: any row moves money → multi_financial; all Equity Team requests →
 *  multi_equity; else multi_service. */
export const MULTI_FINANCIAL = "multi_financial";
export const MULTI_SERVICE = "multi_service";
export const MULTI_EQUITY = "multi_equity";

/** Which category a stored task type belongs to. `financial` / `non_financial`
 *  are the old bare category values the form used to save. */
export function categoryOfType(type: string | null | undefined): TaskCategory {
  if (!type) return "general";
  if (type === "financial" || type === MULTI_FINANCIAL) return "financial";
  if (type === "non_financial" || type === MULTI_SERVICE) return "non_financial";
  if (type === MULTI_EQUITY) return "equity";
  return REQUEST_TYPE_BY_KEY[type]?.category ?? "general";
}

/** Every task type that is a FINANCIAL request — including the old bare
 *  `financial` value. */
export const FINANCIAL_REQUEST_KEYS: string[] = [
  ...REQUEST_TYPES.filter((r) => r.category === "financial").map((r) => r.key),
  "financial",
  MULTI_FINANCIAL,
];

export const FIELD_LABEL: Record<RequestField, string> = {
  amount: "Amount (₹)",
  mode: "Mode",
  folio: "Folio number",
};

/** A request field's label — the request's own where it has one (insurance: "Policy number", "Premium (₹)"). */
export const fieldLabel = (f: RequestField, req: RequestType | undefined) => req?.labels?.[f] ?? FIELD_LABEL[f];

/** "Financial request", "Non-financial request", "Insurance request". */
export const CATEGORY_LABEL: Record<Exclude<TaskCategory, "general">, string> = {
  financial: "Financial",
  non_financial: "Non-financial",
  insurance: "Insurance",
  equity: "Equity Team",
};

export function rowFieldLabel(f: RowField, req: RequestType): string {
  switch (f) {
    case "scheme":
      return req.rowFields.includes("fromScheme") ? "To scheme" : req.catalog === false ? "Product / scheme" : "Scheme";
    case "fromScheme":
      return "From scheme";
    case "amount":
      return "Amount (₹)";
    case "units":
      return "Units";
    case "folio":
      return "Folio";
    case "sipDay":
      return req.key === "swp" ? "SWP day" : req.key === "stp" ? "STP day" : "SIP day";
    case "frequency":
      return "Frequency";
  }
}

/** Business-entry frequencies (business_entries.TXN_FREQUENCIES, less one_time). */
export const FREQUENCIES: [string, string][] = [
  ["monthly", "Monthly"],
  ["quarterly", "Quarterly"],
  ["weekly", "Weekly"],
  ["half_yearly", "Half-yearly"],
  ["yearly", "Yearly"],
];

/** A SIP can also be daily; an STP or SWP row does not offer it. */
const DAILY_REQUESTS = new Set(["sip_registration", "sip_modification"]);
export const frequenciesFor = (requestKey: string | null | undefined): [string, string][] =>
  requestKey && DAILY_REQUESTS.has(requestKey) ? [...FREQUENCIES, ["daily", "Daily"]] : FREQUENCIES;
/** Every frequency a row may hold, by name. */
export const FREQUENCY_LABELS: Record<string, string> = Object.fromEntries(frequenciesFor("sip_registration"));

/** One scheme row as stored on the task (meta.request.rows). */
export type RequestRow = {
  schemeCode?: string;
  schemeName: string;
  amcName?: string;
  assetCategory?: string;
  fromSchemeCode?: string;
  fromSchemeName?: string;
  amount?: number;
  units?: number;
  allUnits?: boolean;
  folio?: string;
  /** Day of month, "1".."28". */
  sipDay?: string;
  frequency?: string;
};

/** meta.request. `rows` since 2026-10-02; the single-scheme fields are what
 *  tasks created on 2026-10-01 carry, still read by the summary. */
export type RequestDetails = {
  rows?: RequestRow[];
  folio?: string;
  scheme?: string;
  toScheme?: string;
  sipDate?: string;
  frequency?: string;
  units?: string;
  allUnits?: boolean;
};
