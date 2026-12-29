/**
 * Fields a person can ADD as a column on the Clients list, beyond the ones the
 * table draws by default. The list is code (one place), each field an
 * expression over `i` (investors), `u` (the RM), `b` (the branch), `f` (the
 * family) — static text, never user input. A key a cookie names that is not
 * here is dropped, so nothing outside this list can be asked for.
 *
 * Values come back as display text (dates in India time), so the table needs no
 * per-field formatting. A client's own custom fields are offered too, as
 * `cf:<key>`.
 */
import { sql } from "drizzle-orm";
import { formatINR } from "@/lib/utils";
import {
  CLIENT_TYPE_KEYS,
  FATCA_ENTITY_CLASSES,
  GUARDIAN_RELATIONS,
  NRI_ACCOUNT_TYPES,
  clientTypeLabel,
  singleHoldingOnly,
} from "@/lib/investors/client-types";
import type { ExtraFieldDef } from "./types";

type Def = ExtraFieldDef & {
  expr: string;
  /** Licence field keys: offered when ANY of them is allowed, as the client page reads it. */
  gate?: string | string[];
  /** raw number text, shown as rupees */
  inr?: boolean;
  /** raw YYYY-MM-DD text out of jsonb, shown as a date */
  day?: boolean;
};

const D = (e: string) => `to_char(${e}, 'DD Mon YYYY')`;
const TS = (e: string) => `to_char(${e} AT TIME ZONE 'Asia/Kolkata', 'DD Mon YYYY')`;
const YN = (e: string) => `CASE WHEN ${e} THEN 'Yes' ELSE 'No' END`;
/** "half_yearly" → "Half Yearly". */
const WORDS = (e: string) => `initcap(replace(${e}, '_', ' '))`;
const quote = (s: string) => `'${s.replace(/'/g, "''")}'`;
const PICK = (e: string, pairs: ReadonlyArray<readonly [string, string]>) =>
  `CASE ${e} ${pairs.map(([k, v]) => `WHEN ${quote(k)} THEN ${quote(v)}`).join(" ")} END`;
/** Someone else's PAN (a guardian, a Karta) masked; anything that is not a PAN shows nothing. */
const MASKED_PAN = (e: string) =>
  `CASE WHEN upper(${e}) ~ '^[A-Z]{5}[0-9]{4}[A-Z]$' THEN substr(upper(${e}), 1, 3) || '••••' || right(upper(${e}), 2) END`;
/** A jsonb list as one line of text, in the order it was entered. */
const LIST = (col: string, item: string) =>
  `NULLIF((SELECT string_agg(${item}, ', ') FROM jsonb_array_elements(CASE WHEN jsonb_typeof(${col}) = 'array' THEN ${col} ELSE '[]'::jsonb END) x), '')`;
const TD = (a: string, b: string) => `i.type_details->'${a}'->>'${b}'`;
const TYPE_LABELS = CLIENT_TYPE_KEYS.map((k) => [k, clientTypeLabel(k)] as const);
const SINGLE_HOLDING = CLIENT_TYPE_KEYS.filter((k) => singleHoldingOnly(k)).map(quote).join(", ");

const PAN = "pan";
const PHONE = "phone";
const EMAIL = "email";
const DOB = "dob";
const RM = ["rm_id", "rm"];
const KYC = ["kyc_status", "kyc"];
const RISK = ["risk_profile", "risk"];
const NOMINEE = ["nominee_name", "nominee"];
const BANK = ["bank_account_number_masked", "bank"];
const ADDRESS = ["address", "city", "state", "pincode"];

