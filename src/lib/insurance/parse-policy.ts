/**
 * Rule-based insurance-policy parser — NO AI.
 *
 * Fills the New-Policy form when the AI reader is off or cannot read the file,
 * in the same `InsuranceExtraction` shape, so the form's applyDraft() and
 * confidence highlighting keep working unchanged.
 *
 * One rule above all: a blank box is better than a wrong one. A value is taken
 * only when it sits right after its label (or on the next line when the label
 * stands alone) and has the shape of that field. Nothing is picked up from
 * "somewhere near" a word, and one field's value never fills another — this
 * used to put the client's mobile under the agent, a financial year in 80-D and
 * "LIC" (found inside the word "policy") as the insurer.
 */

import { INSURERS } from "./insurers";
import { cleanPolicyNumber, isServiceEmail, isTollFree, toFreq, toIso, toMoney, toYears } from "./extract/validate";
import type { InsuranceExtraction, InsuranceCategory } from "@/lib/ai/assistant";
import { POLICY_TYPES, PREMIUM_FREQUENCIES } from "@/db/schema/insurance";

type PolicyType = (typeof POLICY_TYPES)[number];
type PremiumFrequency = (typeof PREMIUM_FREQUENCIES)[number];

const CATEGORY_BY_POLICY_TYPE: Record<PolicyType, InsuranceCategory> = {
  term: "life", ulip: "life", endowment: "life", money_back: "life", life_other: "life",
  health: "health", critical_illness: "health", group_health: "health",
  personal_accident: "general", travel: "general", home: "general", general_other: "general",
  fire: "general", marine: "general", burglary: "general", workmen_comp: "general",
  group_personal_accident: "general",
  motor: "motor",
};

// ── Reading a value after its label ──────────────────────────────────────────

/**
 * The text right after each place a label appears, in label order then page
 * order: what follows it on the line (past a "(₹)", ":" or "-"), or the next
 * line when the label ends its own.
 */
function after(lines: string[], labels: string[], skip?: RegExp): string[] {
  const out: string[] = [];
  for (const label of labels) {
    const re = new RegExp(`(?<![A-Za-z])(?:${label})(?![A-Za-z])`, "i");
    for (let i = 0; i < lines.length; i++) {
      const m = re.exec(lines[i]);
      if (!m || (skip && skip.test(lines[i]))) continue;
      let rest = lines[i].slice(m.index + m[0].length);
      rest = rest.replace(/^\s*\.?\s*(?:\([^)]{0,30}\))?\s*(?:(?:is|as on)\b)?[\s:\-–=|]*/i, "");
      if (!rest) rest = (lines[i + 1] ?? "").replace(/^[\s:\-–=|]+/, "");
      if (rest) out.push(rest.trim());
    }
  }
  return out;
}

/** The first of those places whose text reads as the field. */
function read<T>(lines: string[], labels: string[], as: (rest: string) => T | null, skip?: RegExp): T | null {
  for (const rest of after(lines, labels, skip)) {
    const value = as(rest);
    if (value !== null && value !== "") return value;
  }
  return null;
}

const DATE_SHAPE = String.raw`\d{1,2}[/.\-]\d{1,2}[/.\-]\d{2,4}|\d{4}-\d{2}-\d{2}|\d{1,2}(?:st|nd|rd|th)?[\s\-/.]+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?[\s\-/.,]*\d{2,4}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:st|nd|rd|th)?[\s,]+\d{4}`;

/** A date that opens the text ("from 00:00 hrs of …" aside). */
const asDate = (s: string) => {
  const m = s.match(new RegExp(String.raw`^(?:(?:from|on)\s+)?(?:\d{1,2}:\d{2}\s*(?:hrs?\.?|hours|am|pm)?\s*(?:of|on)?\s*)?(${DATE_SHAPE})`, "i"));
  return m ? toIso(m[1].trim()) : null;
};

