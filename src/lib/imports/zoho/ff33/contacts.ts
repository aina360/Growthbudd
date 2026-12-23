/**
 * FinFreedom33 LLP's Zoho "Contacts" ("Clients") → the CRM client (2026-12-23). Pure.
 *
 * Records arrive in Zoho API shape (the pull keeps them in zoho_records). `ff33ContactRow` turns one
 * into the export-shaped row the shared mapper reads (contacts.ts `mapZohoContact`) and
 * `mapFf33Contact` adds what this firm's Zoho holds beyond that.
 *
 * Decisions (the owner's, 2026-12-23):
 *  - Contact Owner is the client's RM; Sub_Owner has no Aina equivalent and is kept as a custom field.
 *  - Nothing is skipped: every Zoho field has a home — a client column, or a custom field named for
 *    its Zoho label. Zoho's MONEY figures (AUM, SIP, number of SIPs / STPs / SWPs, active folios,
 *    XIRR) are kept as custom fields labelled "(Zoho snapshot)" and are never read by Aina's AUM or
 *    SIP book, which come only from the registrars' feeds.
 *  - Password and Web_Login are copied as ordinary text custom fields — the owner's explicit choice.
 *    They are plain text readable by anyone who may open the client.
 *  - The bank account number is kept masked (last four digits), as everywhere in Aina; the full
 *    number stays only in the read-only copy of the Zoho record.
 *  - A client in Zoho's "Dead" Living_Status is recorded as such; Zoho holds no date of death, so the
 *    CRM's "date of demise" (which stops SIPs and marks the client inactive) is NOT set.
 *  - The Reviews and Folio_Details subforms stay on the Zoho copy; the Client_Reviews and RTA_Folios
 *    modules carry the same facts as records and are loaded from there.
 */

import { clientTypeFromTaxStatus } from "@/lib/investors/client-types";
import { LEAD_SOURCE_FIELD, SALUTATION_FIELD, ZOHO_ID_FIELD, mapZohoContact, type InvestorExtra, type MappedContact, type ZohoCustomField } from "../contacts";
import { cell, isoDate } from "../values";

type Rec = Record<string, unknown>;

/** Zoho's "NA", "-", "null" and blanks read as nothing. */
export function na(v: unknown): string {
  if (v === null || v === undefined || v === false) return "";
  if (Array.isArray(v)) return v.map(na).filter(Boolean).join(", ");
  if (typeof v === "object") return na((v as { name?: unknown }).name);
  const s = String(v).replace(/\s+/g, " ").trim();
  return /^(na|n\/a|-|null|-none-)$/i.test(s) ? "" : s;
}

const lookupName = (v: unknown): string => (v && typeof v === "object" && !Array.isArray(v) ? na((v as { name?: unknown }).name) : "");
const lookupId = (v: unknown): string => {
  if (!v || typeof v !== "object" || Array.isArray(v)) return "";
  const id = (v as { id?: unknown }).id;
  return typeof id === "string" || typeof id === "number" ? String(id) : "";
};

