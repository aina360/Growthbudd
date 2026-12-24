import type { Metadata } from "next";
import { LegalShell, H2, P, UL } from "@/components/legal/LegalShell";
import { LEGAL } from "@/lib/legal/company";

export const metadata: Metadata = {
  title: `Refund & Cancellation Policy · ${LEGAL.brand}`,
  description: `Subscription cancellation and refund terms for ${LEGAL.brand}.`,
};

/** This page's own revision date — bump it whenever the policy text changes. */
const REFUND_POLICY_UPDATED = "24 December 2026";

export default function RefundPage() {
  return (
    <LegalShell
      title="Refund & Cancellation Policy"
      lastUpdated={REFUND_POLICY_UPDATED}
      intro={`This policy explains how subscriptions to the ${LEGAL.brand} platform are billed, cancelled, and refunded. It forms part of our Terms of Service.`}
    >
      <H2>1. What you pay for</H2>
      <P>
        A subscription is billed in advance for the period you choose (monthly, half-yearly or yearly; a first
        purchase is the 6-month commitment or yearly). It is made up of:
      </P>
      <UL
        items={[
          "a platform fee set by your firm's AUM;",
          "a user fee for each user licence you buy; and",
          "a one-time setup fee, quoted for your firm before you join, for setting up your RTA mailback imports, email and WhatsApp automations, and training your team.",
        ]}
      />
      <P>GST is added at the prevailing rate. Every payment gets a GST tax invoice, which you can download from Billing in the CRM.</P>

      <H2>2. Cancellation</H2>
      <UL
        items={[
          "You may cancel at any time from Billing in the CRM or by emailing us.",
          "On cancellation your plan stays active until the end of the period you have paid for and does not renew after that.",
          "You can export your data until the end of the paid period, and for 30 days after it on request.",
        ]}
      />

      <H2>3. Refunds</H2>
      <P>
        <strong>User fees — pro-rata refund within 30 days.</strong> If you cancel within 30 days of a payment,
        we refund the user fees in that payment for the unused part of the period it covered, counted in days
        from the date we receive your request. The GST charged on the refunded amount is refunded with it, and
        we issue a credit note. Requests made more than 30 days after the payment are not eligible.
      </P>
      <P>
        <strong>Not refundable.</strong> The one-time setup fee is not refunded, because the setup and training
        work is done when you join. The platform fee is not refunded once the subscription has started. Fees for a period that has already ended are not refunded.
      </P>
      <P>Whatever the date, we will refund in full:</P>
      <UL
        items={[
          "a duplicate or accidental charge;",
          "a verified billing error on our side; and",
          "where we judge it fair, an extended service outage that materially prevented use and was not resolved within a reasonable time.",
        ]}
      />
      <P>
        Approved refunds are made to the original payment method, normally within 5–7 business days of approval
        (your bank may take longer to post the credit).
      </P>

      <H2>4. Failed payments</H2>
      <P>
        If a renewal payment fails we retry it and tell you. You keep full access for a 7-day grace period;
        after that, access is limited to Billing and Support until the payment is made. Your data is kept
        during this time.
      </P>

      <H2>5. How to request a refund or cancellation</H2>
      <P>
        Email{" "}
        <a className="text-primary underline" href={`mailto:${LEGAL.email}`}>{LEGAL.email}</a> from your
        registered account email with your firm name, the payment in question and, for a refund, the number of
        users to cancel. We aim to acknowledge requests within 2 business days. The date we receive your email
        is the date used for the 30-day limit and the pro-rata calculation.
      </P>

      <H2>6. Changes</H2>
      <P>
        We may update this policy from time to time; the &quot;Last updated&quot; date above shows the current
        version. Material changes are notified through the platform or by email, and apply to payments made
        after the change.
      </P>
    </LegalShell>
  );
}
