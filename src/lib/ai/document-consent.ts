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
 * The check runs on our own server, BEFORE anything is sent, on everything that can be
 * read from the file: a PDF's text layer, the OCR of every picture inside a PDF (a
 * scanned page, a card pasted in), the OCR of a photo. It also stops an Aadhaar CARD
 * (UIDAI's wording, a VID) even when the number is masked or misread. A file whose text
 * cannot be read, or a PDF with more pictures than can be checked, is not sent either
 * (NDA v3.2, clause 4.7(e)). OCR can misread, so the dialog also asks the person not to
 * upload one — the check is a safeguard, not a promise that OCR never misses.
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
  /** Under the message: the uploader's own duty (clause 4.7(e)). */
  aadhaarNote:
    "Do not upload an Aadhaar card or any page showing a full Aadhaar number. The CRM checks every file on our own server first and does not send one that shows it.",
} as const;

/** The warning shown when a document was kept away from AI for an Aadhaar number. */
export const AADHAAR_KEPT_LOCAL =
  "This document shows an Aadhaar number, so it was not sent to the AI service — the basic reader on our own server filled the form. Check every field against the policy.";

/** The warning shown when the document could not be checked, so it was not sent. */
export const UNCHECKED_KEPT_LOCAL =
  "This file's text could not be checked on our own server (a scan we could not read, or too many scanned pages), so it was not sent to the AI service. The basic reader filled what it could — check every field, or upload a clear photo of the policy pages.";

/** Why a document stays on our server; null = it may be sent. */
export function aadhaarKeepReason(text: string): "aadhaar" | "aadhaar_card" | null {
  if (showsAadhaarNumber(text)) return "aadhaar";
  if (looksLikeAadhaarCard(text)) return "aadhaar_card";
  return null;
}

/** The warning for a reason DocumentKeptLocalError carried. */
export function keptLocalWarning(reason: string): string {
  return reason === "aadhaar" || reason === "aadhaar_card" ? AADHAAR_KEPT_LOCAL : UNCHECKED_KEPT_LOCAL;
}

/**
 * True for an Aadhaar CARD or e-Aadhaar letter, read by its own wording, whatever the
 * number reads as (masked, or misread by OCR). A policy that merely mentions Aadhaar in
 * its KYC section does not match.
 */
export function looksLikeAadhaarCard(text: string): boolean {
  if (!text) return false;
  if (/unique\s+identification\s+authority/i.test(text)) return true;
  if (/\bVID\s*[:\-]?\s*\d{4}\s?\d{4}\s?\d{4}\s?\d{4}\b/i.test(text)) return true;
  if (/mera\s+aadhaa?r|aadhaa?r\s*[-–]\s*aam\s+aadmi|आधार\s*[-–]?\s*आम/i.test(text)) return true;
  if (/enrol?ment\s*no/i.test(text) && /aadhaa?r|aadhar|आधार/i.test(text)) return true;
  return false;
}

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