/** Rupees that open the text — never the day of a date, a percentage or a count of years. */
const asMoney = (s: string) => {
  const m = s.match(/^(?:rs\.?|inr|₹|`)?\s*(\d[\d,]*(?:\.\d{1,2})?)\s*(?:\/-)?\s*(lakhs?|lacs?|crores?|cr\b)?/i);
  if (!m) return null;
  if (/^\s*(?:[/\-.]\s*\d|%|years?\b|yrs?\b|months?\b|days?\b)/i.test(s.slice(m[0].length))) return null;
  const n = toMoney(`${m[1]} ${m[2] ?? ""}`);
  return n != null && n >= 100 ? Math.round(n) : null;
};

const asYears = (s: string) => {
  const m = s.match(/^(\d{1,3})(?![\d/.\-:,])\s*(years?|yrs?|months?)?/i);
  return m ? toYears(m[0]) : null;
};

/** A policy number: one token, or the groups of digits some insurers space out. */
const asRef = (s: string) => {
  const m = s.match(/^[A-Za-z0-9][A-Za-z0-9/\-._]{2,}(?:\s\d{2,}[A-Za-z0-9/\-]*)*/);
  return m ? cleanPolicyNumber(m[0].replace(/[.\-_/]+$/, "")) : null;
};

/** Words that are the next column's heading, not somebody's name. */
const NOT_A_NAME = /^(?:name|relation(?:ship)?|details|age|share|date|dob|address|of|the|and|for|is|as|to|no|number|nominee|appointee|with|percentage|gender|proposer|insured|policy|holder|life|assured)$/i;
const NAME_STOP = /\s(?:relationship|relation|nominee|date|pan|proposer|address|dob|age|policy|premium|sum|plan|insurer|gender|mobile|email|phone|nationality|customer|client|uin)\b.*$/i;
const asName = (s: string) => {
  const m = s.match(/^(?:(?:mr|mrs|ms|miss|dr|shri|smt)\.?\s+)?[A-Za-z][A-Za-z .']{1,60}/i);
  if (!m) return null;
  const v = m[0].replace(NAME_STOP, "").replace(/[^A-Za-z]+$/, "").replace(/\s{2,}/g, " ").trim();
  if (v.length < 3 || NOT_A_NAME.test(v.split(" ")[0])) return null;
  return v;
};

// ── Insurer, type, frequency ─────────────────────────────────────────────────

/** Names that are also ordinary words need their company word beside them. */
const AMBIGUOUS = new Set(["Reliance", "Digit", "Shriram", "United India", "National Insurance"]);

/** The insurer named first on the document — a whole word, never part of one. */
function findInsurer(text: string): string | null {
  let best: { name: string; at: number } | null = null;
  for (const name of INSURERS) {
    const tail = AMBIGUOUS.has(name) && name !== "National Insurance" ? String.raw`\s+(?:general|life|nippon|insurance|health|assurance)` : "";
    const m = new RegExp(String.raw`(?<![A-Za-z])${name.replace(/\s+/g, String.raw`\s+`)}${tail}(?![A-Za-z])`, name === "LIC" || name === "Digit" || name === "Acko" ? "" : "i").exec(text);
    if (m && (!best || m.index < best.at || (m.index === best.at && name.length > best.name.length))) best = { name, at: m.index };
  }
  return best?.name ?? null;
}

/**
 * What is insured decides first (a vehicle, a trip, a person's life); words
 * every policy mentions somewhere — "health", "home", "term" — only count when
 * they name the product.
 */
function findPolicyType(text: string, title: string): PolicyType | null {
  const t = text.toLowerCase();
  const head = title.toLowerCase();
  const isLife = /\blife assured\b|\bsum assured\b|\bdeath benefit\b|\bmaturity benefit\b/.test(t);
  if (/\bchassis\b|\bown damage\b|insured['’]?s? declared value|\bidv\b|\btwo wheeler\b|\bprivate car\b|\bmotor (?:insurance|policy)\b/.test(t)) return "motor";
  if (/\btravel (?:insurance|policy)\b|\boverseas travel\b|\btravel\b/.test(head)) return "travel";
  if (isLife) {
    if (/unit[\s-]*linked|\bulip\b/.test(t)) return "ulip";
    if (/money[\s-]*back/.test(head)) return "money_back";
    if (/endowment/.test(head)) return "endowment";
    if (/\bterm\b|pure (?:risk|protection)|protect|raksha/.test(head)) return "term";
    return "life_other";
  }
  if (/griha|householder|home (?:insurance|shield|protect)/.test(t)) return "home";
  if (/standard fire|special perils|sookshma udyam|laghu udyam/.test(t)) return "fire";
  if (/burglary (?:insurance|policy)/.test(t)) return "burglary";
  if (/marine (?:insurance|cargo|policy)/.test(t)) return "marine";
  if (/workm[ae]n['’]?s? compensation|employee['’]?s? compensation/.test(t)) return "workmen_comp";
  if (/group (?:health|mediclaim)/.test(head)) return "group_health";
  if (/group (?:personal )?accident/.test(head)) return "group_personal_accident";
  if (/critical illness/.test(head)) return "critical_illness";
  if (/personal accident/.test(head)) return "personal_accident";
  if (/\bhealth insurance\b|\bmediclaim\b|\bhealth (?:policy|plan)\b|\bfamily floater\b|\bpre[\s-]*existing\b|\broom rent\b/.test(t)) return "health";
  if (/\blife insurance\b/.test(t)) return "life_other";
  return null;
}

/** Only a frequency the document labels — the word "annual" is on every policy. */
function findFrequency(lines: string[]): PremiumFrequency | null {
  const labelled = read(
    lines,
    [String.raw`premium\s*(?:payment\s*|paying\s*)?(?:mode|frequency)`, String.raw`mode\s*of\s*(?:premium\s*)?payment`, String.raw`(?:payment|billing)\s*(?:mode|frequency)`, "frequency", "mode"],
    (s) => toFreq(s.split(/[,|;(]/)[0].slice(0, 25)),
  );
  if (labelled) return labelled;
  const printed = lines.find((l) => /(?<![A-Za-z])single premium (?:policy|plan)(?![A-Za-z])/i.test(l));
  return printed ? "single" : null;
}

// ── The whole document ───────────────────────────────────────────────────────

const AGENT_LINE = /agent|advisor|adviser|intermediary|broker|agency|posp/i;
const INSURER_LINE = /registered office|corporate office|head office|branch office|grievance|helpline|toll[\s-]*free|customer (?:care|service)|call ?cent(?:re|er)|ombudsman|website/i;
const RELATION = /(?<![A-Za-z])(self|spouse|wife|husband|son|daughter|father|mother|brother|sister|grand ?(?:son|daughter|father|mother)|nephew|niece|uncle|aunt)(?![A-Za-z])/i;

export function parseInsurancePolicy(rawText: string, opts: { ocr?: boolean } = {}): InsuranceExtraction {
  const lines = (rawText || "").replace(/\r/g, "").split("\n").map((l) => l.replace(/[ \t ]+/g, " ").trim()).filter(Boolean);
  const text = lines.join("\n");
  const conf: Record<string, number> = {};
  const base = opts.ocr ? 0.45 : 0.65; // OCR text is noisier → lower confidence
  const mark = <T>(key: string, value: T, c = base): T => {
    if (value !== null && value !== undefined && value !== "") conf[key] = c;
    return value;
  };

  const planName = mark("planName", read(lines, [String.raw`plan\s*name`, String.raw`product\s*name`, String.raw`name\s*of\s*(?:the\s*)?(?:plan|product)`, String.raw`plan\s*/\s*product(?:\s*name)?`], (s) => {
    const v = s.split(/\s{2,}|\||;|(?=\b(?:uin|policy|plan type|premium|sum)\b)/i)[0].replace(/[\s:\-–,]+$/, "").trim();
    return v.length >= 3 && v.length <= 60 && /^[A-Za-z]/.test(v) && !/^(details|name|type|code|no\b)/i.test(v) ? v : null;
  }));

  const insurer = mark("insurer", findInsurer(text));
  const policyType = findPolicyType(text, `${planName ?? ""}\n${lines.slice(0, 12).join("\n")}`);
  if (policyType) conf.policyType = base - 0.1;
  const category: InsuranceCategory | null = policyType ? CATEGORY_BY_POLICY_TYPE[policyType] : null;

  const policyNumber = mark("policyNumber", read(
    lines,
    [String.raw`policy\s*(?:/\s*certificate\s*)?(?:no|number|#)`, String.raw`certificate\s*(?:/\s*policy\s*)?(?:no|number)`],
    asRef,
    /previous|expiring|master policy/i,
  ));

  const sumAssured = mark("sumAssured", read(
    lines,
    [String.raw`basic\s*sum\s*assured`, String.raw`sum\s*assured(?:\s*on\s*death)?`, String.raw`total\s*sum\s*insured`, String.raw`(?:base\s*)?sum\s*insured`, String.raw`(?:total\s*)?(?:insured['’]?s?\s*declared\s*value|idv)`],
    asMoney,
    /rider/i,
  ));

  // "Annual premium" is a year's premium; every other label ("instalment",
  // "modal", "premium payable", "total premium"…) is the amount for ONE payment
  // at the policy's mode. They are kept apart: the form shows what is paid each
  // time, and dividing an instalment as if it were annual under-stated it.
  const annualPremium = mark("annualPremium", read(lines, [String.raw`annuali[sz]ed\s*premium`, String.raw`annual\s*premium`, String.raw`yearly\s*premium`], asMoney));
  const installmentPremium = annualPremium == null
    ? mark("annualPremium", read(lines, [String.raw`instal?l?ment\s*premium`, String.raw`modal\s*premium`, String.raw`(?:total\s*)?premium\s*payable`, String.raw`total\s*premium(?:\s*amount)?`, String.raw`premium\s*amount`, String.raw`gross\s*premium`], asMoney, /rider|previous/i))
    : null;

  const premiumFrequency = findFrequency(lines);
  if (premiumFrequency) conf.premiumFrequency = base - 0.05;

  const premiumPayingTermYears = category === "life"
    ? mark("premiumPayingTermYears", read(lines, [String.raw`premium\s*pay(?:ing|ment)\s*term`, "ppt"], asYears))
    : null;
  const policyTermYears = mark("policyTermYears", read(lines, [String.raw`policy\s*term`, String.raw`term\s*of\s*(?:the\s*)?policy`], asYears));

  // "Period of insurance: From 05/03/2024 To 04/03/2025" states both ends.
  const periodAt = lines.findIndex((l) => /period of (?:insurance|cover)|policy period/i.test(l));
  const period = periodAt < 0 ? [] : [...`${lines[periodAt]} ${lines[periodAt + 1] ?? ""}`.matchAll(new RegExp(DATE_SHAPE, "gi"))].map((m) => toIso(m[0].trim())).filter(Boolean) as string[];

  const policyStartDate = mark("policyStartDate", read(
    lines,
    [String.raw`(?:risk\s*)?commencement\s*date`, String.raw`date\s*of\s*commencement(?:\s*of\s*(?:risk|policy))?`, String.raw`risk\s*commencement`, String.raw`(?:policy|risk)\s*(?:start|inception)\s*date`],
    asDate,
    /previous|first policy/i,
  ) ?? period[0] ?? null);
  const issueDate = read(lines, [String.raw`policy\s*issu(?:e|ance)\s*date`, String.raw`date\s*of\s*issu(?:e|ance)`], asDate);
  let maturityDate = read(
    lines,
    [String.raw`date\s*of\s*maturity`, String.raw`maturity\s*date`, String.raw`(?:policy\s*)?(?:expiry|end)\s*date`, String.raw`date\s*of\s*expiry`],
    asDate,
    /previous/i,
  ) ?? (category === "life" ? null : period[1] ?? null);
  if (maturityDate && policyStartDate && maturityDate <= policyStartDate) maturityDate = null;
  mark("maturityDate", maturityDate);
  const nextPremiumDueDate = mark("nextPremiumDueDate", read(
    lines,
    [String.raw`next\s*premium\s*due(?:\s*date)?`, String.raw`premium\s*due\s*date`, String.raw`next\s*due\s*date`, String.raw`due\s*date\s*of\s*(?:next\s*)?premium`, String.raw`renewal\s*(?:due\s*)?date`],
    asDate,
  ));

  const nomineeName = mark("nomineeName", read(lines, [String.raw`name\s*of\s*(?:the\s*)?nominee`, String.raw`nominee['’]?s?\s*name`, "nominee"], asName));
  // Only a real relation word, and only beside the nominee.
  const nomineeRelation = mark("nomineeRelation", nomineeName
    ? read(lines, [String.raw`nominee['’]?s?\s*relation(?:ship)?`, String.raw`relation(?:ship)?\s*(?:of|with)\s*(?:the\s*)?nominee`, String.raw`relation(?:ship)?(?:\s*(?:to|with)\s*(?:the\s*)?(?:life\s*assured|proposer|policy\s*holder|insured))?`, "nominee"], (s) => s.slice(0, 80).match(RELATION)?.[1] ?? null)
    : null);

  const proposerName = read(lines, [String.raw`proposer['’]?s?\s*name`, String.raw`name\s*of\s*(?:the\s*)?proposer`], asName);
  const proposerPan = read(lines, [String.raw`(?:proposer['’]?s?\s*)?pan(?:\s*(?:no|number|card))?`], (s) => s.match(/^([A-Z]{5}[0-9]{4}[A-Z])(?![A-Z0-9])/)?.[1] ?? null, /insurer|company|gstin|agent/i);

  // ── Extended fields → details JSONB (policyholder, agency, receipt, 80-D, vehicle) ──
  const extra: Record<string, unknown> = {};
  const put = (k: string, v: unknown) => {
    if (v !== null && v !== undefined && v !== "") {
      extra[k] = v;
      conf[k] = base - 0.15;
    }
  };

  put("holderName", read(lines, [String.raw`policy\s*holder['’]?s?\s*name`, String.raw`name\s*of\s*(?:the\s*)?(?:policy\s*holder|proposer|insured|life\s*assured)`, String.raw`(?:insured|life\s*assured)['’]?s?\s*name`, String.raw`proposer['’]?s?\s*name`], asName));

  // The customer's contacts and the agent's are told apart by the line they are
  // on; the insurer's helpline and mailbox belong to neither.
  const own = lines.filter((l) => !AGENT_LINE.test(l) && !INSURER_LINE.test(l));
  const theirs = lines.filter((l) => AGENT_LINE.test(l) && !INSURER_LINE.test(l));
  const asEmail = (s: string) => {
    const e = s.match(/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/)?.[0];
    return e && !isServiceEmail(e) ? e.toLowerCase() : null;
  };
  const asMobile = (s: string) => {
    const m = s.match(/^(?:\+?91[\s-]?|0)?([6-9]\d{9})(?!\d)/);
    return m && !isTollFree(m[1]) ? m[1] : null;
  };
  const EMAIL_LABEL = [String.raw`e-?mail(?:\s*(?:id|address))?`];
  const PHONE_LABEL = [String.raw`mobile(?:\s*(?:number|no))?`, String.raw`(?:phone|contact|telephone)(?:\s*(?:number|no))?`];
  put("email", read(own, EMAIL_LABEL, asEmail));
  put("mobile", read(own, PHONE_LABEL, asMobile));
  put("agencyEmail", read(theirs, EMAIL_LABEL, asEmail));
  put("agencyContact", read(theirs, PHONE_LABEL, asMobile));
  put("agencyCode", read(lines, [String.raw`(?:agent|agency|advisor|intermediary|broker)['’]?s?\s*code`], (s) => s.match(/^[A-Za-z0-9/\-]*\d[A-Za-z0-9/\-]*/)?.[0] ?? null));
  put("agencyName", read(lines, [String.raw`(?:agent|agency|advisor|intermediary|broker)['’]?s?\s*name`, String.raw`name\s*of\s*(?:the\s*)?(?:agent|advisor|intermediary|broker)`], asName));

  put("customerId", read(lines, [String.raw`(?:customer|client)\s*(?:id|no|number|code)`, String.raw`premium\s*payer\s*id`], (s) => s.match(/^[A-Z0-9\-]*\d[A-Z0-9\-]{3,}/i)?.[0] ?? null));
  put("uin", read(lines, ["uin"], (s) => s.match(/^[A-Z0-9]{10,}/i)?.[0] ?? null));

  const address = read(own, [String.raw`(?:communication|correspondence|mailing|residential|permanent)\s*address`, String.raw`(?:proposer|insured|policy\s*holder)['’]?s?\s*address`, "address"], (s) =>
    s.length >= 8 && /[A-Za-z]{3}/.test(s) && !/@|^(?:of|and|for|the)\b/i.test(s) ? s.slice(0, 200) : null,
    /e-?mail|office|branch/i);
  put("addressLine1", address);
  const place = (s: string) => s.match(/^[A-Za-z][A-Za-z .]{2,30}/)?.[0].replace(NAME_STOP, "").replace(/\s*\b(?:state|pin|pincode|country|code)\b.*$/i, "").trim() || null;
  put("city", read(own, ["city"], place));
  put("state", read(own, ["state"], place, /statement|state of/i));
  put("postalCode", read(own, [String.raw`pin\s*code`, "pincode", String.raw`post(?:al)?\s*code`, "pin"], (s) => s.match(/^([1-9]\d{5})(?!\d)/)?.[1] ?? null));
  if (address) put("country", "India");

  put("policyIssueDate", issueDate);
  put("receiptNo", read(lines, [String.raw`receipt\s*(?:number|no)`], (s) => s.match(/^[A-Z0-9/\-]*\d[A-Z0-9/\-]{3,}/i)?.[0] ?? null));
  put("receiptDate", read(lines, [String.raw`receipt\s*date`], asDate));
  put("grossPremium", read(lines, [String.raw`gross\s*premium`, String.raw`total\s*(?:premium\s*)?(?:payable|including\s*(?:gst|tax(?:es)?))`, String.raw`total\s*invoice\s*value`], asMoney));
  put("financialYear", text.match(/financial\s*year\s*[:\-]?\s*(20\d{2}\s*[-/]\s*\d{2,4})/i)?.[1]?.replace(/\s/g, "") ?? null);
  // 80-D: an amount written as money beside "80D" — never the year printed near it.
  put("eightyDAmount", toMoney(text.match(/80[\s-]?d(?![a-z0-9])[^\n]{0,60}?(?:rs\.?|₹|inr)\s*(\d[\d,]*)/i)?.[1] ?? null));

  if (category === "motor") {
    put("vehicleRegNo", read(lines, [String.raw`(?:vehicle\s*)?reg(?:istration|n)?\.?\s*(?:no|number|mark)`, String.raw`vehicle\s*(?:no|number)`], (s) =>
      s.match(/^[A-Z]{2}[\s-]?\d{1,2}[\s-]?[A-Z]{0,3}[\s-]?\d{4}(?!\d)/i)?.[0].replace(/[\s-]/g, "").toUpperCase() ?? null));
    const vehicleRef = (s: string) => s.match(/^[A-Z0-9\-]*\d[A-Z0-9\-]{3,}/i)?.[0] ?? null;
    put("engineNo", read(lines, [String.raw`engine\s*(?:no|number)`], vehicleRef));
    put("chassisNo", read(lines, [String.raw`chassis\s*(?:no|number)`], vehicleRef));
    put("ncbPercent", read(lines, ["ncb", String.raw`no\s*claim\s*bonus`], (s) => s.match(/^(\d{1,2})\s*%/)?.[1] ?? null));
  }

  // Best-effort insured-members table → details.insuredMembers[]. Conservative:
  // only emits a row when it sees Name + Customer-ID + Gender + Relation in
  // sequence (common floater layout). DOB/Age are often line-wrapped in the text
  // layer, so they're left for the RM to confirm in the form's editable table.
  const members: Array<Record<string, string>> = [];
  const seen = new Set<string>();
  const flat = lines.join(" ");
  const memberRe =
    /([A-Z][A-Za-z][A-Za-z .]{2,38}?)\s+((?:PI\d{6,9}|\d{7,8}))\b[\s\S]{0,60}?\b(Male|Female)\b[\s\S]{0,60}?\b(Self|Spouse|Son|Daughter|Father|Mother|Wife|Husband|Brother|Sister)\b/gi;
  let mm: RegExpExecArray | null;
  while ((mm = memberRe.exec(flat)) && members.length < 20) {
    const name = asName(mm[1]);
    const cid = mm[2];
    if (!name || seen.has(cid)) continue;
    seen.add(cid);
    members.push({ name, customerId: cid, gender: mm[3], relation: mm[4] });
  }
  if (members.length) {
    extra.insuredMembers = members;
    conf.insuredMembers = base - 0.2;
  }

  // ── confidence + warnings ────────────────────────────────────────────────
  const confVals = Object.values(conf);
  const overallConfidence = confVals.length ? Number((confVals.reduce((a, b) => a + b, 0) / confVals.length).toFixed(2)) : 0;
  const filled = confVals.length;

  const warnings: string[] = [];
  if (opts.ocr) warnings.push("Read via OCR (image) — please double-check every field.");
  if (filled === 0) warnings.push("No recognisable policy fields were found — this layout may need manual entry.");
  else if (filled < 4) warnings.push(`Only ${filled} field(s) detected — please fill the rest manually.`);

  return {
    insurer,
    planName,
    policyNumber,
    policyType,
    category,
    sumAssured,
    annualPremium,
    installmentPremium,
    premiumFrequency,
    premiumPayingTermYears,
    policyTermYears,
    policyStartDate,
    maturityDate,
    nextPremiumDueDate,
    livesCovered: null,
    nomineeName,
    nomineeRelation,
    businessType: null,
    proposerName,
    proposerPan,
    details: extra,
    fieldConfidence: conf,
    overallConfidence,
    warnings,
  };
}
