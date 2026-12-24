/**
 * Step 7 (final): map the sanitized, entity-separated StructuredExtraction onto
 * the form's existing `InsuranceExtraction` draft shape — so the redesigned
 * pipeline is a drop-in replacement that the current new-policy form consumes
 * unchanged. Auto-fill confidence is carried through per field.
 *
 * Auto-fill policy (matches the spec):
 *   conf ≥ 0.90 → trusted auto-fill
 *   0.70–0.89   → filled but flagged for review (low fieldConfidence)
 *   < 0.70      → already dropped to null upstream (never guessed)
 */

import type { InsuranceExtraction, InsuranceCategory } from "@/lib/ai/assistant";
import { POLICY_TYPES, PREMIUM_FREQUENCIES } from "@/db/schema";
import { paymentsPerYear } from "@/lib/insurance/premium";
import type { Field, StructuredExtraction, TableRow } from "./types";
import { toFreq, toIso, toMoney } from "./validate";

export { toFreq };

const v = <T>(f?: Field<T>): T | null => (f && f.value != null ? f.value : null);

type PolicyType = (typeof POLICY_TYPES)[number];

/**
 * The first rule that matches wins, so the order matters: what is insured
 * (a car, a house, a person's health) is read BEFORE words like "term" or
 * "protect", which insurers put in any product name — a "long term" two-wheeler
 * policy was filed as Term Life, and so was the home policy "Griha Raksha".
 */
const TYPE_RULES: Array<[RegExp, PolicyType]> = [
  [/critical illness|dread disease/, "critical_illness"],
  [/group (?:personal )?accident|\bgpa\b/, "group_personal_accident"],
  [/group (?:health|medi)|group mediclaim|\bghi\b|\bgmc\b/, "group_health"],
  [/\bulip\b|unit linked/, "ulip"],
  [/money back/, "money_back"],
  [/motor|vehicle|\bcar\b|two wheeler|bike|third party|own damage|goods carrying/, "motor"],
  [/travel|overseas trip/, "travel"],
  [/workm[ae]n|employee s? ?compensation/, "workmen_comp"],
  [/marine|cargo|transit/, "marine"],
  [/burglary|theft/, "burglary"],
  [/\bhome\b|householder|griha|dwelling/, "home"],
  [/\bfire\b|special perils|sookshma|laghu udyam|property/, "fire"],
  [/personal accident|accidental/, "personal_accident"],
  [/health|mediclaim|hospital|arogya|medicare|family floater|senior citizen/, "health"],
  [/endowment|savings|guaranteed (?:income|return)/, "endowment"],
  [/^term\b|\bterm (?:life|insurance|assurance|plan|cover)\b|pure (?:risk|protection)|(?<!long )(?<!short )\bterm$/, "term"],
  [/whole life/, "life_other"],
];

/** The types a document of one kind can be; anything else was a mis-read. */
const KIND_TYPES: Partial<Record<string, PolicyType[]>> = {
  life: ["term", "ulip", "endowment", "money_back", "life_other"],
  health: ["health", "critical_illness", "group_health", "personal_accident", "group_personal_accident"],
  motor: ["motor"],
  travel: ["travel"],
};

const fromWords = (s: string | null): PolicyType | null => {
  const norm = (s ?? "").toLowerCase().replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();
  if (!norm) return null;
  const exact = (POLICY_TYPES as readonly string[]).find((t) => t.replace(/_/g, " ") === norm);
  if (exact) return exact as PolicyType;
  return TYPE_RULES.find(([re]) => re.test(norm))?.[1] ?? null;
};

/**
 * Map the reader's policy type onto our enum, using the plan name when the type
 * says nothing, and never leaving the document's own kind (a life document is
 * never filed as motor because of a word). Exported for the tests.
 */
export function toPolicyType(s: string | null, kind: string, planName: string | null = null): PolicyType | null {
  const allowed = KIND_TYPES[kind];
  const fits = (t: PolicyType | null) => (t && (!allowed || allowed.includes(t)) ? t : null);
  const found = fits(fromWords(s)) ?? fits(fromWords(planName));
  if (found) return found;
  // "Protect" / "Raksha" names a term plan only once the document is known to be a life one.
  if (kind === "life") return /protect|raksha|suraksha|\bterm\b/i.test(`${s ?? ""} ${planName ?? ""}`) ? "term" : "life_other";
  const byKind: Record<string, PolicyType> = { health: "health", motor: "motor", travel: "travel" };
  return byKind[kind] ?? null;
}

