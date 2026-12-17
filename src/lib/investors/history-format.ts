/**
 * The client Timeline's wording. Pure: no database, no React
 * (tests/client-history.test.ts). Turns the rows the `investors_record_history`
 * trigger writes (migration 0370: `{ "<column>": { from, to } }`) into the lines
 * the task Timeline draws.
 *
 * A PAN is always masked, and a field the viewer's licence hides is left out.
 */
import { formatMoney, humanise } from "@/lib/format";
import { formatDay, type ChangeLine, type RawChange } from "@/lib/tasks/history-format";
import { clientTypeLabel } from "./client-types";
import { isMinorKey, maskPan, ownPan } from "./pan-display";

export type ClientLookups = {
  users: Map<string, string>;
  branches: Map<string, string>;
  families: Map<string, string>;
  clients: Map<string, string>;
  /** client category code → the firm's name for it */
  categories: Map<string, string>;
  /** custom field key → label */
  customFields: Map<string, string>;
};

export const emptyClientLookups = (): ClientLookups => ({
  users: new Map(), branches: new Map(), families: new Map(), clients: new Map(), categories: new Map(), customFields: new Map(),
});

/** Every column the trigger tracks, with what the Timeline calls it. In reading order. */
export const CLIENT_FIELD_LABELS: Record<string, string> = {
  status: "Client Status",
  deleted_at: "Client",
  merged_into_id: "Client",
  name: "Name",
  name_as_per_pan: "Name as per PAN",
  pan: "PAN",
  investor_category: "Client Type",
  client_category: "Client Category",
  segment_tag: "Segment",
  rm_id: "Relationship Manager",
  branch_id: "Branch",
  family_id: "Family",
  family_role: "Family Relationship",
  phone: "Mobile",
  whatsapp_phone: "WhatsApp Number",
  alternate_phone: "Alternate Number",
  mobile_relation: "Mobile Belongs To",
  phone_verified_at: "Mobile",
  email: "Email",
  email_relation: "Email Belongs To",
  email_verified_at: "Email",
  dob: "Date of Birth",
  gender: "Gender",
  address: "Address",
  avatar_url: "Photo",
  occupation: "Occupation",
  income_range: "Income Range",
  employer_name: "Employer",
  marital_status: "Marital Status",
  anniversary_date: "Anniversary",
  birth_place: "Birth Place",
  mother_name: "Mother's Name",
  household_type: "Household Type",
  family_owner_name: "Family Owner",
  tax_status: "Tax Status",
  residency_status: "Residency",
  mode_of_holding: "Mode of Holding",
  relationship_category: "Relationship Category",
  is_minor: "Minor",
  guardian_investor_id: "Guardian",
  date_of_demise: "Date of Demise",
  type_details: "Client type details",
  kyc_status: "KYC Status",
  kyc_validated_at: "KYC Validated On",
  ckyc_number: "CKYC Number",
  kra_name: "KRA Name",
  aadhaar_last4: "Aadhaar (last 4)",
  pan_aadhaar_link_status: "PAN–Aadhaar Link",
  fatca_status: "FATCA Status",
  ubo_status: "Beneficial Owner Status",
  ipv_status: "In-Person Verification",
  ipv_date: "In-Person Verification Date",
  risk_profile: "Risk Profile",
  risk_profile_score: "Risk Score",
  risk_profile_signed_at: "Risk Profile Signed On",
  risk_profile_expires_on: "Risk Profile Expires On",
  bse_ucc_code: "BSE UCC",
  nse_can_code: "MFU CAN",
  nse_ucc_code: "NSE UCC",
  ucc_codes: "Client Codes",
  mandate_status: "Mandate Status",
  mandate_ref_no: "Mandate Reference",
  mandate_amount: "Mandate Amount",
  bank_accounts: "Bank accounts",
  bank_name: "Bank",
  bank_account_masked: "Bank Account",
  bank_ifsc: "IFSC",
  nominees: "Nominees",
  nominee_name: "Nominee",
  nominee_relation: "Nominee Relationship",
  nominee_dob: "Nominee Date of Birth",
  referrals: "Referrals",
  referred_by_investor_id: "Referred By",
  referral_client_name: "Referred By (name)",
  referred_by_relation: "Referrer Relationship",
  referred_by_pan: "Referrer PAN",
  referred_by_mobile: "Referrer Mobile",
  second_holder_first_name: "Joint Holder First Name",
  second_holder_last_name: "Joint Holder Last Name",
  second_holder_occupation: "Joint Holder Occupation",
  second_holder_company_name: "Joint Holder Company",
  second_holder_birth_place: "Joint Holder Birth Place",
  second_holder_mother_name: "Joint Holder Mother's Name",
  second_holder_marital_status: "Joint Holder Marital Status",
  onboarded_at: "Client Since",
  last_review_at: "Last Review",
  next_review_at: "Next Review",
  review_frequency: "Review Frequency",
  review_frequency_days: "Review Every (days)",
  statement_cadence: "Statement Frequency",
  language_pref: "Language",
  birthday_gift_budget: "Birthday Gift Budget",
  cross_sell: "Cross-sell",
  custom_fields: "Custom fields",
  redemption_risk_reason: "Redemption Risk Reason",
  tags: "Tags",
  notes: "Notes",
};

