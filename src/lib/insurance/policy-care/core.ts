/**
 * What a firm keeps on a policy beyond the schedule (flag "insurancePolicyCare",
 * migration 0450): endorsements, files, whether it is still with the firm and
 * renews, and how its renewal ended. The rules, pure, for the forms and the
 * APIs alike; service.ts applies them.
 */

import { z } from "zod";
import { segmentOfType, type Segment } from "../segment";

export const POLICY_CARE_FLAG = "insurancePolicyCare";

/* ───────────────────────────── products ───────────────────────────── */

/** What the firm calls each kind of policy, and the policy type it is stored as. Several share a type, so the name is kept in details.product. */
export const PRODUCTS: ReadonlyArray<{ label: string; type: string }> = [
  { label: "Term", type: "term" }, { label: "Endowment", type: "endowment" }, { label: "ULIP", type: "ulip" }, { label: "SISO", type: "ulip" },
  { label: "Money Back", type: "money_back" }, { label: "Whole Life", type: "life_other" }, { label: "Pension / Annuity", type: "life_other" },
  { label: "Child Plan", type: "life_other" }, { label: "Group Term Life", type: "term" }, { label: "Other life", type: "life_other" },
  { label: "Health", type: "health" }, { label: "Super Top Up", type: "health" }, { label: "Critical Illness", type: "critical_illness" },
  { label: "Group Health", type: "group_health" }, { label: "Personal Accident", type: "personal_accident" },
  { label: "Group Personal Accident", type: "group_personal_accident" }, { label: "Motor", type: "motor" },
  { label: "Workmen Compensation", type: "workmen_comp" }, { label: "Fire & Property", type: "fire" }, { label: "Office Premises", type: "fire" },
  { label: "Burglary", type: "burglary" }, { label: "Marine Cargo", type: "marine" }, { label: "Engineering", type: "general_other" },
  { label: "Liability", type: "general_other" }, { label: "Householder", type: "home" }, { label: "Travel", type: "travel" },
  { label: "Other", type: "general_other" },
];

export const productsOf = (side: Segment) => PRODUCTS.filter((p) => segmentOfType(p.type) === side);

/** The product a policy shows: its own name when that fits its type, else the type's first (its "other" for a mixed type). */
export function productOf(policyType: string, stored: unknown): string {
  const name = text(stored).toLowerCase();
  const own = PRODUCTS.find((p) => p.label.toLowerCase() === name && p.type === policyType);
  if (own) return own.label;
  if (policyType === "general_other") return "Other";
  if (policyType === "life_other") return "Other life";
  return PRODUCTS.find((p) => p.type === policyType)?.label ?? "Other";
}

/** The policy type for a product name that was picked. */
export const typeOfProduct = (label: string): string | null => PRODUCTS.find((p) => p.label === label)?.type ?? null;

/** A product as a spreadsheet writes it. The narrower name comes first: "Group Health" is not "Health", and "Marine Cargo" has no car in it. */
const WRITTEN: ReadonlyArray<[RegExp, string]> = [
  [/group.*(health|medic|floater)|^gmc$/i, "Group Health"], [/group.*accident|^gpa$/i, "Group Personal Accident"], [/group.*(term|life)|^gtl$/i, "Group Term Life"],
  [/work(m[ae]n|er).*comp|employee.*comp|^wc$/i, "Workmen Compensation"], [/marine|cargo/i, "Marine Cargo"], [/burglary/i, "Burglary"], [/office/i, "Office Premises"],
  [/engineering|contractor|erection|machinery/i, "Engineering"], [/liabilit|indemnity/i, "Liability"], [/house.?hold|^home/i, "Householder"], [/fire|property/i, "Fire & Property"],
  [/super.?top/i, "Super Top Up"], [/\bsiso\b/i, "SISO"], [/pension|annuity/i, "Pension / Annuity"], [/child/i, "Child Plan"], [/whole.?life/i, "Whole Life"],
];
export function productFromText(v: unknown): { label: string; type: string } | null {
  const s = text(v), label = PRODUCTS.find((p) => p.label.toLowerCase() === s.toLowerCase())?.label ?? WRITTEN.find(([re]) => re.test(s))?.[1];
  return PRODUCTS.find((p) => p.label === label) ?? null;
}

