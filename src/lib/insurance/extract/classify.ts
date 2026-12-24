/**
 * Steps 4-6: classification. The model reads the document NATIVELY (multimodal,
 * no OCR loss) AND receives the regex candidate lists, then ASSIGNS each value
 * to the correct entity — policy / policyholder / proposer / nominee / agent /
 * agency / receipt — keeping them strictly separate, extracts the dynamic
 * tables independently, and returns value+confidence+source+page per field.
 *
 * It classifies; it does not invent. For emails/phones/PAN/GST/PIN/dates the
 * allowed values are exactly the candidates passed in.
 */

import { aiMessagesClient } from "@/lib/ai/provider";
import type { Candidates, StructuredExtraction } from "./types";

const FIELD = `{ "value": <string|number|null>, "confidence": <0..1>, "source": <string label where you found it, or null>, "page": <1-based page number or null> }`;

function candidateBlock(c: Candidates): string {
  const fmt = (a: { value: string; page: number }[]) =>
    a.length ? a.map((x) => `${x.value} (p${x.page})`).join("; ") : "(none found)";
  return [
    `EMAILS: ${fmt(c.emails)}`,
    `PHONES: ${fmt(c.phones)}`,
    `PANs: ${fmt(c.pans)}`,
    `GSTINs: ${fmt(c.gstins)}`,
    `UINs: ${fmt(c.uins)}`,
    `PIN CODES: ${fmt(c.pinCodes)}`,
    `POLICY NUMBERS (label-anchored): ${fmt(c.policyNumbers)}`,
    `CUSTOMER IDS (label-anchored): ${fmt(c.customerIds)}`,
    `DATES: ${fmt(c.dates)}`,
    `AMOUNTS: ${fmt(c.amounts)}`,
  ].join("\n");
}