/** The custom client fields this firm's Zoho fills (created on the first load). Label is Zoho's, so the team finds it. */
export const FF33_CUSTOM_FIELDS: ZohoCustomField[] = [
  ZOHO_ID_FIELD,
  LEAD_SOURCE_FIELD,
  SALUTATION_FIELD,
  { key: "cf_zoho_unique_id", label: "Unique ID (Zoho)", type: "text", column: "Unique_ID" },
  { key: "cf_zoho_client_type", label: "Client Type (Zoho)", type: "text", column: "Client_Type" },
  { key: "cf_zoho_status", label: "Status (Zoho)", type: "text", column: "Status" },
  { key: "cf_zoho_living_status", label: "Living Status (Zoho)", type: "text", column: "Living_Status" },
  { key: "cf_zoho_kyc_status", label: "KYC Status (Zoho)", type: "text", column: "KYC_Status" },
  { key: "cf_zoho_sub_owner", label: "Sub Owner (Zoho)", type: "text", column: "Sub_Owner" },
  { key: "cf_zoho_family_owner", label: "Family Owner (Zoho)", type: "text", column: "Family_Owner" },
  { key: "cf_zoho_family_or_individual", label: "Family or Individual (Zoho)", type: "text", column: "Family_or_Individual" },
  { key: "cf_zoho_review_type", label: "Review Frequency (Zoho)", type: "text", column: "Review_Frequency" },
  { key: "cf_zoho_risk_required", label: "Is Risk Profile Required (Zoho)", type: "text", column: "Is_Risk_Profile_Required" },
  { key: "cf_zoho_fatca_status", label: "FATCA Status (Zoho)", type: "text", column: "FATCA_Status" },
  { key: "cf_zoho_dp_name", label: "DP Name", type: "text", column: "DP_NAME" },
  { key: "cf_zoho_dp_id", label: "DP ID", type: "text", column: "DP_ID" },
  { key: "cf_zoho_nach_limit", label: "NACH Limit (Zoho)", type: "text", column: "NACH_Limit" },
  { key: "cf_zoho_country_code", label: "Country Code (Zoho)", type: "text", column: "Country_Code" },
  { key: "cf_zoho_net_worth", label: "Net Worth (Zoho)", type: "text", column: "NET_WORTH" },
  { key: "cf_zoho_jt_name_1", label: "Joint holder 1 name (Zoho)", type: "text", column: "Jt_Name_for_ID_1" },
  { key: "cf_zoho_jt_name_2", label: "Joint holder 2 name (Zoho)", type: "text", column: "Jt_Name_for_ID_2" },
  { key: "cf_zoho_platform_id_2_jt", label: "Platform ID 2 – Joint (Zoho)", type: "text", column: "Platform_ID_2_Jt" },
  { key: "cf_zoho_platform_id_3_jt", label: "Platform ID 3 – Joint (Zoho)", type: "text", column: "Platform_ID_3_Jt" },
  { key: "cf_zoho_tag", label: "Tag (Zoho)", type: "text", column: "Tag" },
  { key: "cf_zoho_created_at", label: "Created At (Zoho)", type: "text", column: "CREATED_AT" },
  { key: "cf_zoho_last_login", label: "Last Login Date (Zoho)", type: "text", column: "Last_Login_Date" },
  { key: "cf_zoho_last_updated_on", label: "Last Updated On (Zoho)", type: "text", column: "Last_Updated_On" },
  // The owner's explicit choice: copied as ordinary text. Plain text, visible to anyone who may open the client.
  { key: "cf_zoho_password", label: "Password (Zoho)", type: "text", column: "Password" },
  { key: "cf_zoho_web_login", label: "Web Login (Zoho)", type: "text", column: "Web_Login" },
  // Zoho's money snapshot — labelled, and never read by AUM / SIP book.
  { key: "cf_zoho_snap_aum", label: "Individual AUM (Zoho snapshot)", type: "text", column: "Individual_AUM_Rs" },
  { key: "cf_zoho_snap_sip", label: "SIP Monthly (Zoho snapshot)", type: "text", column: "SIP_Monthly" },
  { key: "cf_zoho_snap_sip_count", label: "Number of SIP (Zoho snapshot)", type: "text", column: "Number_of_SIP" },
  { key: "cf_zoho_snap_stp_count", label: "No of STP (Zoho snapshot)", type: "text", column: "No_of_STP" },
  { key: "cf_zoho_snap_swp_count", label: "No of SWP (Zoho snapshot)", type: "text", column: "No_of_SWP" },
  { key: "cf_zoho_snap_folios", label: "Total Active Folios (Zoho snapshot)", type: "text", column: "Total_Active_Folios" },
  { key: "cf_zoho_snap_xirr", label: "Total Portfolio XIRR (Zoho snapshot)", type: "text", column: "Total_Portfolio_XIRR" },
];

/** Zoho field → custom field key, for the plain text ones. */
const DIRECT: Array<[api: string, key: string]> = FF33_CUSTOM_FIELDS.filter((f) => !["Record Id", "Lead Source", "Salutation", "Family_Owner", "Sub_Owner"].includes(f.column)).map((f) => [f.column, f.key]);

const MONEY_KEYS = new Set(["Individual_AUM_Rs", "SIP_Monthly", "Number_of_SIP", "No_of_STP", "No_of_SWP", "Total_Active_Folios", "Total_Portfolio_XIRR"]);

/** Zoho columns the contact load reads, for the preview's "what was read" line. */
export const FF33_HANDLED_FIELDS = new Set<string>([
  "id", "Owner", "Full_Name", "First_Name", "Last_Name", "Email", "Mobile", "Date_of_Birth", "Description", "Lead_Source", "Salutation",
  "Mailing_Street", "Mailing_City", "Mailing_State", "Mailing_Zip", "Mailing_Country", "Other_City", "PAN", "PROFESSION", "GENDER", "Date",
  "Category", "Review_Frequency", "Last_Meeting_Date", "Next_Meeting_Date", "IIN_Number", "Family_Owner", "Reffered_Client_Name", "Sub_Owner",
  "Bank_Acc_Number", "IFSC_Code", "TAX_STATUS", "KYC_Status", "Family_or_Individual", "Created_Time", "Modified_Time", "Created_By", "Modified_By",
  "Reviews", "Folio_Details", "Bank_Details", "Aadhar_Card", "Tag", "Record_Status__s", "Last_Activity_Time",
  ...DIRECT.map(([api]) => api),
]);

/** Zoho's review frequency words → the words the shared mapper reads (what is left stays as text). */
function reviewWord(v: string): string {
  return /^(quarterly|half yearly|yearly|monthly)$/i.test(v) ? v : "";
}

