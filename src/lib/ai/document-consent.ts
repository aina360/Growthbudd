/**
 * Sending an uploaded DOCUMENT to the AI provider (NDA v3.1, clause 4.7).
 *
 * Typed prompts are masked before they leave (lib/ai/pseudonymise.ts). A document the
 * user asks AI to read — today the insurance policy upload — goes as uploaded, because
 * reading its details is the purpose. So it goes only after the person confirms, in the
 * words below, that they may send it, and the confirmation is audited (user, file name,
 * size, SHA-256, time) before the document leaves.
 *
 * A document carrying a full Aadhaar number never goes, whatever is ticked: the Aadhaar
 * Act and UIDAI's rules limit storing and sharing the number, and a user's confirmation
 * cannot lift that. Such a file is read by the basic reader on our own server instead.
 * The check runs on the text that can be read from the file (a digital PDF's text layer,
 * or the OCR of a photo); a scanned PDF with no text layer cannot be checked, which the
 * confirmation and the NDA's "shall not be submitted" cover.
 *
 * Pure: no database, no network.
 */

/** The confirmation's words — the dialog and the tests read them from here. */
export const AI_DOC_CONSENT = {
  title: "AI Document Processing",
  message:
    "This document will be processed by our external AI service provider and may contain personal or financial information. Please ensure that you have the necessary authorisation to process this document.",
  checkbox: "I confirm that I am authorised to submit this document for AI processing.",
  cancel: "Cancel",
  confirm: "Confirm & Process",
} as const;

/** The warning shown when a document was kept away from AI for an Aadhaar number. */
export const AADHAAR_KEPT_LOCAL =
  "This document shows an Aadhaar number, so it was not sent to the AI service — the basic reader on our own server filled the form. Check every field against the policy.";

// Verhoeff tables — the checksum every Aadhaar number carries in its last digit.
const D = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
  [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];
const P = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 8, 7, 6, 0],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
  [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];

/** True when a run of digits passes the Verhoeff check. */
export function verhoeffValid(digits: string): boolean {
  if (!/^\d+$/.test(digits)) return false;
  let c = 0;
  const rev = digits.split("").reverse();
  for (let i = 0; i < rev.length; i++) c = D[c][P[i % 8][Number(rev[i])]];
  return c === 0;
}

const MENTIONS_AADHAAR = /aadhaa?r|aadhar|\buidai\b|\buid\b|enrol?ment\s*no|आधार/i;

/**
 * True when the text shows a FULL Aadhaar number: 12 digits, first 2–9, passing the
 * Verhoeff check, AND either printed as 4-4-4 groups or in a document that mentions
 * Aadhaar / UIDAI (so a 12-digit policy number that happens to pass the check is not
 * caught on its own). A masked number ("XXXX XXXX 1234") is not a full number.
 */
export function showsAadhaarNumber(text: string): boolean {
  if (!text) return false;
  const mentions = MENTIONS_AADHAAR.test(text);
  const re = /(?<![\dA-Za-z])([2-9]\d{3})([\s-]?)(\d{4})\2(\d{4})(?![\dA-Za-z])/g;
  for (const m of text.matchAll(re)) {
    const digits = m[1] + m[3] + m[4];
    if (!verhoeffValid(digits)) continue;
    const grouped = m[2] !== "";
    if (grouped || mentions) return true;
  }
  return false;
}
