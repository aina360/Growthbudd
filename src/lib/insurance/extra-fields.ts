/**
 * Insurance fields a firm moving off Zoho kept per line (Investment Options,
 * 2026-11-24). Behind the per-firm flag `insuranceExtraFields`.
 *
 * A policy's extras live in `insurance_policies.details` and a claim's in
 * `insurance_claims.details` (migration 0285) — no new columns, so a firm
 * without the flag never sees or stores them. One list here drives the policy
 * form, the policy page, the claim form, the claim page and the Zoho importer,
 * so a key can never be written under one spelling and read under another
 * (the importer once wrote `chassisNumber` where the form reads `chassisNo`).
 *
 * Plain module — imported by server pages and "use client" forms alike.
 */

export const INSURANCE_EXTRA_FIELDS_FLAG = "insuranceExtraFields";

export type ExtraField = {
  key: string;
  label: string;
  /** "multi": several of `options`, stored as an array. "team": a person's
   *  name, typed or picked from the firm's team (claims). */
  type?: "text" | "number" | "date" | "select" | "multi" | "team";
  options?: [string, string][];
  placeholder?: string;
  /** A choice the person may add their own to. */
  own?: true;
  /** Takes a whole row of the grid. */
  wide?: boolean;
  /** Bound to a policy COLUMN the form already holds, not to details. */
  formKey?: "livesCovered";
  /** Health data: never printed on a copy meant for the client or family. */
  sensitive?: boolean;
};

export type ExtraTable = {
  key: string;
  label: string;
  columns: { key: string; label: string; width?: string }[];
};

export type ExtraBlock = { title: string; fields: ExtraField[]; tables?: ExtraTable[] };

const money = (key: string, label: string): ExtraField => ({ key, label: `${label} (₹)`, type: "number" });
/** A picklist whose stored value is the label itself (as Zoho keeps it). */
const pick = (...labels: string[]): [string, string][] => labels.map((l) => [l, l]);
const YES_NO = pick("Yes", "No");

/** On every policy: what Zoho kept beside the total premium. */
export const PAYMENT_BLOCK: ExtraBlock = {
  title: "Premium & payment",
  fields: [
    money("basicPremium", "Basic premium"),
    { key: "paymentMode", label: "Payment mode", placeholder: "Cheque / Online / UPI" },
    { key: "paymentDate", label: "Payment date", type: "date" },
  ],
};

const MOTOR: ExtraBlock = {
  title: "More motor details",
  fields: [
    { key: "vehicleType", label: "Vehicle type", type: "select", options: pick("Two Wheeler", "Three Wheeler", "Four Wheeler", "HMV Vehicle") },
    { key: "ownedBy", label: "Vehicle owned by", type: "select", options: [["individual", "Individual"], ["company", "Company"]] },
    { key: "odTpTerm", label: "OD + TP term", placeholder: "1 (OD) + 5 (TP)" },
    money("paOwnerDriverPremium", "PA owner-driver premium"),
    money("llPaidDriverPremium", "LL to paid driver premium"),
    money("cngKitPremium", "CNG / LPG kit premium"),
    money("invoiceValue", "Invoice value"),
    { key: "addOns", label: "Add-ons", type: "multi", wide: true, options: pick("Zero Dep", "Engine Protect", "RTI", "Roadside Assistance", "Consumables", "Tyre Protect") },
  ],
};

/**
 * Life and health: the proposer's profile and the medical declaration the
 * insurer's proposal form asks for (Zoho Insurance → "Common Information" and
 * "Medical Details", 2026-11-30).
 */
