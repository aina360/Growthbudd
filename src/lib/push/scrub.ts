/**
 * What a phone notification may say (NDA v3.1, Schedule A — Expo).
 *
 * A push travels through Expo's servers and on to Apple / Google, and is shown on a
 * lock screen. So the text is scrubbed before it leaves: PAN, Aadhaar, e-mail
 * addresses, long numbers (bank account, folio, mobile — the last 4 digits kept) and
 * every rupee amount (holdings, SIPs, premiums) are hidden. Names and the kind of
 * alert stay, so the RM still knows what to open; the full text is in the app.
 *
 * Pure: no database, no network.
 */

const RULES: Array<[RegExp, string | ((m: string, ...g: string[]) => string)]> = [
  // Rupee amounts: ₹ 5,000 · Rs. 12.5 L · INR 1,20,000 · ₹2.4 Cr
  [/(?:₹|\bRs\.?|\bINR)\s*-?\d[\d,]*(?:\.\d+)?(?:\s*(?:L|Lakh|Lakhs|Lac|Cr|Crore|Crores|K)\b)?/gi, "₹•••"],
  // PAN
  [/\b[A-Z]{5}\d{4}[A-Z]\b/gi, "PAN •••"],
  // Aadhaar (12 digits, 4-4-4 or run together)
  [/\b[2-9]\d{3}[\s-]?\d{4}[\s-]?\d{4}\b/g, "••••"],
  // E-mail
  [/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "•••@•••"],
  // Indian mobile numbers, with or without +91, "98765 43210" too — keep the last 4
  [/(?:\+?91[\s-]?)?\b[6-9]\d{4}[\s-]?\d{5}\b/g, (m) => `••••${m.replace(/\D/g, "").slice(-4)}`],
  // Long numbers: bank account, folio (9+ digits, maybe with "-" or "/") — keep the last 4.
  // No spaces inside, so a date and a time ("09/12/2026 10:30") are left alone.
  [/\b\d[\d/-]{7,}\d\b/g, (m) => {
    const digits = m.replace(/\D/g, "");
    return digits.length >= 9 ? `••••${digits.slice(-4)}` : m;
  }],
];

export function pushSafeText(text: string | undefined | null): string {
  if (!text) return "";
  let out = String(text);
  for (const [re, to] of RULES) out = typeof to === "string" ? out.replace(re, to) : out.replace(re, to);
  return out;
}

/** The data block keeps only plain ids / links, scrubbed like the text. */
export function pushSafeData(data: Record<string, unknown> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data ?? {})) {
    if (typeof v === "string") out[k] = k === "url" ? v : pushSafeText(v);
    else if (typeof v === "number" || typeof v === "boolean") out[k] = v;
  }
  return out;
}
