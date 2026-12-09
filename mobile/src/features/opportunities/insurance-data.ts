/**
 * The insurance journeys' lists — the app's copy of the CRM's
 * lib/opportunities/insurance-journey-data.ts (general & health, and life —
 * LIC / private; flag "insuranceJourneys"). The server checks every value it
 * receives against its own copy, so a stale entry here is refused, never
 * stored.
 */

export type Pair = [value: string, label: string];

export const LIFE_POLICY_TYPES: Pair[] = [
  ["term", "Term Life"], ["endowment", "Endowment"], ["money_back", "Money-back"], ["ulip", "ULIP"], ["life_other", "Life — Other"],
];
export const GENERAL_POLICY_TYPES: Pair[] = [
  ["health", "Health"], ["critical_illness", "Critical Illness"], ["personal_accident", "Personal Accident"], ["motor", "Motor"],
  ["travel", "Travel"], ["home", "Home"], ["fire", "Fire / Property"], ["marine", "Marine"], ["burglary", "Burglary"],
  ["workmen_comp", "Workmen Comp (WC)"], ["group_personal_accident", "Group Personal Accident (GPA)"],
  ["group_health", "Group Health (GHI)"], ["general_other", "General — Other"],
];

/** "Policy verified" — every one must be ticked. */
export const VERIFY_CHECKS: Pair[] = [
  ["name_dob", "Name, date of birth and address match"],
  ["cover", "Sum insured, cover and add-ons match the quote"],
  ["nominee", "Nominee is right"],
  ["premium", "Premium matches what was paid"],
];

/** "Post-issue" (life) — data entry and the policy with the client are required. */
export const POST_ISSUE_CHECKS: Pair[] = [
  ["data_entry", "Data entry in the software"],
  ["app_registration", "App registration (LIC)"],
  ["policy_with_client", "Policy handed to the client"],
];
export const POST_ISSUE_REQUIRED = ["data_entry", "policy_with_client"];

/** "Medical reports" — the tests the insurer asked for. */
export const MEDICAL_TESTS = ["Not required", "Blood tests", "Urine", "ECG", "TMT", "Chest X-ray", "Full medical", "Tele-medical"];

/** The documents an insurance upload link asks for (the client's /d page). */
export const INSURANCE_DOCS: Record<"ins_general" | "ins_life", Array<{ key: string; label: string; required: boolean }>> = {
  ins_general: [
    { key: "pan", label: "PAN card", required: true },
    { key: "aadhar", label: "Aadhaar card", required: true },
    { key: "previous_policy", label: "Previous policy copy (for a renewal or port)", required: false },
    { key: "rc_copy", label: "Vehicle RC copy (motor)", required: false },
    { key: "medical_records", label: "Medical records of members with a condition (health)", required: false },
    { key: "photo", label: "Photograph", required: false },
  ],
  ins_life: [
    { key: "pan", label: "PAN card", required: true },
    { key: "aadhar", label: "Aadhaar card", required: true },
    { key: "photo", label: "Passport-size photograph", required: true },
    { key: "income_proof", label: "Income proof (ITR / salary slips)", required: true },
    { key: "bank_statement", label: "Bank statement / cancelled cheque", required: true },
    { key: "medical_records", label: "Medical records, if any condition", required: false },
  ],
};

/** The web StepActions' pick-lists. */
export const PAY_MODES: Pair[] = [["online", "Online"], ["cheque", "Cheque"], ["cash", "Cash"], ["ecs", "ECS / auto-debit"]];
export const ROUTES: Pair[] = [["lic_online", "LIC — online"], ["lic_offline", "LIC — offline"], ["private", "Private insurer's software"]];
export const FREQUENCIES: Pair[] = [["annual", "Yearly"], ["semi_annual", "Half-yearly"], ["quarterly", "Quarterly"], ["monthly", "Monthly"], ["single", "Single"]];
export const DOC_CHANNELS: Pair[] = [["both", "WhatsApp and email"], ["whatsapp", "WhatsApp"], ["email", "Email"], ["self", "I will share the link myself"]];

export const options = (pairs: Pair[]) => pairs.map(([value, label]) => ({ value, label }));
