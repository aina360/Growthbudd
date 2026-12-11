/** How a stored value reads in a filter dropdown: codes become words
 *  (in_progress → "In progress", mf_kyc → "MF KYC"); anything already written
 *  as text keeps its spelling. Plain module: used on the server and the client. */

import { humanise } from "@/lib/format";

const ACRONYMS = /\b(aif|amc|aum|epf|esop|fd|hni|huf|kyc|mf|nbfc|ncd|nps|nri|nse|bse|mfu|pms|ppf|rm|sif|sip|sms|stp|swp|ucc)\b/gi;

export function optionLabel(value: string): string {
  return /^[a-z0-9_]+$/.test(value) ? humanise(value).replace(ACRONYMS, (m) => m.toUpperCase()) : value;
}