const PROPOSAL: ExtraBlock = {
  title: "Proposer profile & medical declaration",
  fields: [
    { key: "occupation", label: "Occupation", type: "select", options: pick("Private Sector", "Public / Government Sector", "Business", "Professional", "Housewife", "Retired", "Student", "Agriculturist", "Forex Dealer") },
    { key: "companyName", label: "Company name" },
    money("annualIncome", "Annual income"),
    { key: "education", label: "Education", type: "select", options: pick("10th", "12th", "Diploma", "Graduate", "Post Graduate", "Doctor / Dentist", "Chartered Accountant", "Engineer", "Lawyer", "Pharmacist", "Architect") },
    { key: "maritalStatus", label: "Marital status", type: "select", options: pick("Married", "Unmarried", "Single", "Widow", "Divorce", "Minor") },
    { key: "residentialStatus", label: "Residential status", type: "select", options: pick("Resident Indian", "Non-Resident Indian", "Overseas Citizen of India", "Foreign National") },
    { key: "height", label: "Height (cm / ft)", sensitive: true },
    { key: "weight", label: "Weight (kg)", sensitive: true },
    { key: "asthma", label: "Asthma", type: "select", options: YES_NO, sensitive: true },
    { key: "bloodPressure", label: "Blood pressure", type: "select", options: YES_NO, sensitive: true },
    { key: "cholesterol", label: "Cholesterol", type: "select", options: YES_NO, sensitive: true },
    { key: "diabetes", label: "Diabetes", type: "select", options: YES_NO, sensitive: true },
    { key: "alcohol", label: "Alcohol", type: "select", options: YES_NO, sensitive: true },
    { key: "alcoholFrequency", label: "Alcohol — how often", sensitive: true },
    { key: "tobacco", label: "Tobacco", type: "select", options: YES_NO, sensitive: true },
    { key: "tobaccoFrequency", label: "Tobacco — how often", sensitive: true },
    { key: "smoking", label: "Smoking", type: "select", options: YES_NO, sensitive: true },
    { key: "smokingFrequency", label: "Smoking — how often", sensitive: true },
    { key: "illnessDescription", label: "Illness / disease / injury / surgery", wide: true, sensitive: true },
    { key: "medicationDescription", label: "Medication — prescription", wide: true, sensitive: true },
    { key: "surgeryDescription", label: "Surgery", wide: true, sensitive: true },
    { key: "travelHistory", label: "Travelling history", wide: true, sensitive: true },
  ],
};

const ACCIDENT: ExtraBlock = {
  title: "Accident cover",
  fields: [
    money("adSumInsured", "Accidental death sum insured"),
    { key: "adCb", label: "AD cumulative bonus", placeholder: "10% or ₹" },
    money("ptdSumInsured", "Permanent total disability SI"),
    { key: "ptdCb", label: "PTD cumulative bonus", placeholder: "10% or ₹" },
    money("ppdSumInsured", "Permanent partial disability SI"),
    { key: "ppdCb", label: "PPD cumulative bonus", placeholder: "10% or ₹" },
  ],
  tables: [
    {
      key: "coverList",
      label: "Optional covers",
      columns: [
        { key: "cover", label: "Cover" },
        { key: "sumInsured", label: "Sum insured (₹)", width: "w-36" },
      ],
    },
  ],
};

const WORKMEN: ExtraBlock = {
  title: "Workmen's compensation",
  fields: [
    { key: "livesCovered", label: "Employees covered", type: "number", formKey: "livesCovered" },
    money("medicalExpenseLimit", "Medical expense limit"),
  ],
};

const MARINE: ExtraBlock = {
  title: "Marine transit",
  fields: [
    {
      key: "transitMode",
      label: "Mode of transit",
      type: "select",
      options: [["road", "Road"], ["rail", "Rail"], ["sea", "Sea"], ["air", "Air"], ["multimodal", "Multimodal"]],
    },
  ],
};

const PROPERTY: ExtraBlock = {
  title: "Fire & property cover",
  fields: [
    { key: "fireCategory", label: "Category", placeholder: "Fire / CPP" },
    { key: "insuredAs", label: "Insured as", type: "select", options: [["individual", "Individual"], ["institution", "Institution"]] },
    { key: "propertyDescription", label: "Occupancy / property description", wide: true },
  ],
  tables: [
    {
      key: "itemCovers",
      label: "Item-wise covers",
      columns: [
        { key: "item", label: "Item", width: "w-44" },
        { key: "description", label: "Description" },
        { key: "sumInsured", label: "Sum insured (₹)", width: "w-36" },
      ],
    },
    {
      key: "addOnCovers",
      label: "Add-on covers",
      columns: [
        { key: "name", label: "Add-on" },
        { key: "uin", label: "UIN", width: "w-36" },
        { key: "sumInsured", label: "Sum insured (₹)", width: "w-36" },
      ],
    },
  ],
};

const TRAVEL: ExtraBlock = {
  title: "Trip length",
  fields: [{ key: "tripDays", label: "Trip days", type: "number" }],
};