/** One API record → the export-shaped row mapZohoContact reads, plus the raw record under "__ff". */
export function ff33ContactRow(r: Rec): Rec {
  const freq = na(r.Review_Frequency);
  return {
    "Record Id": na(r.id),
    "Contact Owner": lookupName(r.Owner),
    "Contact Name": na(r.Full_Name) || [na(r.First_Name), na(r.Last_Name)].filter(Boolean).join(" "),
    Email: na(r.Email),
    Mobile: na(r.Mobile),
    "Date of Birth": na(r.Date_of_Birth),
    "Pan Card No": na(r.PAN),
    Salutation: na(r.Salutation),
    "Mailing Street": na(r.Mailing_Street),
    "Mailing City": na(r.Mailing_City) || na(r.Other_City),
    "Mailing State": na(r.Mailing_State),
    "Mailing Zip": na(r.Mailing_Zip).replace(/\D/g, ""),
    "Mailing Country": na(r.Mailing_Country),
    Description: na(r.Description),
    Profession: na(r.PROFESSION),
    "Date of Onboarding": na(r.Date) || na(r.CREATED_AT),
    "Family Owner.id": lookupId(r.Family_Owner),
    "Family Owner": lookupName(r.Family_Owner),
    "Referal Client Name.id": lookupId(r.Reffered_Client_Name),
    "Referal Client Name": lookupName(r.Reffered_Client_Name),
    "Client Category": na(r.Category),
    "Review Type": reviewWord(freq),
    "Last Meeting Date": na(r.Last_Meeting_Date),
    "Next Meeting Date": na(r.Next_Meeting_Date),
    "Lead Source": na(r.Lead_Source),
    "Family or Individual": na(r.Family_or_Individual),
    "CAN/IIN No": na(r.IIN_Number),
    __ff: r,
  };
}

/** A bank account number → "XXXX1234" (Aina never keeps the full number). */
export function maskAccount(v: string): string {
  const digits = v.replace(/\s+/g, "");
  return digits.length >= 4 ? `XXXX${digits.slice(-4)}` : "";
}

const MARITAL = { married: "Married", unmarried: "Single", single: "Single", widow: "Widowed", divorced: "Divorced" } as const;

/** Map one row made by ff33ContactRow. */
export function mapFf33Contact(row: Rec, now: Date = new Date()): MappedContact {
  const m = mapZohoContact(row, now);
  const r = (row.__ff ?? {}) as Rec;
  const g = (k: string) => na(r[k]);

  const gender = g("GENDER").toLowerCase();
  if (gender === "male") m.gender = "M";
  else if (gender === "female") m.gender = "F";

  const extra: InvestorExtra = {};
  const tax = g("TAX_STATUS");
  if (tax) {
    extra.taxStatus = tax;
    const type = clientTypeFromTaxStatus(tax);
    if (type && type !== "individual" && !m.isMinor) m.investorCategory = type;
  }
  const ifsc = g("IFSC_Code").toUpperCase();
  const masked = maskAccount(g("Bank_Acc_Number"));
  if (masked || ifsc) {
    if (ifsc) extra.bankIfsc = ifsc;
    if (masked) extra.bankAccountNumberMasked = masked;
    // The bank's NAME is in the uploaded Bank_Details file, not a field; the IFSC says which bank.
    extra.bankAccounts = [{ bankName: ifsc ? `Bank ${ifsc.slice(0, 4)}` : "Bank (from Zoho)", ...(masked ? { accountMasked: masked } : {}), ...(ifsc ? { ifsc } : {}) }];
  }
  if (g("KYC_Status").toUpperCase() === "OK") extra.kycStatus = "verified";
  m.extra = extra;
  void MARITAL;

  // Plain custom fields, each named for its Zoho label.
  for (const [api, key] of DIRECT) {
    if (api === "Review_Frequency") continue; // handled below: only the words the CRM cannot read
    const v = MONEY_KEYS.has(api) ? cell(r[api]) : g(api);
    if (v) m.custom[key] = v.slice(0, 2000);
  }
  const freq = g("Review_Frequency");
  if (freq) m.custom.cf_zoho_review_type = freq;
  const sub = lookupName(r.Sub_Owner);
  if (sub) m.custom.cf_zoho_sub_owner = sub;
  const fam = lookupName(r.Family_Owner);
  if (fam) m.custom.cf_zoho_family_owner = fam;
  // "Date" with no readable value: the shared mapper leaves onboarding blank — say so.
  if ((g("Date") || g("CREATED_AT")) && !m.onboardedAt) m.warnings.push(`Onboarding date "${g("Date") || g("CREATED_AT")}" could not be read`);
  if (g("Living_Status").toLowerCase() === "dead") m.warnings.push("Zoho says this client is deceased — recorded in Living Status (Zoho); no date of death is known, so SIPs are not stopped");
  if (isoDate(r.Next_Meeting_Date) === null && g("Next_Meeting_Date")) m.warnings.push(`Next meeting date "${g("Next_Meeting_Date")}" could not be read`);
  return m;
}
