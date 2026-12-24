/**
 * Work that follows a recorded payment, OUTSIDE its transaction: none of it may
 * undo the payment, and each step is retried elsewhere if it fails here.
 *  - cancel the Razorpay subscription the new checkout replaced (so the old
 *    mandate cannot debit again).
 * The tax invoice is NOT emailed (the owner's request, 2026-12-24); the firm
 * downloads it from Billing.
 */

import { cancelRazorpaySubscription } from "./razorpay";
import type { PaymentOutcome } from "./payments";

export async function afterPayment(outcome: PaymentOutcome): Promise<void> {
  if (outcome.status !== "recorded") return;
  if (outcome.previousRazorpaySubscriptionId) {
    try {
      await cancelRazorpaySubscription(outcome.previousRazorpaySubscriptionId, false);
    } catch (err) {
      console.error("[billing] could not cancel the replaced Razorpay subscription:", (err as Error)?.message);
    }
  }
}