/** Columns a viewer's licence can hide, by the field-gate keys the client pages use. */
const GATES: Array<[string[], string[]]> = [
  [["pan", "referred_by_pan"], ["pan"]],
  [["dob"], ["dob"]],
  [["phone", "whatsapp_phone", "alternate_phone", "mobile_relation", "phone_verified_at", "referred_by_mobile"], ["phone"]],
  [["email", "email_relation", "email_verified_at"], ["email"]],
  [["address"], ["address", "city", "state", "pincode"]],
  [["segment_tag"], ["segment_tag", "segment"]],
  [["kyc_status", "kyc_validated_at", "ckyc_number", "kra_name", "aadhaar_last4", "pan_aadhaar_link_status", "ipv_status", "ipv_date"], ["kyc_status", "kyc"]],
  [["risk_profile", "risk_profile_score", "risk_profile_signed_at", "risk_profile_expires_on"], ["risk_profile", "risk"]],
  [["nominees", "nominee_name", "nominee_relation", "nominee_dob"], ["nominee_name", "nominee"]],
  [["bank_accounts", "bank_name", "bank_account_masked", "bank_ifsc"], ["bank_account_number_masked", "bank"]],
  [["status"], ["status"]],
  [["rm_id"], ["rm_id", "rm"]],
];

/** The columns to leave out for someone who may see only `allowed(…)` fields. */
export function hiddenClientColumns(allowed: (field: string) => boolean): Set<string> {
  const hidden = new Set<string>();
  for (const [columns, keys] of GATES) if (!keys.some(allowed)) columns.forEach((c) => hidden.add(c));
  return hidden;
}

const DAY_FIELDS = new Set(["dob", "kyc_validated_at", "ipv_date", "nominee_dob", "anniversary_date", "date_of_demise", "risk_profile_expires_on"]);
const INSTANT_FIELDS = new Set(["onboarded_at", "last_review_at", "next_review_at", "risk_profile_signed_at"]);
const CODE_FIELDS = new Set([
  "status", "family_role", "residency_status", "mode_of_holding", "relationship_category", "kyc_status",
  "pan_aadhaar_link_status", "fatca_status", "ubo_status", "ipv_status", "risk_profile", "mandate_status",
  "review_frequency", "statement_cadence", "marital_status", "mobile_relation", "email_relation",
]);
const MONEY_FIELDS = new Set(["mandate_amount", "birthday_gift_budget"]);
const GENDER: Record<string, string> = { M: "Male", F: "Female", O: "Other" };

const blank = (v: unknown) =>
  v == null || v === "" || (Array.isArray(v) && v.length === 0) || (typeof v === "object" && !Array.isArray(v) && Object.keys(v as object).length === 0);

const clip = (s: string, max = 240) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > max ? t.slice(0, max - 1) + "…" : t;
};

/** The India calendar day of an instant. */
function indiaDay(v: unknown): string | null {
  const d = new Date(String(v));
  if (Number.isNaN(d.getTime())) return null;
  return formatDay(new Date(d.getTime() + 330 * 60_000).toISOString());
}

const panText = (v: unknown) => {
  const stored = String(v);
  const own = ownPan(stored);
  if (own) return maskPan(own);
  return isMinorKey(stored) ? "Guardian’s PAN" : "not on file";
};

const addressText = (v: unknown) => {
  const a = (v ?? {}) as Record<string, unknown>;
  return ["line1", "line2", "city", "state", "pincode", "country"].map((k) => String(a[k] ?? "").trim()).filter(Boolean).join(", ");
};

