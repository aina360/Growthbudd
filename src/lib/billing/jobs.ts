/**
 * The billing jobs the worker runs (src/workers/index.ts, `ops` group):
 *  - daily: the renewal review — re-price each renewal from the CRM's AUM
 *    7 days before it (lib/billing/renewal-review.ts);
 *  - hourly: retry the onboarding welcome emails that did not go. It never
 *    blocks an onboarding.
 *
 * Three automatic emails are OFF at the owner's request (2026-12-24): tax
 * invoices (lib/billing/invoice-email.ts), the quote price follow-up
 * (lib/onboarding/quote-followup.ts) and "Need a hand importing your clients?"
 * (lib/onboarding/stalled.ts). Nothing may send them;
 * tests/onboarding-emails-off.test.ts pins it. Unsent invoices stay "pending",
 * so turning invoice emails back on would email that whole backlog.
 */
import { runRenewalReviews } from "./renewal-review";
import { retryWelcomeEmails } from "@/lib/onboarding/welcome";

export async function runBillingDaily(now = new Date()) {
  return runRenewalReviews(now);
}

const settle = async <T>(label: string, fn: () => Promise<T>): Promise<T | { error: string }> => {
  try {
    return await fn();
  } catch (err) {
    console.error(`[billing-hourly] ${label} failed:`, (err as Error)?.message);
    return { error: (err as Error)?.message ?? "failed" };
  }
};

export async function runBillingEmailRetries() {
  const welcome = await settle("welcome emails", () => retryWelcomeEmails());
  return { welcome };
}