/** Cyber and other general covers: the people on the policy. */
const GENERAL: ExtraBlock = {
  title: "Covered persons",
  fields: [],
  tables: [
    {
      key: "insuredMembers",
      label: "Covered persons",
      columns: [
        { key: "name", label: "Name" },
        { key: "relation", label: "Relation", width: "w-28" },
        { key: "dob", label: "DOB", width: "w-28" },
        { key: "gender", label: "Gender", width: "w-24" },
      ],
    },
  ],
};

/** The line's own block for a policy type, or null. */
export function extraBlockFor(policyType: string): ExtraBlock | null {
  switch (policyType) {
    case "motor": return MOTOR;
    case "personal_accident":
    case "group_personal_accident": return ACCIDENT;
    case "workmen_comp": return WORKMEN;
    case "marine": return MARINE;
    case "fire":
    case "home":
    case "burglary": return PROPERTY;
    case "travel": return TRAVEL;
    case "general_other": return GENERAL;
    case "health":
    case "critical_illness":
    case "term":
    case "endowment":
    case "money_back":
    case "ulip":
    case "life_other": return PROPOSAL;
    default: return null;
  }
}

/** The premium column the health members table gains under the flag. */
export const MEMBER_PREMIUM_COLUMN = { key: "premium", label: "Premium (₹)", width: "w-28" };

// ── Policy page ──────────────────────────────────────────────────────────

/** Labels for the details keys the policy form already asks — the page shows them too. */
const FORM_DETAIL_LABELS: [string, string][] = [
  ["businessType", "Business type"],
  ["policyIssueDate", "Policy issue date"],
  ["previousInsurer", "Previous insurer"],
  ["previousPolicyNo", "Previous policy no."],
  ["vehicleRegNo", "Vehicle reg. no."],
  ["makeModel", "Make / model"],
  ["variant", "Variant"],
  ["fuelType", "Fuel type"],
  ["manufacturingYear", "Manufacturing year"],
  ["rtoLocation", "RTO location"],
  ["engineNo", "Engine no."],
  ["chassisNo", "Chassis no."],
  ["cubicCapacity", "CC"],
  ["seatingCapacity", "Seats"],
  ["coverType", "Cover type"],
  ["ncbPercent", "NCB %"],
  ["odPremium", "OD premium (₹)"],
  ["tpPremium", "TP premium (₹)"],
  ["financier", "Financier"],
  ["destination", "Destination"],
  ["tripStart", "Trip start"],
  ["tripEnd", "Trip end"],
  ["tripType", "Trip type"],
  ["propertyType", "Property type"],
  ["buildingValue", "Building value (₹)"],
  ["contentsValue", "Contents value (₹)"],
  ["roomRentCapInr", "Room-rent cap (₹)"],
  ["coPayPercent", "Co-pay %"],
  ["familyFloater", "Family floater"],
  ["agencyName", "Agency"],
  ["agencyCode", "Agency code"],
  ["associate", "Associate"],
  ["grossPremium", "Gross premium (₹)"],
];

export type DetailLine = { label: string; value: string; type?: ExtraField["type"] };

const isStringList = (v: unknown): v is string[] => Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === "string");
const shown = (v: unknown) => (v != null && v !== "" && typeof v !== "object") || isStringList(v);

/** Every filled, labelled details value of a policy, in form order, for its page. */
export function policyDetailLines(
  policyType: string,
  details: Record<string, unknown> | null | undefined,
  opts: { omitSensitive?: boolean } = {},
): DetailLine[] {
  const d = details ?? {};
  const out: DetailLine[] = [];
  const seen = new Set<string>();
  const push = (key: string, label: string, type?: ExtraField["type"], options?: [string, string][]) => {
    if (seen.has(key)) return;
    seen.add(key);
    const v = d[key];
    if (!shown(v)) return;
    const value = isStringList(v) ? v.join(", ") : typeof v === "boolean" ? (v ? "Yes" : "No") : options?.find(([k]) => k === String(v))?.[1] ?? String(v);
    out.push({ label, value, type });
  };
  for (const [k, l] of FORM_DETAIL_LABELS) push(k, l);
  const block = extraBlockFor(policyType);
  for (const f of [...(block?.fields ?? []), ...PAYMENT_BLOCK.fields]) {
    if (f.formKey || (opts.omitSensitive && f.sensitive)) continue;
    push(f.key, f.label, f.type, f.options);
  }
  return out;
}