function value(field: string, v: unknown, lookups: ClientLookups): string | null {
  if (blank(v)) return null;
  const s = String(v);
  if (field === "pan" || field === "referred_by_pan") return panText(v);
  if (field === "rm_id") return lookups.users.get(s) ?? "a removed user";
  if (field === "branch_id") return lookups.branches.get(s) ?? "a removed branch";
  if (field === "family_id") return lookups.families.get(s) ?? "a removed family";
  if (field === "guardian_investor_id" || field === "referred_by_investor_id") return lookups.clients.get(s) ?? "a removed client";
  if (field === "investor_category") return clientTypeLabel(s);
  if (field === "client_category") return lookups.categories.get(s) ?? s;
  if (field === "gender") return GENDER[s] ?? s;
  if (field === "is_minor") return v === true || s === "true" ? "Yes" : "No";
  if (field === "address") return addressText(v) || null;
  if (Array.isArray(v)) return clip(v.map(String).join(", "));
  if (DAY_FIELDS.has(field)) return formatDay(v) ?? s;
  if (INSTANT_FIELDS.has(field)) return indiaDay(v) ?? s;
  if (MONEY_FIELDS.has(field)) return Number.isFinite(Number(v)) ? formatMoney(Number(v)) : s;
  if (CODE_FIELDS.has(field)) return humanise(s);
  return clip(s);
}

// ── Lists: nominees, bank accounts, referrals ───────────────────────────────

type Item = Record<string, unknown>;

const items = (v: unknown): Item[] => (Array.isArray(v) ? (v.filter((x) => x && typeof x === "object") as Item[]) : []);

/** "Added …", "Removed …", "<name>: Share 50 → 100" — matched by `key`. */
function listLines(
  from: unknown,
  to: unknown,
  key: (x: Item) => string,
  title: (x: Item) => string,
  /** [property, what to call it, whether its value may be printed] */
  parts: Array<[string, string, boolean]>,
): string[] {
  const before = new Map(items(from).map((x) => [key(x), x]));
  const after = new Map(items(to).map((x) => [key(x), x]));
  const out: string[] = [];
  for (const [k, x] of after) {
    const old = before.get(k);
    if (!old) { out.push(`Added ${title(x)}`); continue; }
    const changed: string[] = [];
    for (const [prop, label, print] of parts) {
      const a = String(old[prop] ?? ""), b = String(x[prop] ?? "");
      if (a === b) continue;
      changed.push(print ? `${label}: ${a || "blank"} → ${b || "blank"}` : `${label} updated`);
    }
    if (changed.length) out.push(`${title(x)} — ${changed.join(", ")}`);
  }
  for (const [k, x] of before) if (!after.has(k)) out.push(`Removed ${title(x)}`);
  return out;
}

const personKey = (x: Item) => String(x.name ?? "").trim().toLowerCase();
const personTitle = (x: Item) => `${String(x.name ?? "").trim() || "(no name)"}${x.relation ? ` (${String(x.relation)})` : ""}`;

const nomineeLines = (from: unknown, to: unknown) =>
  listLines(from, to, personKey, personTitle, [
    ["relation", "Relationship", true], ["sharePct", "Share %", true], ["dob", "Date of birth", false], ["mobile", "Mobile", false],
    ["pan", "Identity number", false], ["aadhaarLast4", "Aadhaar", false], ["panDocName", "ID document", false], ["aadhaarDocName", "Aadhaar document", false],
  ]);

const bankTitle = (x: Item) => [x.bankName, x.accountMasked].map((v) => String(v ?? "").trim()).filter(Boolean).join(" ") || "(bank)";
const bankLines = (from: unknown, to: unknown) =>
  listLines(from, to, (x) => `${x.bankName ?? ""}|${x.accountMasked ?? ""}`.toLowerCase(), bankTitle, [["ifsc", "IFSC", true], ["accountType", "Account type", true]]);

const referralLines = (from: unknown, to: unknown) =>
  listLines(from, to, personKey, personTitle, [["relation", "Relationship", true], ["mobile", "Mobile", false], ["email", "Email", false], ["note", "Note", true]]);

// ── Objects: custom fields, cross-sell, client-type details ─────────────────

/** One text per leaf: "Entity › Formed on" → its value. */
function leaves(v: unknown, path: string[] = [], out = new Map<string, string>()): Map<string, string> {
  if (Array.isArray(v)) {
    const text = v.map((x) => (x && typeof x === "object" ? String((x as Item).name ?? "") : String(x))).filter(Boolean).join(", ");
    if (text) out.set(path.join(" › "), clip(text, 160));
  } else if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v as Item)) {
      leaves(x, [...path, humanise(k.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase())], out);
    }
  } else if (v != null && v !== "") {
    const last = path[path.length - 1] ?? "";
    out.set(path.join(" › "), /\bpan\b/i.test(last) ? panText(v) : clip(String(v), 160));
  }
  return out;
}