/** The kinds of each product; one not listed is told apart by where the business came from. */
const VARIANTS: Readonly<Record<string, readonly string[]>> = {
  Motor: ["Package (Comprehensive)", "Own Damage Only", "Third Party Only", "Bundled (1+3)", "Bundled (1+5)"],
  Health: ["Individual", "Family Floater", "Top-up", "Super Top-up"],
  "Group Health": ["Group Mediclaim", "Group Floater"],
  "Fire & Property": ["Standard Fire & Special Perils", "Burglary", "Bharat Griha Raksha"],
  "Marine Cargo": ["Open Policy (Annual)", "Single Transit", "Sales Turnover Policy"],
  Engineering: ["Contractors All Risks (CAR)", "Erection All Risks (EAR)", "Machinery Breakdown"],
  Liability: ["Professional Indemnity", "Public Liability", "Product Liability", "D&O"],
  Term: ["Level Term", "Increasing Term", "Return of Premium"],
  Endowment: ["With Profit", "Without Profit"],
  ULIP: ["Equity", "Balanced", "Debt"],
  Travel: ["Single Trip", "Annual Multi-Trip", "Student Travel"],
};
const OTHER_VARIANTS = ["Fresh", "Renewal", "Rollover", "Portability"];

/** The list a policy's kind is picked from. What an import wrote differently stays on it. */
export function variantsFor(product: string, current?: unknown): string[] {
  const list = VARIANTS[product] ?? OTHER_VARIANTS, own = text(current);
  return own && !list.includes(own) ? [...list, own] : [...list];
}

/** What a kind already says about the cover or the trip, for the fields that ask the same thing. */
export function variantFills(product: string, variant: string): Record<string, string> {
  if (product === "Motor") return /third/i.test(variant) ? { coverType: "third_party" } : /^own/i.test(variant) ? { coverType: "od_only" } : variant ? { coverType: "comprehensive" } : {};
  if (product === "Travel") return /multi/i.test(variant) ? { tripType: "multi", renewable: "Yes" } : /student/i.test(variant) ? { tripType: "student", renewable: "Yes" } : /single/i.test(variant) ? { tripType: "single", renewable: "No" } : {};
  return {};
}

/* ───────────────────────────── yes / no ───────────────────────────── */

const text = (v: unknown): string => (v == null ? "" : String(v).trim());

/** "Policy with us" and "Renewable" are yes unless the record says no. */
export const saysNo = (v: unknown): boolean => /^(no|false)$/i.test(text(v));

type PolicyBits = { details: Record<string, unknown> | null | undefined; renewalOutcome?: string | null };
export const renewsHere = (p: PolicyBits): boolean => !p.renewalOutcome && !saysNo(p.details?.withUs) && !saysNo(p.details?.renewable);

/** What the form asks and the page shows on top of the schedule, all in `details`; `on` says for which policy types, `when` for which cover. */
export type CareField = {
  key: string; label: string; money?: boolean; count?: boolean; options?: readonly string[];
  on?: (type: string) => boolean; when?: (details: Record<string, unknown>) => boolean;
};
const onGroupHealth = (t: string) => t === "group_health";
const coversEmployee = (d: Record<string, unknown>) => d.coverFor === "Employee", coversOthers = (d: Record<string, unknown>) => d.coverFor === "Not an employee";
const HEALTH = ["health", "critical_illness", "group_health"];
const HAS_NOMINEE = ["personal_accident", "group_personal_accident", "travel"];
export const CARE_FIELDS: readonly CareField[] = [
  { key: "planVariant", label: "Policy type" },
  { key: "coverFor", label: "Cover for", options: ["Employee", "Not an employee"], on: onGroupHealth },
  { key: "coversSpouse", label: "Also covers spouse", options: ["Yes", "No"], on: onGroupHealth, when: coversEmployee },
  { key: "coversKids", label: "Also covers kids", options: ["Yes", "No"], on: onGroupHealth, when: coversEmployee },
  { key: "spouseCount", label: "No. of spouses", count: true, on: onGroupHealth, when: coversOthers },
  { key: "childrenCount", label: "No. of children", count: true, on: onGroupHealth, when: coversOthers },
  { key: "parentsCount", label: "No. of parents", count: true, on: onGroupHealth, when: coversOthers },
  { key: "gstAmount", label: "GST (₹)", money: true },
  { key: "cumulativeBonus", label: "Cumulative bonus (₹)", money: true, on: (t) => HEALTH.includes(t) || segmentOfType(t) === "life" },
  { key: "roomRent", label: "Room rent", on: (t) => HEALTH.includes(t) },
  { key: "nomineeAge", label: "Nominee age", on: (t) => segmentOfType(t) === "life" || HEALTH.includes(t) || HAS_NOMINEE.includes(t) },
  { key: "addOnsText", label: "Add-ons (as written)" },
  { key: "paymentRef", label: "Payment reference" },
];
export const careFieldsFor = (policyType: string, details: Record<string, unknown> = {}) =>
  CARE_FIELDS.filter((f) => (!f.on || f.on(policyType)) && (!f.when || f.when(details)));

/* ───────────────────────────── endorsements ───────────────────────────── */