function toBiz(s: string | null): "new" | "renewal" | "portability" | null {
  if (!s) return null;
  const n = s.toLowerCase();
  return /renew/.test(n) ? "renewal" : /port/.test(n) ? "portability" : /new|fresh/.test(n) ? "new" : null;
}

const HEALTH_TYPES = ["health", "critical_illness", "group_health"];
const PROPERTY_TYPES = ["home", "fire", "burglary"];
const COVER_KEYS: Array<{ types: string[]; text?: string[]; money?: string[]; number?: string[]; date?: string[] }> = [
  {
    types: ["motor"],
    text: ["vehicleRegNo", "makeModel", "variant", "rtoLocation", "engineNo", "chassisNo", "financier", "previousInsurer", "previousPolicyNo"],
    money: ["odPremium", "tpPremium"],
    number: ["manufacturingYear", "cubicCapacity", "seatingCapacity", "ncbPercent"],
  },
  { types: ["travel"], text: ["destination"], date: ["tripStart", "tripEnd"] },
  { types: PROPERTY_TYPES, text: ["propertyAddress", "financier"], money: ["buildingValue", "contentsValue"] },
  { types: HEALTH_TYPES, money: ["roomRentCapInr"], number: ["coPayPercent", "preExistingWaitingMonths"] },
];
const ADD_ONS = ["zero_dep", "engine_protect", "rsa", "ncb_protect", "consumables", "return_to_invoice", "key_replacement", "tyre_protect"];

/** One of the form's dropdown values, or nothing — a dropdown given another word shows blank. */
const option = (v: string | undefined, rules: Array<[RegExp, string]>): string | null =>
  v ? rules.find(([re]) => re.test(v.toLowerCase()))?.[1] ?? null : null;
const yes = (v: string | undefined) => (v == null ? null : /^(yes|true|y|1|covered|opted)$/i.test(v.trim()) ? true : /^(no|false|n|0)$/i.test(v.trim()) ? false : null);

/** The details only this kind of policy has, under the names the form reads. */
function coverDetails(cover: StructuredExtraction["cover"], type: PolicyType | null): Record<string, unknown> {
  const raw: Record<string, string> = {};
  for (const [k, f] of Object.entries(cover ?? {})) if (f?.value != null) raw[k] = String(f.value);
  const out: Record<string, unknown> = {};
  if (!type) return out;
  for (const group of COVER_KEYS.filter((g) => g.types.includes(type))) {
    for (const k of group.text ?? []) if (raw[k]) out[k] = raw[k];
    for (const k of group.money ?? []) if (raw[k] && toMoney(raw[k]) != null) out[k] = String(toMoney(raw[k]));
    for (const k of group.number ?? []) {
      const n = raw[k]?.replace(/,/g, "").match(/\d+(?:\.\d+)?/)?.[0];
      if (n) out[k] = n;
    }
    for (const k of group.date ?? []) if (raw[k] && toIso(raw[k])) out[k] = toIso(raw[k]);
  }
  if (type === "motor") {
    out.fuelType = option(raw.fuelType, [[/hybrid/, "hybrid"], [/electric|\bev\b|battery/, "electric"], [/cng|lpg/, "cng"], [/diesel/, "diesel"], [/petrol/, "petrol"]]);
    out.coverType = option(raw.coverType, [[/comprehensive|package|bundled/, "comprehensive"], [/third|\btp\b|liability/, "third_party"], [/own|\bod\b/, "od_only"]]);
    out.paOwnerDriver = yes(raw.paOwnerDriver);
    const addOns = (raw.addOns ?? "").toLowerCase().split(/[,;]+/).map((a) => a.trim().replace(/[\s-]+/g, "_")).filter((a) => ADD_ONS.includes(a));
    if (addOns.length) out.addOns = addOns;
  }
  if (type === "travel") out.tripType = option(raw.tripType, [[/student/, "student"], [/multi|annual/, "multi"], [/single/, "single"]]);
  if (PROPERTY_TYPES.includes(type)) {
    out.propertyType = option(raw.propertyType, [[/flat|apartment/, "flat"], [/factory|godown|warehouse/, "factory"], [/shop|office/, "shop"], [/house|bungalow|villa/, "independent_house"], [/other/, "other"]]);
  }
  if (HEALTH_TYPES.includes(type)) out.familyFloater = yes(raw.familyFloater);
  return out;
}