const SYSTEM = `You are a precise insurance-document understanding engine for an Indian MFD's CRM.
You are given an insurance document (Life / Health / Motor / Travel / Policy Schedule) NATIVELY, plus
lists of CANDIDATE values that were already extracted from it by regex. Your job is to CLASSIFY — assign
each value to the correct entity. The DOCUMENT is the authority: the candidate lists are a help and can miss
values (a scanned page, a date written in words). Copy what the document prints for that entity; never invent,
never work a value out, and never take a value from one field to fill another. When the document does not
print something, its value is null — not "N/A", not "-", not 0.

ENTITY SEPARATION — these are different parties; NEVER copy a value from one to another:
- policyholder / insured: the customer who owns the policy.
- proposer: the person who bought it (often the same as the holder; fill proposer only when it differs or is its own labelled block).
- nominee: the beneficiary.
- agent / agency: the intermediary/advisor and their firm.
- receipt: payment/tax-invoice details.
- insurer: the insurance COMPANY (its branch/corporate/grievance contacts are NOT the customer's).

DISAMBIGUATION RULES (critical — these are the mistakes to avoid):
- Customer email = the email in the policyholder/proposer block. The AGENT email sits under "Agent / Advisor / Intermediary".
  IGNORE and never assign support@/care@/noreply@/grievance@/info@/customerservice@ style addresses to any person.
- Customer mobile = the 10-digit number in the holder/proposer block. A 1800/1860 toll-free or "customer care"/"helpline"
  number is the INSURER's — never the customer's phone.
- Customer address = the "Address / Communication Address / Correspondence Address" of the holder. A
  "Branch / Registered Office / Corporate Office" address belongs to the insurer — ignore it.
- PAN: the proposer's PAN sits by their name; a PAN embedded in a GSTIN is the insurer/agency's — do not use it as the proposer PAN.
- Policy number: prefer the value next to "Policy No / Certificate No"; copy it EXACTLY as printed (keep its "/", "-", "." and single spaces); reject anything with stray OCR symbols.

THE POLICY — what each field means:
- insurer: the insurance company's name (not a bank, broker or agency).
- planName: the product / plan name as printed (e.g. "Click 2 Protect Life"), not the insurer's name or a section heading.
- policyType: EXACTLY one of term | ulip | endowment | money_back | life_other | health | critical_illness | personal_accident |
  motor | travel | home | fire | marine | burglary | workmen_comp | group_personal_accident | group_health | general_other.
  Decide it from what the policy IS, not from a word in its name: a life policy with a critical-illness rider is still the life
  type; a "long term" two-wheeler policy is motor; a home policy named "Griha Raksha" is home.
- businessType: new | renewal | portability, only when the document says so.
- sumAssured: life → the basic sum assured (not a rider's, not the maturity benefit); health → the policy's sum insured;
  motor → the IDV (total IDV when parts are listed); other general policies → the total sum insured.

PREMIUM — the most commonly mis-read block, read it carefully:
- installmentPremium = the amount paid ONE TIME, at the document's own frequency, exactly as printed ("Premium ₹2,500 Quarterly" → 2500). Use the BASE premium (before GST / cess / stamp duty); if only a total including taxes is printed, use it and say so in warnings. Put the tax-inclusive total in premiumSummary.grossPremium when both are printed.
- annualPremium = the premium for a WHOLE YEAR (installmentPremium × payments per year). If the document prints an annual figure use it; if it prints only the instalment, leave annualPremium null — do NOT compute or guess it.
- premiumFrequency is exactly one of: single | annual | semi_annual | quarterly | monthly ("half-yearly" / "semi-annual" → semi_annual; "yearly" / "per annum" → annual; "single premium" / "one-time" → single). Null when the document does not state it.
- Never use the sum assured, a cover amount, a maturity benefit or a GST amount as a premium.

TERMS & DATES:
- policyTermYears is the total policy term; premiumPayingTermYears is how long premiums are paid — they are different numbers on many plans (e.g. term 30, paying term 10). Do not copy one into the other.
- Dates are yyyy-mm-dd. A date printed dd/mm/yyyy is day first (Indian format). policyStartDate is the date of commencement of risk / start of the period of insurance; issueDate is the date the policy was issued. Never put the issue, proposal, receipt or print date in policyStartDate when a start date is printed.
- maturityDate is the date the COVER ENDS: a life policy's maturity date; for health, motor, travel, home and every other general policy, the END ("to") date of the period of insurance / expiry date.
- renewalDate is only the next premium due date or the renewal due date the document prints.

COVER — details only one kind of policy has. In "cover", include ONLY the keys this document prints (omit the rest):
- motor: vehicleRegNo, makeModel, variant, fuelType (petrol|diesel|cng|electric|hybrid), manufacturingYear, rtoLocation, engineNo,
  chassisNo, cubicCapacity, seatingCapacity, coverType (comprehensive|third_party|od_only), ncbPercent (number), odPremium, tpPremium,
  financier, previousInsurer, previousPolicyNo, paOwnerDriver ("yes" when the PA owner-driver cover is taken),
  addOns (comma-separated, only from: zero_dep, engine_protect, rsa, ncb_protect, consumables, return_to_invoice, key_replacement, tyre_protect)
- travel: destination, tripStart, tripEnd, tripType (single|multi|student)
- home / fire / burglary: propertyType (flat|independent_house|shop|factory|other), buildingValue, contentsValue, propertyAddress, financier
- health: roomRentCapInr (rupees), coPayPercent, preExistingWaitingMonths, familyFloater ("yes" for a floater, "no" for individual sums)

TABLES — extract each INDEPENDENTLY, one object per row, copy values EXACTLY as printed, never merge rows or columns.
Each table cell is a PLAIN STRING (e.g. "John Doe"), NOT a {value,confidence,...} object — the confidence object format applies ONLY to the scalar entity fields below, never to table cells:
- insuredMembers is every person the cover is on: for a life policy the Life Assured; for health / travel / accident each insured person.
- nominees: [{ name, relation (to the life assured / policyholder), share (number), dob (yyyy-mm-dd) }] — one row per nominee named. Put the first one in "nominee" too.
- riders (life policies): [{ name, sumAssured, premium, termYears }]
- insuredMembers: [{ name, customerId, plan, subPlan, gender, dob (yyyy-mm-dd), age, relation, firstInceptionDate (yyyy-mm-dd, the member's first/original policy inception date), insuredAddress, nomineeRelation }]
- sumInsured: emit ONE ROW PER INSURED MEMBER (not one combined row): [{ member, cover, sumInsured, cb (cumulative bonus % or units), cbAmount (cumulative-bonus amount in ₹), limit, notes }]
- optionalCovers: a MATRIX — emit ONE ROW PER INSURED MEMBER. Each row has the member's name under "member" PLUS one key per optional cover, using the cover's PRINTED name as the key and that member's sum insured as the value. Example for a 3-member health policy:
    [ { "member": "Harshad V Ashar", "Loss of Income (per week)": "0", "Major Illness & Accident Multiplier": "2000000", "International Cover - Emergency Care": "0" },
      { "member": "Neha Ashar", "Loss of Income (per week)": "0", "Major Illness & Accident Multiplier": "2000000", "International Cover - Emergency Care": "0" } ]
  Use the SAME cover keys across every member row. If a cover applies to all members with one shared value, repeat that value on each member's row.
- premiumDetails: [{ description, amount }]
- exclusions:     [{ member, exclusion }]

CONFIDENCE: 1.0 explicitly labelled · 0.95 clearly associated with the entity · 0.85 strong contextual evidence ·
below 0.70 → set value to null (do not guess). Every scalar field is the object ${FIELD}.

OUTPUT — a SINGLE JSON object, no markdown, exactly this shape (omit nothing; use null fields when absent):
{
 "documentKind": "life|health|motor|travel|general|policy_schedule|unknown",
 "policy": { "insurer":F, "planName":F, "policyNumber":F, "policyType":F, "businessType":F, "sumAssured":F, "annualPremium":F, "installmentPremium":F, "premiumFrequency":F, "commission":F, "policyStartDate":F, "issueDate":F, "policyTermYears":F, "premiumPayingTermYears":F, "maturityDate":F, "renewalDate":F },
 "cover": { "<key>":F },
 "policyholder": { "name":F, "customerId":F, "uin":F, "email":F, "mobile":F, "address":F, "city":F, "state":F, "postalCode":F, "country":F },
 "proposer": { "name":F, "pan":F, "status":F, "customerId":F, "phone":F, "email":F, "address":F, "city":F, "state":F, "postalCode":F, "country":F, "remarks":F },
 "nominee": { "name":F, "relation":F, "sharePercent":F },
 "agency": { "agencyCode":F, "agencyName":F, "agentName":F, "agentEmail":F, "agentPhone":F },
 "receipt": { "receiptNumber":F, "receiptDate":F, "businessChannel":F, "taxInvoiceNumber":F, "taxInvoiceDate":F, "gstin":F, "pan":F, "paymentDetails":F },
 "premiumSummary": { "grossPremium":F, "financialYear":F, "eightyDAmount":F },
 "nominees": [], "riders": [], "insuredMembers": [], "sumInsured": [], "optionalCovers": [], "premiumDetails": [], "exclusions": [],
 "overallConfidence": <0..1>, "warnings": [ "short notes about anything ambiguous" ]
}
where F is the object ${FIELD}. Dates as yyyy-mm-dd. Money as a number (digits only). Output ONLY the JSON.`;

