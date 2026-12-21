/**
 * Per-firm rules on the document-upload checklist (the form behind /d/<token>).
 *
 * Firm switch `onboardingBankProofOneDoc` (Khushi Wealth, 2026-12-21):
 *  - the Passport-size photograph is optional, and
 *  - "Bank statement / passbook" and "Cancelled cheque" are ONE document,
 *    "Bank statement / Cancelled Cheque / Passbook (Last 3 months)".
 *
 * Pure, and applied where a list is SHOWN or COUNTED (the public form and the
 * completeness check), never where a link is minted, so a link already sent
 * follows the rule too. The vault tag of the merged document stays
 * `bank_statement`, which is what the completeness check already looks for.
 */

export const BANK_PROOF_FLAG = "onboardingBankProofOneDoc";

/** The label the standard checklists give the bank statement. */
const STANDARD_BANK_LABEL = "Bank statement / passbook (last 3 months)";

/** The single bank-proof document's label under the switch. */
export const BANK_PROOF_LABEL = "Bank statement / Cancelled Cheque / Passbook (Last 3 months)";

type Doc = { key: string; label: string; required?: boolean };

export function applyBankProofRules<T extends Doc>(docs: T[]): T[] {
  // Only the standard bank statement is merged. A list that words it differently
  // (a minor's "guardian's bank" proof) keeps its own cancelled cheque.
  const merge = docs.some((d) => d.key === "bank_statement" && d.label === STANDARD_BANK_LABEL);
  const out: T[] = [];
  for (const d of docs) {
    if (d.key === "photo") out.push({ ...d, required: false });
    else if (merge && d.key === "bank_statement") out.push({ ...d, label: BANK_PROOF_LABEL });
    else if (merge && d.key === "cancelled_cheque") continue;
    else out.push(d);
  }
  return out;
}

/** The "you'll need" sentence in the link's email and WhatsApp text. */
export function docsLine(bankProofOneDoc: boolean): string {
  return bankProofOneDoc
    ? "PAN card, Aadhaar, and a bank statement, cancelled cheque or passbook (a passport-size photo is optional)"
    : "PAN card, Aadhaar, passport-size photo, recent bank statement, cancelled cheque";
}