export const INVESTOR_EXTRA_FIELDS: Def[] = [
  // Contact
  { key: "email", label: "Email", group: "Contact", expr: "i.email", gate: "email" },
  { key: "phone", label: "Mobile", group: "Contact", expr: "i.phone", gate: "phone" },
  { key: "alt_phone", label: "Alternate mobile", group: "Contact", expr: "i.alternate_phone", gate: "phone" },
  { key: "whatsapp", label: "WhatsApp number", group: "Contact", expr: "i.whatsapp_phone", gate: "phone" },
  { key: "city", label: "City", group: "Contact", expr: "i.address->>'city'", gate: "city" },
  { key: "state", label: "State", group: "Contact", expr: "i.address->>'state'", gate: "state" },
  { key: "pincode", label: "Pincode", group: "Contact", expr: "i.address->>'pincode'", gate: "pincode" },
  { key: "address", label: "Address", group: "Contact", expr: "NULLIF(concat_ws(', ', i.address->>'line1', i.address->>'city', i.address->>'state', i.address->>'pincode'), '')", gate: ADDRESS },
  // People & relationship
  { key: "rm", label: "Relationship manager", group: "Relationship", expr: "u.name", gate: RM },
  { key: "branch", label: "Branch", group: "Relationship", expr: "b.name" },
  { key: "family", label: "Family", group: "Relationship", expr: "f.family_name" },
  { key: "family_role", label: "Family role", group: "Relationship", expr: "i.family_role" },
  { key: "onboarded", label: "Onboarded on", group: "Relationship", expr: TS("i.onboarded_at") },
  { key: "last_contact", label: "Last contacted", group: "Relationship", expr: TS("i.last_contact_at") },
  { key: "last_txn", label: "Last transaction", group: "Relationship", expr: TS("i.last_transaction_at") },
  { key: "last_review", label: "Last review", group: "Relationship", expr: TS("i.last_review_at") },
  { key: "next_review", label: "Next review", group: "Relationship", expr: TS("i.next_review_at") },
  { key: "review_freq", label: "Review frequency", group: "Relationship", expr: "i.review_frequency" },
  { key: "tags", label: "Tags", group: "Relationship", expr: "NULLIF(array_to_string(ARRAY(SELECT jsonb_array_elements_text(COALESCE(i.tags, '[]'::jsonb))), ', '), '')" },
  // Personal
  { key: "dob", label: "Date of birth", group: "Personal", expr: D("i.dob"), gate: DOB },
  { key: "gender", label: "Gender", group: "Personal", expr: "CASE i.gender WHEN 'M' THEN 'Male' WHEN 'F' THEN 'Female' WHEN 'O' THEN 'Other' END" },
  { key: "occupation", label: "Occupation", group: "Personal", expr: "i.occupation" },
  { key: "income", label: "Income range", group: "Personal", expr: "i.income_range" },
  { key: "employer", label: "Employer", group: "Personal", expr: "i.employer_name" },
  { key: "residency", label: "Residency", group: "Personal", expr: "i.residency_status" },
  { key: "language", label: "Language", group: "Personal", expr: "i.language_pref" },
  // Compliance
  { key: "kyc_validated", label: "KYC validated on", group: "Compliance", expr: D("i.kyc_validated_at") },
  { key: "kyc_remark", label: "KRA remark", group: "Compliance", expr: "i.kyc_status_remark" },
  { key: "ckyc", label: "CKYC number", group: "Compliance", expr: "i.ckyc_number" },
  { key: "fatca", label: "FATCA", group: "Compliance", expr: "i.fatca_status" },
  { key: "pan_aadhaar", label: "PAN–Aadhaar link", group: "Compliance", expr: "i.pan_aadhaar_link_status" },
  { key: "nominee", label: "Nominee", group: "Compliance", expr: "i.nominee_name", gate: NOMINEE },
  { key: "mandate", label: "Mandate status", group: "Compliance", expr: "i.mandate_status" },
  { key: "ucc", label: "BSE UCC", group: "Compliance", expr: "i.bse_ucc_code" },
  { key: "risk", label: "Risk profile", group: "Compliance", expr: "i.risk_profile", gate: RISK },
  { key: "risk_score", label: "Risk score", group: "Compliance", expr: "i.risk_profile_score::text", gate: RISK },
  { key: "risk_signed", label: "Risk profile signed", group: "Compliance", expr: TS("i.risk_profile_signed_at"), gate: RISK },
  // Money
  { key: "inflow", label: "Lifetime inflow", group: "Money", expr: "i.lifetime_inflow::text", inr: true, gate: "lifetime_inflow" },
  { key: "outflow", label: "Lifetime outflow", group: "Money", expr: "i.lifetime_outflow::text", inr: true, gate: "lifetime_inflow" },
  { key: "bank", label: "Bank", group: "Money", expr: "i.bank_name", gate: BANK },
  { key: "ifsc", label: "IFSC", group: "Money", expr: "i.bank_ifsc", gate: BANK },
  { key: "minor", label: "Minor", group: "Money", expr: YN("COALESCE(i.is_minor, false)") },
  { key: "dormant_since", label: "Dormant since", group: "Money", expr: TS("i.dormant_since") },

  // ── The rest of the client's profile ──
  // Identity
  { key: "client_type", label: "Client type", group: "Identity", expr: PICK("i.investor_category", TYPE_LABELS) },
  { key: "name_as_per_pan", label: "Name as per PAN", group: "Identity", expr: "i.name_as_per_pan", gate: PAN },
  { key: "aadhaar", label: "Aadhaar (last 4)", group: "Identity", expr: "'••••' || NULLIF(i.aadhaar_last4, '')" },
  { key: "marital", label: "Marital status", group: "Identity", expr: "i.marital_status" },
  { key: "mother_name", label: "Mother's name", group: "Identity", expr: "i.mother_name" },
  { key: "birth_place", label: "Place of birth", group: "Identity", expr: "i.birth_place" },
  { key: "anniversary", label: "Anniversary", group: "Identity", expr: D("i.anniversary_date") },
  { key: "demise", label: "Date of death (demise)", group: "Identity", expr: D("i.date_of_demise") },
  // Contact
  { key: "country", label: "Country", group: "Contact", expr: "i.address->>'country'", gate: ADDRESS },
  { key: "mobile_relation", label: "Mobile belongs to", group: "Contact", expr: "i.mobile_relation", gate: PHONE },
  { key: "email_relation", label: "Email belongs to", group: "Contact", expr: "i.email_relation", gate: EMAIL },
  { key: "on_whatsapp", label: "On WhatsApp", group: "Contact", expr: "CASE i.whatsapp_status WHEN 'on' THEN 'Yes' WHEN 'not_on' THEN 'No' END", gate: PHONE },
  { key: "email_verified", label: "Email verified on", group: "Contact", expr: TS("i.email_verified_at"), gate: EMAIL },
  { key: "phone_verified", label: "Mobile verified on", group: "Contact", expr: TS("i.phone_verified_at"), gate: PHONE },
  // Relationship
  { key: "rm_email", label: "RM email", group: "Relationship", expr: "u.email", gate: RM },
  { key: "rm_phone", label: "RM mobile", group: "Relationship", expr: "u.phone", gate: RM },
  { key: "family_code", label: "Family code", group: "Relationship", expr: "f.family_code" },
  { key: "family_head", label: "Family head", group: "Relationship", expr: "fh.name" },
  { key: "family_owner", label: "Family owner", group: "Relationship", expr: "i.family_owner_name" },
  { key: "household_type", label: "Household type", group: "Relationship", expr: "i.household_type" },
  { key: "referred_by", label: "Referred by", group: "Relationship", expr: "i.referral_client_name" },
  { key: "referred_by_relation", label: "Referrer's relationship", group: "Relationship", expr: "i.referred_by_relation" },
  { key: "holding", label: "Mode of holding", group: "Relationship", expr: `CASE WHEN i.investor_category IN (${SINGLE_HOLDING}) THEN 'Single' ELSE ${WORDS("i.mode_of_holding")} END` },
  { key: "service_tier", label: "Service tier", group: "Relationship", expr: "i.service_tier", gate: ["service_tier", "tier"] },
  { key: "relationship_category", label: "Relationship type", group: "Relationship", expr: WORDS("i.relationship_category") },
  { key: "redemption_reason", label: "Redemption-risk reason", group: "Relationship", expr: "i.redemption_risk_reason" },
  { key: "statement_cadence", label: "Statement by email", group: "Relationship", expr: WORDS("i.statement_cadence") },
  // Compliance
  { key: "tax_status", label: "Tax status", group: "Compliance", expr: "i.tax_status" },
  { key: "kra", label: "KRA", group: "Compliance", expr: "i.kra_name", gate: KYC },
  { key: "kyc_checked", label: "KRA checked on", group: "Compliance", expr: TS("i.kyc_checked_at"), gate: KYC },
  { key: "ipv", label: "In-person verification", group: "Compliance", expr: WORDS("i.ipv_status") },
  { key: "ipv_date", label: "In-person verification date", group: "Compliance", expr: D("i.ipv_date") },
  { key: "ubo", label: "Beneficial owner details", group: "Compliance", expr: WORDS("i.ubo_status") },
  { key: "risk_provisional", label: "Risk profile provisional", group: "Compliance", expr: YN("i.risk_profile_provisional"), gate: RISK },
  { key: "nomination_optout", label: "Nomination opted out", group: "Compliance", expr: "CASE WHEN i.type_details->>'nominationOptOut' = 'true' THEN 'Yes' END", gate: NOMINEE },
  // Codes & mandate
  { key: "can", label: "CAN (NSE)", group: "Codes & mandate", expr: "i.nse_can_code", gate: PAN },
  { key: "nse_ucc", label: "NSE UCC", group: "Codes & mandate", expr: "i.nse_ucc_code", gate: PAN },
  { key: "other_uccs", label: "Other UCCs", group: "Codes & mandate", expr: LIST("i.ucc_codes", "x #>> '{}'"), gate: PAN },
  { key: "mandate_ref", label: "Mandate ref", group: "Codes & mandate", expr: "i.mandate_ref_no" },
  { key: "mandate_amount", label: "Mandate amount", group: "Codes & mandate", expr: "i.mandate_amount::text", inr: true },
  // Bank
  { key: "bank_account", label: "Account no.", group: "Money", expr: "i.bank_account_masked", gate: BANK },
  {
    key: "bank_accounts",
    label: "All bank accounts",
    group: "Money",
    expr: LIST("i.bank_accounts", "concat_ws(' · ', x->>'bankName', x->>'accountMasked', x->>'ifsc', x->>'accountType')"),
    gate: BANK,
  },
  // Nominees
  { key: "nominees", label: "All nominees", group: "Nominees", expr: LIST("i.nominees", "concat_ws(' · ', x->>'name', x->>'relation', (x->>'sharePct') || '%')"), gate: NOMINEE },
  { key: "nominee_relation", label: "Nominee relation", group: "Nominees", expr: "i.nominee_relation", gate: NOMINEE },
  { key: "nominee_dob", label: "Nominee date of birth", group: "Nominees", expr: D("i.nominee_dob"), gate: NOMINEE },
  // Second holder
  { key: "holder2_name", label: "Second holder", group: "Second holder", expr: "NULLIF(concat_ws(' ', i.second_holder_first_name, i.second_holder_last_name), '')" },
  { key: "holder2_occupation", label: "Second holder's occupation", group: "Second holder", expr: "i.second_holder_occupation" },
  { key: "holder2_company", label: "Second holder's company", group: "Second holder", expr: "i.second_holder_company_name" },
  { key: "holder2_birth_place", label: "Second holder's birth place", group: "Second holder", expr: "i.second_holder_birth_place" },
  { key: "holder2_mother", label: "Second holder's mother", group: "Second holder", expr: "i.second_holder_mother_name" },
  { key: "holder2_marital", label: "Second holder's marital status", group: "Second holder", expr: "i.second_holder_marital_status" },
  // Guardian (a minor)
  { key: "guardian", label: "Guardian", group: "Guardian", expr: TD("guardian", "name") },
  { key: "guardian_relation", label: "Guardian's relationship", group: "Guardian", expr: PICK(TD("guardian", "relation"), GUARDIAN_RELATIONS) },
  { key: "guardian_pan", label: "Guardian's PAN", group: "Guardian", expr: MASKED_PAN(TD("guardian", "pan")), gate: PAN },
  { key: "guardian_dob", label: "Guardian's date of birth", group: "Guardian", expr: TD("guardian", "dob"), day: true, gate: DOB },
  { key: "guardian_mobile", label: "Guardian's mobile", group: "Guardian", expr: TD("guardian", "mobile"), gate: PHONE },
  { key: "guardian_email", label: "Guardian's email", group: "Guardian", expr: TD("guardian", "email"), gate: EMAIL },
  // HUF
  { key: "karta", label: "Karta", group: "HUF", expr: TD("karta", "name") },
  { key: "karta_pan", label: "Karta's PAN", group: "HUF", expr: MASKED_PAN(TD("karta", "pan")), gate: PAN },
  { key: "karta_mobile", label: "Karta's mobile", group: "HUF", expr: TD("karta", "mobile"), gate: PHONE },
  { key: "coparceners", label: "Coparceners", group: "HUF", expr: LIST("i.type_details->'coparceners'", "concat_ws(' · ', x->>'name', x->>'relation')") },
  // Entity
  { key: "formed_on", label: "Date of incorporation / formation", group: "Entity", expr: TD("entity", "formedOn"), day: true },
  { key: "registration_no", label: "Registration no.", group: "Entity", expr: TD("entity", "registrationNo") },
  { key: "incorporation_place", label: "Place of incorporation", group: "Entity", expr: TD("entity", "placeOfIncorporation") },
  { key: "business_nature", label: "Nature of business", group: "Entity", expr: TD("entity", "natureOfBusiness") },
  { key: "net_worth", label: "Net worth", group: "Entity", expr: TD("entity", "netWorth"), inr: true },
  { key: "fatca_class", label: "FATCA / CRS class", group: "Entity", expr: PICK(TD("entity", "fatcaClass"), FATCA_ENTITY_CLASSES) },
  { key: "giin", label: "GIIN", group: "Entity", expr: TD("entity", "giin") },
  { key: "signatories", label: "Authorised signatories", group: "Entity", expr: LIST("i.type_details->'signatories'", "concat_ws(' · ', x->>'name', x->>'designation')") },
  { key: "beneficial_owners", label: "Beneficial owners", group: "Entity", expr: LIST("i.type_details->'ubos'", "x->>'name'") },
  { key: "business_name", label: "Business name", group: "Entity", expr: "i.type_details->>'businessName'" },
  // NRI
  { key: "nri_country", label: "Country of residence", group: "NRI", expr: TD("nri", "countryOfResidence") },
  { key: "nri_address", label: "Overseas address", group: "NRI", expr: TD("nri", "overseasAddress"), gate: ADDRESS },
  { key: "tax_country", label: "Tax residency", group: "NRI", expr: TD("nri", "taxResidencyCountry") },
  { key: "foreign_tin", label: "Foreign TIN", group: "NRI", expr: TD("nri", "foreignTin") },
  { key: "nri_account", label: "NRE / NRO", group: "NRI", expr: PICK(TD("nri", "accountType"), NRI_ACCOUNT_TYPES) },
  // Record
  { key: "notes", label: "Notes", group: "Record", expr: "left(i.notes, 200)" },
  { key: "created", label: "Added on", group: "Record", expr: TS("i.created_at") },
  { key: "updated", label: "Last updated", group: "Record", expr: TS("i.updated_at") },
  { key: "exited_on", label: "Exited on", group: "Record", expr: TS("i.exited_at") },
];