export const ENDORSEMENT_KINDS = [
  "Cancellation", "Sum insured change", "Nominee change", "Registration number update", "Vehicle transfer", "Address change",
  "Hypothecation addition", "Hypothecation removal", "NCB correction", "Member addition or deletion", "Nil endorsement", "Other",
] as const;

export const ENDORSEMENT_STATUSES = ["requested", "with_insurer", "issued"] as const;
export type EndorsementStatus = (typeof ENDORSEMENT_STATUSES)[number];
export const ENDORSEMENT_STATUS_LABEL: Record<EndorsementStatus, string> = { requested: "Requested", with_insurer: "With insurer", issued: "Issued" };

export type EndorsementEffect = "cancel" | "sum" | "nominee" | "vehicle";

/** What an issued endorsement of this kind writes onto the policy, if anything. */
export function effectOf(kind: string): EndorsementEffect | null {
  const k = kind.toLowerCase();
  if (/cancel/.test(k)) return "cancel";
  if (/sum insured|sum assured|\bsi\b|\bidv\b/.test(k)) return "sum";
  if (/nominee/.test(k)) return "nominee";
  if (/registration/.test(k)) return "vehicle";
  return null;
}

/** The new value's label, for a kind that has one. */
export const NEW_VALUE_LABEL: Record<Exclude<EndorsementEffect, "cancel">, string> = {
  sum: "New sum insured (₹)", nominee: "New nominee", vehicle: "New registration number",
};

const numberIn = (v: string): number => Number(v.replace(/[₹,\s]/g, ""));

/** A new value as it is written to the policy; null when it cannot be. */
export function cleanNewValue(effect: EndorsementEffect | null, value: string | null | undefined): string | null {
  const v = text(value);
  if (!v || !effect || effect === "cancel") return null;
  if (effect === "sum") return Number.isFinite(numberIn(v)) && numberIn(v) > 0 ? String(numberIn(v)) : null;
  return effect === "vehicle" ? v.toUpperCase() : v;
}

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date");
const note = (max: number) => z.string().trim().max(max, `At most ${max} characters`).nullable();

export const EndorsementBody = z.object({
  kind: z.string().trim().min(1, "Choose what it changes").max(80).optional(),
  status: z.enum(ENDORSEMENT_STATUSES).optional(),
  endorsementNo: note(60).optional(),
  endorsementOn: day.nullable().optional(),
  newValue: note(200).optional(),
  premiumEffect: z.number({ invalid_type_error: "Enter numbers only in the premium" }).finite().min(-1e11).max(1e11).nullable().optional(),
  remarks: note(500).optional(),
}).strict();
export type EndorsementInput = z.infer<typeof EndorsementBody>;

export type EndorsementValues = {
  kind: string; status: EndorsementStatus; endorsementNo: string | null; endorsementOn: string | null; newValue: string | null;
  premiumEffect: number | null; remarks: string | null;
};

/**
 * An endorsement after `input`. One already written onto the policy keeps what
 * it changed: its number, date, premium and remarks can still be corrected.
 */
export function mergeEndorsement(input: EndorsementInput, current: (EndorsementValues & { applied: boolean }) | null): { value: EndorsementValues } | { error: string } {
  const pick = <K extends keyof EndorsementValues>(k: K): EndorsementValues[K] | undefined => (input[k] !== undefined ? (input[k] as EndorsementValues[K]) : current?.[k]);
  const kind = pick("kind"), status = pick("status") ?? "requested", newValue = text(pick("newValue")) || null;
  if (!kind) return { error: "Choose what the endorsement changes." };
  if (current?.applied && (kind !== current.kind || status !== current.status || newValue !== current.newValue)) {
    return { error: "This endorsement has already changed the policy. Add another one to change it again." };
  }
  const effect = effectOf(kind);
  if (status === "issued" && effect && effect !== "cancel" && !current?.applied) {
    if (!newValue) return { error: `Enter the ${NEW_VALUE_LABEL[effect].replace(" (₹)", "").toLowerCase()}: it is written on the policy.` };
    if (!cleanNewValue(effect, newValue)) return { error: "Enter the new sum insured as a number." };
  }
  return {
    value: {
      kind, status, newValue, endorsementNo: text(pick("endorsementNo")) || null, endorsementOn: pick("endorsementOn") ?? null,
      premiumEffect: pick("premiumEffect") ?? null, remarks: text(pick("remarks")) || null,
    },
  };
}

/* ───────────────────────────── renewal ───────────────────────────── */

export const RENEWAL_OUTCOMES = ["lost", "elsewhere"] as const;
export type RenewalOutcome = (typeof RENEWAL_OUTCOMES)[number];
export const OUTCOME_LABEL: Record<RenewalOutcome, string> = { lost: "Lost", elsewhere: "Renewed elsewhere" };

