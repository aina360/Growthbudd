/** What a SIP of any frequency comes to a month. Pure: the browser reads it too. */

/**
 * Instalments per month, as [numerator, denominator] so SQL and TypeScript are
 * generated from the same numbers and cannot drift. A quarterly ₹30,000 is
 * ₹10,000 a month; a weekly ₹1,000 is ₹4,333 a month.
 */
export const SIP_PER_MONTH: Record<string, readonly [number, number]> = {
  monthly: [1, 1],
  // A daily SIP debits on business days: about 21 a month.
  daily: [21, 1],
  weekly: [52, 12],
  fortnightly: [26, 12],
  quarterly: [1, 3],
  half_yearly: [1, 6],
  yearly: [1, 12],
};

/** Monthly-equivalent amount of one SIP. An unknown frequency counts as monthly. */
export function monthlySipAmount(amount: number | string | null | undefined, frequency: string | null | undefined): number {
  const a = Number(amount);
  if (!Number.isFinite(a)) return 0;
  const [n, d] = SIP_PER_MONTH[frequency ?? "monthly"] ?? SIP_PER_MONTH.monthly;
  return (a * n) / d;
}