/** The tables a policy page shows: members, the line's own tables and the premium breakdown. */
export function policyDetailTables(policyType: string): ExtraTable[] {
  const block = extraBlockFor(policyType);
  const own = block?.tables ?? [];
  const members: ExtraTable = {
    key: "insuredMembers",
    label: "Insured persons",
    columns: [
      { key: "name", label: "Name" },
      { key: "relation", label: "Relation" },
      { key: "dob", label: "DOB" },
      { key: "gender", label: "Gender" },
      { key: "age", label: "Age" },
      { key: "sumInsured", label: "Sum insured (₹)" },
      { key: "premium", label: "Premium (₹)" },
    ],
  };
  const premium: ExtraTable = {
    key: "premiumBreakdown",
    label: "Premium details",
    columns: [
      { key: "description", label: "Description" },
      { key: "amount", label: "Amount (₹)" },
    ],
  };
  return [...(own.some((t) => t.key === "insuredMembers") ? [] : [members]), ...own, premium];
}

/** A table cell as text (TableEditor rows may hold `{ value }` objects). */
export const cellText = (v: unknown): string =>
  v == null ? "" : typeof v === "object" ? String((v as { value?: unknown }).value ?? "") : String(v);

// ── Claims ───────────────────────────────────────────────────────────────

export const CLAIM_EXTRA_FIELDS: ExtraField[] = [
  // Zoho Insurance Claim (2026-11-30): job type, product and policy period,
  // file received, the latest status and when it was last checked.
  { key: "job", label: "Job / transaction type", type: "select", options: pick("Claim", "Additional Claim", "HPR Claims", "GMC Claims", "GPA Claims", "Other Claims") },
  { key: "productName", label: "Product" },
  money("sumInsured", "Sum insured"),
  { key: "policyFrom", label: "Policy period from", type: "date" },
  { key: "policyTo", label: "Policy period to", type: "date" },
  { key: "vehicleNo", label: "Vehicle no." },
  { key: "fileReceivedOn", label: "File received on", type: "date" },
  { key: "recentStatus", label: "Recent claim status", wide: true },
  { key: "lastStatusOn", label: "Last status date", type: "date" },
  { key: "associates", label: "Associates" },
  { key: "claimNo", label: "Claim no." },
  { key: "intimationNo", label: "Intimation no." },
  { key: "patientName", label: "Patient name" },
  { key: "hospitalName", label: "Hospital / garage" },
  { key: "doctorName", label: "Doctor" },
  { key: "diagnosis", label: "Diagnosis / loss", wide: true },
  { key: "dischargeDate", label: "Discharge date", type: "date" },
  { key: "processDate", label: "Processed on", type: "date" },
  { key: "paymentReceivedOn", label: "Payment (ECS) received on", type: "date" },
  money("deductionAmount", "Deduction"),
  { key: "intimatedBy", label: "Intimated by", type: "team" },
  { key: "submittedBy", label: "Submitted / uploaded by", type: "team" },
  { key: "hospitalVisitBy", label: "Hospital visit by", type: "team" },
  { key: "followupCallBy", label: "Pre / post claim call by", type: "team" },
  { key: "followupCallOn", label: "Pre / post claim call on", type: "date" },
];

export function claimDetailLines(details: Record<string, unknown> | null | undefined): DetailLine[] {
  const d = details ?? {};
  return CLAIM_EXTRA_FIELDS.filter((f) => shown(d[f.key])).map((f) => ({ label: f.label, value: String(d[f.key]), type: f.type }));
}

/** Keep only string / number / boolean / array-of-rows values — the shape a details form posts. */
export function cleanClaimDetails(d: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of CLAIM_EXTRA_FIELDS) {
    const v = d[f.key];
    if (v == null || v === "") continue;
    if (f.type === "number") {
      const n = Number(v);
      if (Number.isFinite(n)) out[f.key] = n;
    } else out[f.key] = String(v).slice(0, 2000);
  }
  return out;
}

/** A claim's stored details with the form's fields replaced by what it posted; other keys (the Zoho id) kept. */
export function mergeClaimDetails(before: unknown, posted: Record<string, unknown>): Record<string, unknown> {
  const kept: Record<string, unknown> = {};
  const own = new Set(CLAIM_EXTRA_FIELDS.map((f) => f.key));
  if (before && typeof before === "object" && !Array.isArray(before)) {
    for (const [k, v] of Object.entries(before as Record<string, unknown>)) if (!own.has(k)) kept[k] = v;
  }
  return { ...kept, ...cleanClaimDetails(posted) };
}
