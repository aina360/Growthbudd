/**
 * Client reviews by department (Investment Options, 2026-12-07: "when a CFE
 * reviews the portfolio he can add review suggestions in that client, and
 * department-wise"). Firm flag `clientReviews`. A review is a client note
 * (activities kind "note") whose subject names the department, so it reads
 * in the Notes card, the timeline and search like any other note. Pure.
 */

export const CLIENT_REVIEWS_FLAG = "clientReviews";
export const REVIEW_PREFIX = "Portfolio review · ";

export const REVIEW_DEPARTMENTS = [
  "Mutual funds",
  "Life insurance",
  "General / health insurance",
  "Fixed deposits & bonds",
  "Equity / PMS / AIF",
  "Tax & estate planning",
  "Operations",
  "Other",
] as const;

export const reviewSubject = (department: string) => `${REVIEW_PREFIX}${department}`;

/** The department a stored note body is a review for, or null for a plain note. */
export function reviewDepartmentOf(body: string | null | undefined): string | null {
  const first = (body ?? "").split("\n", 1)[0];
  return first.startsWith(REVIEW_PREFIX) ? first.slice(REVIEW_PREFIX.length).trim() || null : null;
}