const mapRows = (rows: TableRow[], map: Record<string, string>): TableRow[] =>
  rows.map((r) => {
    const out: TableRow = {};
    for (const [from, to] of Object.entries(map)) out[to] = (r[from] ?? null) as string | null;
    return out;
  });

export function structuredToDraft(x: StructuredExtraction): InsuranceExtraction {
  const p = x.policy, ph = x.policyholder, pr = x.proposer, ag = x.agency, rc = x.receipt, ps = x.premiumSummary;
  const policyType = toPolicyType(v(p.policyType), x.documentKind, v(p.planName));
  // The reader's nominee table, or its single nominee as a table of one.
  const oneNominee: TableRow[] = v(x.nominee.name)
    ? [{ name: v(x.nominee.name), relation: v(x.nominee.relation), share: v(x.nominee.sharePercent) == null ? null : String(v(x.nominee.sharePercent)) }]
    : [];
  const nomineeRows: TableRow[] = x.nominees?.length ? x.nominees : oneNominee;
  const category: InsuranceCategory | null =
    x.documentKind === "life" ? "life" : x.documentKind === "health" ? "health" : x.documentKind === "motor" ? "motor" : ["travel", "general", "policy_schedule"].includes(x.documentKind) ? "general" : null;

  const details: Record<string, unknown> = {
    // Policyholder
    holderName: v(ph.name), customerId: v(ph.customerId), uin: v(ph.uin),
    email: v(ph.email), mobile: v(ph.mobile),
    addressLine1: v(ph.address), city: v(ph.city), state: v(ph.state), postalCode: v(ph.postalCode), country: v(ph.country) ?? (v(ph.address) ? "India" : null),
    policyIssueDate: v(p.issueDate),
    // Proposer
    proposerStatus: v(pr.status), proposerCustomerId: v(pr.customerId), proposerPhone: v(pr.phone), proposerEmail: v(pr.email),
    proposerAddressLine1: v(pr.address), proposerCity: v(pr.city), proposerState: v(pr.state), proposerPostalCode: v(pr.postalCode), proposerCountry: v(pr.country),
    proposerRemarks: v(pr.remarks),
    // Agency / agent (emit both legacy + new keys so whichever the form reads is filled)
    agencyCode: v(ag.agencyCode), agencyName: v(ag.agencyName), agentName: v(ag.agentName),
    agencyEmail: v(ag.agentEmail), agentEmail: v(ag.agentEmail), agencyContact: v(ag.agentPhone), agentPhone: v(ag.agentPhone),
    // Receipt
    receiptNo: v(rc.receiptNumber), receiptDate: v(rc.receiptDate), businessChannel: v(rc.businessChannel),
    taxInvoiceNo: v(rc.taxInvoiceNumber), taxInvoiceDate: v(rc.taxInvoiceDate), gstin: v(rc.gstin), receiptPan: v(rc.pan),
    paymentDetails: v(rc.paymentDetails),
    // Premium summary + commission
    financialYear: v(ps.financialYear), eightyDAmount: v(ps.eightyDAmount), grossPremium: v(ps.grossPremium),
    commission: v(p.commission), nomineeSharePercent: v(x.nominee.sharePercent),
    ...coverDetails(x.cover, policyType),
    nominees: nomineeRows
      .filter((n) => n.name)
      .map((n, _, all) => ({ name: n.name ?? "", relation: n.relation ?? "", share: n.share ?? (all.length === 1 ? "100" : ""), dob: n.dob ?? "", email: n.email ?? "" })),
    riders: mapRows(x.riders ?? [], { name: "name", sumAssured: "sumAssured", premium: "premium", termYears: "termYears" }),
    // Tables — mapped to the form's expected row-key names
    insuredMembers: mapRows(x.insuredMembers, { name: "name", customerId: "customerId", plan: "planOpted", subPlan: "subPlanOpted", gender: "gender", dob: "dob", age: "age", relation: "relation", firstInceptionDate: "firstInceptionDate", insuredAddress: "insuredAddress", nomineeRelation: "nominee" }),
    sumInsuredCovers: mapRows(x.sumInsured, { member: "memberName", cover: "cover", sumInsured: "sumInsured", cb: "cb", cbAmount: "cbAmount", limit: "limit", notes: "notes" }),
    // Optional covers is a member-row × dynamic-cover-column matrix — pass the
    // rows through as-is (already cleaned) so the per-cover keys survive.
    optionalCovers: (x.optionalCovers ?? []) as TableRow[],
    premiumBreakdown: mapRows(x.premiumDetails, { description: "description", amount: "amount" }),
    exclusions: mapRows(x.exclusions, { member: "memberName", exclusion: "exclusion" }),
  };
  // Drop what the document did not say — a null, or an EMPTY table. An empty
  // table used to replace what was on the form, wiping the "Self" life assured.
  for (const k of Object.keys(details)) {
    const value = details[k];
    if (value == null || (Array.isArray(value) && value.length === 0)) delete details[k];
  }

  // Dates and figures that cannot both be right are not filled silently.
  const start = v(p.policyStartDate);
  const dateWarnings: string[] = [];
  let maturity = v(p.maturityDate);
  let renewal = v(p.renewalDate);
  if (start && maturity && maturity <= start) {
    maturity = null;
    dateWarnings.push("The expiry date read from the document was not after the start date, so it was left blank — check both.");
  }
  if (start && renewal && renewal <= start) renewal = null;

  // Per-field confidence for the form's review highlighting.
  const fc: Record<string, number> = {};
  const put = (key: string, f?: Field<any>) => { if (f && f.value != null) fc[key] = f.confidence; };
  put("insurer", p.insurer); put("planName", p.planName); put("policyNumber", p.policyNumber);
  put("sumAssured", p.sumAssured); put("annualPremium", p.annualPremium ?? p.installmentPremium); put("policyStartDate", p.policyStartDate);
  if (maturity) put("maturityDate", p.maturityDate);
  if (renewal) put("nextPremiumDueDate", p.renewalDate);
  put("holderName", ph.name); put("email", ph.email); put("mobile", ph.mobile); put("addressLine1", ph.address);
  put("proposerName", pr.name); put("proposerPan", pr.pan); put("proposerEmail", pr.email); put("proposerPhone", pr.phone);
  put("agencyEmail", ag.agentEmail); put("agencyContact", ag.agentPhone); put("gstin", rc.gstin); put("nomineeName", x.nominee.name);

  // The figure printed for one payment and the year's figure must agree; when
  // they do not, say so rather than fill one silently.
  const freq = toFreq(v(p.premiumFrequency));
  const inst = v(p.installmentPremium), annual = v(p.annualPremium);
  const premiumWarnings: string[] = [];
  if (inst != null && annual != null && freq) {
    const expected = inst * paymentsPerYear(freq);
    if (Math.abs(expected - annual) / Math.max(annual, 1) > 0.03) {
      premiumWarnings.push(
        `Premium: the document shows ₹${inst} per payment (${freq.replace("_", "-")}) and ₹${annual} for a year, which do not match — check the premium before saving.`,
      );
    }
  }
  if (inst == null && annual != null && !freq) {
    premiumWarnings.push("Premium frequency was not found on the document — set it so the premium reads correctly.");
  }

  const sum = v(p.sumAssured);
  if (sum != null && (inst ?? annual) != null && Number(inst ?? annual) >= Number(sum)) {
    premiumWarnings.push("The premium read is not less than the sum insured — check both figures against the policy.");
  }

  return {
    insurer: v(p.insurer), planName: v(p.planName), policyNumber: v(p.policyNumber),
    policyType, category,
    sumAssured: v(p.sumAssured), annualPremium: v(p.annualPremium), installmentPremium: v(p.installmentPremium),
    premiumFrequency: toFreq(v(p.premiumFrequency)),
    premiumPayingTermYears: category === "life" ? v(p.premiumPayingTermYears) : null, policyTermYears: v(p.policyTermYears),
    policyStartDate: start, maturityDate: maturity, nextPremiumDueDate: renewal,
    livesCovered: x.insuredMembers.length || null,
    nomineeName: v(x.nominee.name), nomineeRelation: v(x.nominee.relation),
    businessType: toBiz(v(p.businessType)),
    proposerName: v(pr.name), proposerPan: v(pr.pan),
    details,
    fieldConfidence: fc,
    overallConfidence: x.overallConfidence,
    warnings: [...x.warnings, ...dateWarnings, ...premiumWarnings],
  };
}