export const NotRenewedBody = z.object({
  outcome: z.enum(RENEWAL_OUTCOMES),
  reason: z.string({ required_error: "Say why" }).trim().min(1, "Say why").max(300, "At most 300 characters"),
}).strict();

/** Why this policy cannot be marked as not renewed, or null. */
export function whyNoOutcome(p: { status: string; premiumFrequency: string | null }): string | null {
  if (p.status !== "active" && p.status !== "lapsed") return "Only an active or lapsed policy can be marked as not renewed.";
  if (p.premiumFrequency === "single") return "A single-pay policy has no renewal.";
  return null;
}

const plate = (v: unknown): string => text(v).toUpperCase().replace(/[^A-Z0-9]/g, "");
const DAY = 86_400_000;
const at = (iso: string): number => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);

export type RenewalCandidate = { id: string; policyType: string; dueOn: string | null; details: Record<string, unknown> | null };

/**
 * The policy a new one renews, when nobody said: exactly one of the client's
 * policies of that type (and that vehicle) ended up to 45 days before the new
 * one starts, or ends within 15 days after. A life policy is never renewed by
 * another, and one entered as new business is new.
 */
export function guessRenewed(
  p: { policyType: string; startOn: string | null; details: Record<string, unknown> | null }, others: RenewalCandidate[],
): RenewalCandidate | null {
  if (!p.startOn || segmentOfType(p.policyType) === "life" || /^new$/i.test(text(p.details?.businessType))) return null;
  const start = at(p.startOn), vehicle = plate(p.details?.vehicleRegNo);
  const hits = others.filter((o) => {
    if (!o.dueOn || o.policyType !== p.policyType) return false;
    if (p.policyType === "motor" && (!vehicle || plate(o.details?.vehicleRegNo) !== vehicle)) return false;
    const end = at(o.dueOn);
    return end >= start - 45 * DAY && end <= start + 15 * DAY;
  });
  return hits.length === 1 ? hits[0] : null;
}

const plusDays = (iso: string, days: number): string => new Date(at(iso) + days * DAY).toISOString().slice(0, 10);

/** What belongs to one period of a policy, or to one import of it: a renewal starts without it. */
const PERIOD_KEYS = [
  "policyIssueDate", "periodFrom", "receiptNo", "receiptDate", "taxInvoiceNo", "taxInvoiceDate", "paymentDate", "paymentRef", "paymentDetails", "paymentMode",
  "premiumBreakdown", "grossPremium", "basicPremium", "gstAmount", "odPremium", "tpPremium", "ncbPercent", "idv", "renewalNote", "withUs", "renewable",
  "wcaId", "zohoId",
];

/** The new policy's form for one that is being renewed: the cover and its people carried over, this year's figures left to enter. */
export function renewalDraft(p: {
  policyNumber: string | null; insurer: string; details: Record<string, unknown> | null; maturityDate: string | null; nextPremiumDueDate: string | null; policyTermYears: number | null;
}): { start: string | null; details: Record<string, unknown> } {
  const end = p.maturityDate ?? p.nextPremiumDueDate;
  const details = Object.fromEntries(Object.entries(p.details ?? {}).filter(([k]) => !PERIOD_KEYS.includes(k)));
  return {
    start: end ? plusDays(end, 1) : null,
    details: { ...details, businessType: "renewal", previousInsurer: p.insurer, ...(p.policyNumber ? { previousPolicyNo: p.policyNumber } : {}) },
  };
}

/* ───────────────────────────── files ───────────────────────────── */

export const FILE_KINDS = ["policy", "proposal", "quote", "kyc", "payment", "endorsement", "other"] as const;
export type FileKind = (typeof FILE_KINDS)[number];
export const FILE_KIND_LABEL: Record<FileKind, string> = {
  policy: "Policy copy", proposal: "Proposal form", quote: "Quotation", kyc: "KYC papers", payment: "Payment receipt", endorsement: "Endorsement copy", other: "Other",
};
export const POLICY_FILE_ACCEPT = ".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.xls,.xlsx";
export type PolicyFile = { fileId: string; name: string; url: string; size: number; kind: FileKind; uploadedAt: string; endorsementId?: string };

/** The uploaded files among a policy's documents (older entries are links). */
export const filesOf = (documents: unknown): PolicyFile[] =>
  (Array.isArray(documents) ? (documents as Array<Record<string, unknown>>) : []).filter((d) => !!d?.fileId) as unknown as PolicyFile[];

/** A PATCH's documents with every uploaded file kept: files are added and removed only by their own API. */
export const keepFiles = <T extends { url: string }>(stored: unknown, sent: T[]): Array<T | PolicyFile> =>
  [...sent.filter((d) => !(d as { fileId?: unknown }).fileId), ...filesOf(stored)];
