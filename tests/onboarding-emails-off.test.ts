import { describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The quote price follow-up and "Need a hand importing your clients?" are off at
 * the owner's request (2026-12-24). Their code is kept; nothing may run it.
 */

const sent = vi.hoisted(() => ({ followups: 0, nudges: 0 }));
vi.mock("@/lib/billing/renewal-review", () => ({ runRenewalReviews: async () => ({}) }));
vi.mock("@/lib/billing/invoice-email", () => ({ retryInvoiceEmails: async () => ({ tried: 0, sent: 0 }) }));
vi.mock("@/lib/onboarding/welcome", () => ({ retryWelcomeEmails: async () => ({ tried: 0, sent: 0 }) }));
vi.mock("@/lib/onboarding/quote-followup", () => ({ runQuoteFollowups: async () => ++sent.followups }));
vi.mock("@/lib/onboarding/stalled", () => ({ runStalledNudges: async () => ++sent.nudges }));

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? sources(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : [],
  );

describe("the sales follow-up emails are off", () => {
  it("the hourly billing tick sends neither", async () => {
    const jobs = await import("@/lib/billing/jobs");
    await jobs.runBillingEmailRetries();
    expect(sent).toEqual({ followups: 0, nudges: 0 });
    expect("runOnboardingNudges" in jobs).toBe(false);
  });

  it("nothing in the app or the worker calls them", () => {
    const callers = sources("src").filter((f) => {
      const text = readFileSync(f, "utf8");
      return /(?<!function )\b(runQuoteFollowups|runStalledNudges)\(/.test(text);
    });
    expect(callers).toEqual([]);
  });
});
