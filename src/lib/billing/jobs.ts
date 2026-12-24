/**
 * The billing jobs the worker runs (src/workers/index.ts, `ops` group):
 *  - daily: the renewal review — re-price each renewal from the CRM's AUM
 *    7 days before it (lib/billing/renewal-review.ts);
 *  - hourly: retry the emails that did not go — tax invoices and onboarding
 *    welcome emails. Neither ever blocks a payment or an onboarding, and each
 *    runs even when the other fails.
 *
 * Two automatic emails are OFF at the owner's request (2026-12-24): the quote
 * price follow-up (lib/onboarding/quote-followup.ts) and "Need a hand
 * importing your clients?" (lib/onboarding/stalled.ts). Nothing here or in the
 * worker may send them; tests/onboarding-emails-off.test.ts pins it.
 */
import { runRenewalReviews } from "./renewal-review";
import { retryInvoiceEmails } from "./invoice-email";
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
  const invoices = await settle("invoice emails", () => retryInvoiceEmails());
  const welcome = await settle("welcome emails", () => retryWelcomeEmails());
  return { invoices, welcome };
}