export async function classifyDocument(input: {
  base64: string;
  mediaType: "application/pdf" | "image/jpeg" | "image/png";
  candidates: Candidates;
  fullText: string;
}): Promise<StructuredExtraction> {
  const docBlock =
    input.mediaType === "application/pdf"
      ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: input.base64 } }
      : { type: "image", source: { type: "base64", media_type: input.mediaType, data: input.base64 } };

  // The text excerpt anchors the model when the native render is ambiguous; cap
  // it so a huge policy book doesn't blow the context window.
  const excerpt = input.fullText.slice(0, 18000);

  const res = await aiMessagesClient().messages.create({
    model: "reasoning",
    max_tokens: 16000,
    system: SYSTEM,
    responseFormat: "json",
    messages: [
      {
        role: "user",
        content: [
          docBlock as any,
          {
            type: "text",
            text:
              `CANDIDATE VALUES (assign from these only, where the rule says so):\n${candidateBlock(input.candidates)}\n\n` +
              `EXTRACTED TEXT (for context):\n${excerpt}\n\n` +
              `Classify this document into the JSON schema. Keep entities separate. Return JSON only.`,
          },
        ],
      },
    ],
  });

  const text = res.content.filter((b) => b.type === "text").map((b: any) => b.text).join("\n").trim();
  // The object itself, whatever fence or sentence a provider puts around it.
  const from = text.indexOf("{"), to = text.lastIndexOf("}");
  const json = from >= 0 && to > from ? text.slice(from, to + 1) : text;
  return JSON.parse(json) as StructuredExtraction;
}
