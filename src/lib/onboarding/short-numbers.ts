/**
 * Bank account and Aadhaar numbers are never kept whole: the onboarding form
 * promises "only the last 4 digits are stored", and the client record holds
 * four. The answers saved beside it (investors.kyc_data, leads.kyc_data) and
 * the documents.received event go through here before they are written, and
 * whatever an older row still holds goes through here before it is shown.
 *
 * Four digits are all mapKycFieldsToInvestorUpdate reads, so a lead's saved
 * answers still fill the client's bank account at conversion.
 */

const AADHAAR_KEY = /aadha+r|\buid\b/i;
const ACCOUNT_KEY = /account_(number|no)$/i;
/** Twelve digits that are something else: a mobile typed with its 91, a tax or registration number. */
const OTHER_NUMBER_KEY = /mobile|phone|whatsapp|tin\b|_no$|_number$|registration|amount|income|worth/i;
const TWELVE_DIGITS = /^\d{4}[\s-]?\d{4}[\s-]?\d{4}$/;

function shorten(key: string, value: string): string {
  const v = value.trim();
  if (ACCOUNT_KEY.test(key)) {
    const plain = v.replace(/[\s-]/g, "");
    return /^\w{5,}$/.test(plain) ? `••••${plain.slice(-4)}` : value;
  }
  const digits = v.replace(/\D/g, "");
  if (AADHAAR_KEY.test(key)) return digits.length > 4 ? `XXXX XXXX ${digits.slice(-4)}` : value;
  // An Aadhaar typed in some other box.
  return TWELVE_DIGITS.test(v) && !OTHER_NUMBER_KEY.test(key) ? `XXXX XXXX ${digits.slice(-4)}` : value;
}

/** The same answers with bank account and Aadhaar numbers cut to their last four digits. */
export function shortenKycNumbers<T extends Record<string, unknown>>(values: T): T {
  return Object.fromEntries(
    Object.entries(values).map(([k, v]) => [k, typeof v === "string" ? shorten(k, v) : v]),
  ) as T;
}
