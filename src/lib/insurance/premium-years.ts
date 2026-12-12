/**
 * "No of Years Premium Paid" — one firm's reading of a General policy's term
 * (2026-12-04, Ahpal Financial Services; flag insurancePremiumYearsPaid).
 *
 * The stored field is still policyTermYears. For a General policy of a firm with
 * the flag:
 *   next premium / renewal due = start + N years − 1 day
 *   expiry                     = start + N years
 * Life policies, and every other firm, keep the ordinary rule (expiry = start +
 * term − 1 day; the next due date is never filled).
 *
 * LIFE policies of the same firm (2026-12-11): the expiry / maturity is still the
 * ordinary start + term − 1 day, but the next premium / renewal due is filled from
 * the PREMIUM PAYING TERM: start + premium paying term − 1 day (`dueYears`).
 */
import { segmentOfType } from "./segment";
import { expiryFromTerm } from "./term";

export const PREMIUM_YEARS_FLAG = "insurancePremiumYearsPaid";
export const PREMIUM_YEARS_LABEL = "No of Years Premium Paid";

/** The flag is the firm's; the rule is for General policy types only. */
export const usesPremiumYears = (flagOn: boolean, policyType: string | null | undefined): boolean =>
  flagOn && segmentOfType(policyType) === "general";

/** The firm's Life rule: the next premium due follows the premium paying term. */
export const usesLifeDue = (flagOn: boolean, policyType: string | null | undefined): boolean =>
  flagOn && segmentOfType(policyType) === "life";

/** The two dates worked out from start and years; "" = not filled by the rule. */
export type TermDates = { maturityDate: string; nextPremiumDueDate: string };

export const NO_TERM_DATES: TermDates = { maturityDate: "", nextPremiumDueDate: "" };

const dayAfter = (isoDate: string) => new Date(Date.parse(`${isoDate}T00:00:00Z`) + 864e5).toISOString().slice(0, 10);

export function termDates(
  startISO: string,
  years: number | string,
  premiumYears: boolean,
  /** Life rule: the premium paying term the next due date is counted from. undefined = rule off. */
  dueYears?: number | string,
): TermDates {
  // start + N years − 1 day: the ordinary expiry, and this firm's next due date.
  const dayBefore = expiryFromTerm(startISO, years);
  if (dueYears !== undefined) {
    // Life: expiry as ever; next due from the premium paying term (blank until it is typed).
    return { maturityDate: dayBefore, nextPremiumDueDate: expiryFromTerm(startISO, dueYears) };
  }
  if (!dayBefore) return NO_TERM_DATES;
  return premiumYears
    ? { maturityDate: dayAfter(dayBefore), nextPremiumDueDate: dayBefore }
    : { maturityDate: dayBefore, nextPremiumDueDate: "" };
}

/**
 * The form's two dates after start, years or the rule changes. A date follows
 * while it is blank or still the one filled automatically (`auto`); one typed by
 * hand or read off a document is left alone.
 */
export function followTerm(
  current: TermDates,
  auto: TermDates,
  input: { startISO: string; years: number | string; premiumYears: boolean; dueYears?: number | string },
): { dates: TermDates; auto: TermDates } {
  const lifeDue = input.dueYears !== undefined;
  const next = termDates(input.startISO, input.years, input.premiumYears, input.dueYears);
  const dates = { ...current };
  const filled = { ...auto };
  const follow = (k: keyof TermDates) => {
    if (!next[k]) return;
    if (current[k] === next[k]) filled[k] = next[k];
    else if (current[k] === "" || current[k] === auto[k]) dates[k] = filled[k] = next[k];
  };
  follow("maturityDate");
  if (lifeDue) {
    follow("nextPremiumDueDate");
    // Premium paying term cleared: a date this rule filled goes with it.
    if (!next.nextPremiumDueDate && auto.nextPremiumDueDate && current.nextPremiumDueDate === auto.nextPremiumDueDate) {
      dates.nextPremiumDueDate = filled.nextPremiumDueDate = "";
    }
  } else if (input.premiumYears) follow("nextPremiumDueDate");
  else if (auto.nextPremiumDueDate && current.nextPremiumDueDate === auto.nextPremiumDueDate) {
    // Moved to a Life policy: the date this rule filled does not belong there.
    dates.nextPremiumDueDate = filled.nextPremiumDueDate = "";
  }
  return { dates, auto: filled };
}
