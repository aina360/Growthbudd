/**
 * The relationship choices for a referral and for "Referred By" (2026-12-09, Akshar
 * Invest). Stored as the words shown, so a referral written before the list existed
 * ("friend", "uncle") still reads, and the dropdown offers it as it was entered.
 */

export const REFERRAL_RELATIONS = [
  "Spouse", "Parent", "Child", "Sibling", "Other family",
  "Friend", "Colleague", "Business associate", "Neighbour", "Other",
] as const;

export type ReferralRelation = (typeof REFERRAL_RELATIONS)[number];

/** The dropdown's choices: the list, plus a value already on file that the list lacks. */
export function relationChoices(current?: string | null): string[] {
  const now = (current ?? "").trim();
  return now && !(REFERRAL_RELATIONS as readonly string[]).includes(now) ? [...REFERRAL_RELATIONS, now] : [...REFERRAL_RELATIONS];
}
