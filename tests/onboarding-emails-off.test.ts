import { describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Tax-invoice emails, the quote price follow-up and "Need a hand importing your
 * clients?" are off at the owner's request (2026-12-24). Their code is kept;
 * nothing may run it.
 */

const sent = vi.hoisted(() => ({ invoices: 0, followups: 0, nudges: 0 }));
vi.mock("@/lib/billing/renewal-review", () => ({ runRenewalReviews: async () => ({}) }));
vi.mock("@/lib/billing/invoice-email", () => ({
  retryInvoiceEmails: async () => ++sent.invoices,
  deliverInvoiceEmail: async () => ++sent.invoices,
}));
vi.mock("@/lib/billing/razorpay", () => ({ cancelRazorpaySubscription: async () => undefined }));
vi.mock("@/lib/onboarding/welcome", () => ({ retryWelcomeEmails: async () => ({ tried: 0, sent: 0 }) }));
vi.mock("@/lib/onboarding/quote-followup", () => ({ runQuoteFollowups: async () => ++sent.followups }));
vi.mock("@/lib/onboarding/stalled", () => ({ runStalledNudges: async () => ++sent.nudges }));

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? sources(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : [],
  );

describe("the automatic billing and sales emails are off", () => {
  it("neither a payment nor the hourly billing tick sends one", async () => {
    const jobs = await import("@/lib/billing/jobs");
    const { afterPayment } = await import("@/lib/billing/after-payment");
    await afterPayment({ status: "recorded", invoiceId: "i" } as Parameters<typeof afterPayment>[0]);
    await jobs.runBillingEmailRetries();
    expect(sent).toEqual({ invoices: 0, followups: 0, nudges: 0 });
    expect("runOnboardingNudges" in jobs).toBe(false);
  });

  it("nothing in the app or the worker calls them", () => {
    const callers = sources("src").filter((f) => {
      const text = readFileSync(f, "utf8");
      return /(?<!function )\b(deliverInvoiceEmail|retryInvoiceEmails|runQuoteFollowups|runStalledNudges)\(/.test(text);
    });
    // invoice-email.ts itself holds the retry loop, which nothing calls.
    expect(callers.map((f) => f.replace(/\\/g, "/"))).toEqual(["src/lib/billing/invoice-email.ts"]);
  });
});
