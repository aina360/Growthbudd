/**
 * A scheme's name in two parts, for reading: the fund, then its plan and option.
 * "HDFC Flexi Cap Fund - Regular Plan - Growth" → ["HDFC Flexi Cap Fund", "Regular Plan - Growth"].
 * A name with no such ending comes back whole.
 */
const PLAN = /\s*[-–(]\s*(?=(?:regular|direct|growth|idcw|dividend|bonus|payout|reinvest\w*)\b)/i;

export function splitScheme(name: string): [fund: string, plan: string | null] {
  const at = name.search(PLAN);
  if (at <= 0) return [name, null];
  const plan = name.slice(at).replace(/^\s*[-–(]\s*/, "").replace(/^([^(]*)\)$/, "$1").trim();
  return plan ? [name.slice(0, at).trim(), plan] : [name, null];
}
