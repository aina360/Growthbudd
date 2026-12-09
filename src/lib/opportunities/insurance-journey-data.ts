/**
 * The insurance journeys' lists (flag "insuranceJourneys"; stages.ts has the
 * steps). A plain module: the server (steps.ts, insurance-steps.ts) and the
 * opportunity card (StepActions) read the same lists.
 */

export const LIFE_POLICY_TYPES: Array<[string, string]> = [
  ["term", "Term Life"], ["endowment", "Endowment"], ["money_back", "Money-back"], ["ulip", "ULIP"], ["life_other", "Life — Other"],
];
export const GENERAL_POLICY_TYPES: Array<[string, string]> = [
  ["health", "Health"], ["critical_illness", "Critical Illness"], ["personal_accident", "Personal Accident"], ["motor", "Motor"],
  ["travel", "Travel"], ["home", "Home"], ["fire", "Fire / Property"], ["marine", "Marine"], ["burglary", "Burglary"],
  ["workmen_comp", "Workmen Comp (WC)"], ["group_personal_accident", "Group Personal Accident (GPA)"],
  ["group_health", "Group Health (GHI)"], ["general_other", "General — Other"],
];

/** "Policy verified" — every one must be ticked. */
export const VERIFY_CHECKS: Array<[string, string]> = [
  ["name_dob", "Name, date of birth and address match"],
  ["cover", "Sum insured, cover and add-ons match the quote"],
  ["nominee", "Nominee is right"],
  ["premium", "Premium matches what was paid"],
];

/** "Post-issue" (life) — data entry and the policy with the client are required. */
export const POST_ISSUE_CHECKS: Array<[string, string]> = [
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