function mapLines(from: Map<string, string>, to: Map<string, string>): string[] {
  const out: string[] = [];
  for (const k of new Set([...from.keys(), ...to.keys()])) {
    const a = from.get(k), b = to.get(k);
    if (a === b) continue;
    out.push(a == null ? `${k}: ${b}` : b == null ? `${k} cleared (was ${a})` : `${k}: ${a} → ${b}`);
  }
  return out;
}

function customLines(from: unknown, to: unknown, lookups: ClientLookups): string[] {
  const read = (v: unknown) => new Map(
    Object.entries((v ?? {}) as Item)
      .filter(([, x]) => !blank(x))
      .map(([k, x]) => [lookups.customFields.get(k) ?? humanise(k), clip(Array.isArray(x) ? x.map(String).join(", ") : typeof x === "boolean" ? (x ? "Yes" : "No") : String(x), 160)]),
  );
  return mapLines(read(from), read(to));
}

function crossSellLines(from: unknown, to: unknown): string[] {
  const read = (v: unknown) => new Map(Object.entries((v ?? {}) as Record<string, string>).filter(([, x]) => x).map(([k, x]) => [humanise(k), humanise(String(x))]));
  return mapLines(read(from), read(to));
}

// ── The lines of one edit ───────────────────────────────────────────────────

/** Older single columns that only mirror the first entry of a list. */
const MIRRORS: Record<string, string[]> = {
  nominees: ["nominee_name", "nominee_relation", "nominee_dob"],
  bank_accounts: ["bank_name", "bank_account_masked", "bank_ifsc"],
};

const ORDER = Object.keys(CLIENT_FIELD_LABELS);

export function describeClientChanges(
  changes: Record<string, RawChange> | null | undefined,
  lookups: ClientLookups,
  hidden: Set<string> = new Set(),
): ChangeLine[] {
  const src = changes ?? {};
  const skip = new Set(hidden);
  for (const [list, mirrors] of Object.entries(MIRRORS)) if (list in src) mirrors.forEach((m) => skip.add(m));
  // The referrer's name is kept beside the link; the link says it.
  if ("referred_by_investor_id" in src && src.referred_by_investor_id?.to) skip.add("referral_client_name");

  const rank = (k: string) => { const i = ORDER.indexOf(k); return i < 0 ? 999 : i; };
  const out: ChangeLine[] = [];
  for (const field of Object.keys(src).sort((a, b) => rank(a) - rank(b))) {
    if (skip.has(field)) continue;
    const { from, to } = src[field] ?? { from: null, to: null };
    const label = CLIENT_FIELD_LABELS[field] ?? humanise(field);
    const event = (what: string) => out.push({ field, label, from: null, to: what, kind: "event" });
    const list = (lines: string[]) => { if (lines.length) out.push({ field, label, from: null, to: null, kind: "lines", lines }); };

    if (field === "deleted_at") { event(blank(to) ? "Was restored from Trash" : "Was moved to Trash"); continue; }
    if (field === "merged_into_id") {
      event(blank(to) ? "Was taken out of a merge" : `Was merged into ${lookups.clients.get(String(to)) ?? "another client"}`);
      continue;
    }
    if (field === "avatar_url") { event(blank(to) ? "Was removed" : "Was updated"); continue; }
    if (field === "email_verified_at" || field === "phone_verified_at") {
      event(blank(to) ? "Is no longer marked verified" : "Was marked verified");
      continue;
    }
    if (field === "nominees") { list(nomineeLines(from, to)); continue; }
    if (field === "bank_accounts") { list(bankLines(from, to)); continue; }
    if (field === "referrals") { list(referralLines(from, to)); continue; }
    if (field === "custom_fields") { list(customLines(from, to, lookups)); continue; }
    if (field === "cross_sell") { list(crossSellLines(from, to)); continue; }
    if (field === "type_details") { list(mapLines(leaves(from), leaves(to))); continue; }

    const a = value(field, from, lookups), b = value(field, to, lookups);
    // Two different stored values can read the same (a time of day, a stand-in PAN).
    if (a === b) continue;
    out.push({ field, label, from: a, to: b, kind: "set" });
  }
  return out;
}

/** A document put on, or taken off, the client's record. */
export function describeClientDocument(event: "document_added" | "document_removed", name: unknown): ChangeLine[] {
  const added = event === "document_added";
  return [{
    field: "document", label: added ? "Document added" : "Document removed", from: null, to: clip(String(name ?? "Document"), 200),
    kind: "note", topic: "Documents",
  }];
}