const BY_KEY = new Map(INVESTOR_EXTRA_FIELDS.map((f) => [f.key, f]));

/** "1980-03-05" → "05 Mar 1980"; anything else is shown as typed. */
function plainDay(v: string): string {
  const d = new Date(`${v.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? v : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
}

/** Fields offered for this firm: the catalog (minus any its licence withholds) plus its custom client fields. */
export function investorExtraOptions(
  allowed: (field: string) => boolean,
  customDefs: Array<{ key: string; label: string }>,
): ExtraFieldDef[] {
  const base = INVESTOR_EXTRA_FIELDS.filter((f) => !f.gate || [f.gate].flat().some(allowed)).map(({ key, label, group }) => ({ key, label, group }));
  const custom = customDefs.map((c) => ({ key: `cf:${c.key}`, label: c.label, group: "Custom fields" }));
  return [...base, ...custom];
}

/** Values of the chosen fields for these clients: `{ [clientId]: { [fieldKey]: text } }`. */
export async function loadInvestorExtra(
  tx: { execute: (q: any) => Promise<{ rows: any[] }> },
  ids: string[],
  keys: string[],
  allowed: Set<string>,
): Promise<Record<string, Record<string, string>>> {
  const fields = keys.filter((k) => allowed.has(k));
  if (!ids.length || !fields.length) return {};
  const cols = fields.map((k, n) => {
    if (k.startsWith("cf:")) {
      const cfKey = k.slice(3);
      // The key is a bound parameter, never spliced into the text.
      return sql`(i.custom_fields ->> ${cfKey}) AS ${sql.raw(`"c${n}"`)}`;
    }
    const def = BY_KEY.get(k);
    return sql`(${sql.raw(def!.expr)}) AS ${sql.raw(`"c${n}"`)}`;
  });
  const res = await tx.execute(sql`
    SELECT i.id, ${sql.join(cols, sql`, `)}
    FROM investors i
    LEFT JOIN users u ON u.id = i.rm_id
    LEFT JOIN branches b ON b.id = i.branch_id
    LEFT JOIN families f ON f.id = i.family_id
    LEFT JOIN LATERAL (SELECT h.name FROM investors h WHERE h.id = f.primary_investor_id OFFSET 0) fh ON true
    WHERE i.id IN (${sql.join(ids.map((x) => sql`${x}::uuid`), sql`, `)})
  `);
  const out: Record<string, Record<string, string>> = {};
  for (const r of res.rows as Array<Record<string, unknown>>) {
    const o: Record<string, string> = {};
    fields.forEach((k, n) => {
      const v = r[`c${n}`];
      if (v == null || String(v).trim() === "") return;
      const def = BY_KEY.get(k);
      o[k] = def?.inr ? formatINR(Number(v)) : def?.day ? plainDay(String(v)) : String(v);
    });
    out[String(r.id)] = o;
  }
  return out;
}

/** Keys that exist for this firm — what a cookie's choice is checked against. */
export function allowedExtraKeys(options: ExtraFieldDef[]): Set<string> {
  return new Set(options.map((o) => o.key));
}
