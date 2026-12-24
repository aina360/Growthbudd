/**
 * Orders a client places from their own login, through the firm's NSE MF
 * Invest account — the pure rules (tested in tests/client-nse.test.ts).
 *
 * A client's own order is EXECUTION-ONLY: no EUIN, and the client declares
 * that they acted without the firm's advice (AMFI's EUIN declaration). The
 * firm decides whether clients may do this at all, which kinds, and up to
 * what amount. NSE then has the client approve on NSE's own page (OTP), so
 * nothing is invested on the CRM's word alone.
 */
import { authState, orderJourney, type JourneyOrder, type JourneyStep, type NseLifecycle } from "@/lib/nse/journey";
import { earliestSipStart, nextSipDate, rulesFor, type SipRule } from "@/lib/nse/sip-rules";

export const CLIENT_NSE_KINDS = ["purchase", "xsip", "redemption"] as const;
export type ClientNseKind = (typeof CLIENT_NSE_KINDS)[number];
export const CLIENT_NSE_KIND_LABEL: Record<ClientNseKind, string> = { purchase: "Invest once", xsip: "Start a SIP", redemption: "Withdraw" };

export type ClientNseSettings = { enabled: boolean; kinds: ClientNseKind[]; maxAmount: number };

export const DEFAULT_CLIENT_NSE: ClientNseSettings = { enabled: false, kinds: [...CLIENT_NSE_KINDS], maxAmount: 500000 };

/** The words the client agrees to before an order is sent (AMFI's execution-only declaration). */
export function executionOnlyText(firmName: string): string {
  return `I am placing this order on my own decision. ${firmName} and its staff have not advised me on it, and I have read the scheme's documents and its risks.`;
}

export type ClientOrderInput = {
  kind: ClientNseKind;
  amount: number | null;
  allUnits?: boolean;
  /** For "all units": what the holding is worth now, to compare with the firm's limit. */
  holdingValue?: number | null;
};

/** What stops a client's order before it goes to NSE. */
export function checkClientOrder(s: ClientNseSettings, x: ClientOrderInput): string[] {
  const e: string[] = [];
  if (!s.enabled) return ["Your distributor does not take orders here. Please contact your relationship manager."];
  if (!s.kinds.includes(x.kind)) e.push(`${CLIENT_NSE_KIND_LABEL[x.kind]} is not available here. Please contact your relationship manager.`);
  const amount = x.kind === "redemption" && x.allUnits ? x.holdingValue ?? null : x.amount;
  if (!(x.kind === "redemption" && x.allUnits) && !(x.amount != null && x.amount > 0)) e.push("Enter the amount.");
  if (amount != null && s.maxAmount > 0 && amount > s.maxAmount)
    e.push(`Orders above ₹${s.maxAmount.toLocaleString("en-IN")} are placed through your relationship manager.`);
  return e;
}

/** A distributor sells the regular plan; a direct plan is not offered to the client here. */
export function isDirectPlan(name: string): boolean {
  return /\bdirect\b/i.test(name);
}

/**
 * A plain warning when the fund's category is riskier than the client's risk
 * profile. Not a block — the client may still choose it, after saying so.
 * A profile suggested from age (provisional) or none at all is said as such.
 */
export function suitabilityWarning(profile: string | null, provisional: boolean, category: string | null): string | null {
  const c = (category ?? "").toLowerCase();
  // Arbitrage funds are classed under equity but behave like debt.
  const equity = /equity|elss|index|etf|aggressive hybrid/.test(c) && !/arbitrage/.test(c);
  const high = /small cap|mid cap|sectoral|thematic|overseas|international/.test(c);
  if (!profile) return "There is no risk profile on your record. Please complete one with your relationship manager before investing.";
  const label = profile.replace(/_/g, " ");
  const note = provisional ? " (suggested from your age — not yet confirmed by you)" : "";
  if (profile === "conservative" && (equity || high)) return `This is an equity fund; your risk profile is ${label}${note}. It can fall sharply in value.`;
  if (profile === "moderate" && high) return `This fund sits in a high-risk category; your risk profile is ${label}${note}.`;
  return null;
}

export type ClientOrderView = {
  label: string;
  tone: "success" | "warning" | "danger" | "info" | "neutral";
  /** What the client can do now: approve on NSE's page, or choose how to pay. */
  action: "approve" | "pay" | null;
};

/** An NSE order in the client's words. */
export function clientOrderView(o: {
  kind: string;
  status: string;
  paymentStatus: string | null;
  paymentLink: string | null;
  exchangeRef: string | null;
  lifecycle?: NseLifecycle | null;
}): ClientOrderView {
  // NSE has already recorded the approval, though the order itself has not moved on yet.
  const approved = authState(o.lifecycle).state === "done";
  const sip = o.kind === "xsip" || o.kind === "stp" || o.kind === "swp";
  switch (o.status) {
    case "submitting":
    case "unknown":
      return { label: "Being sent to NSE", tone: "info", action: null };
    case "rejected":
    case "invalid":
      return { label: "Not accepted by NSE", tone: "danger", action: null };
    case "cancelled":
      return { label: "Cancelled", tone: "neutral", action: null };
    case "accepted":
      if (o.kind === "purchase" && o.paymentStatus !== "paid") {
        if (o.paymentStatus === "failed") return { label: "Payment failed", tone: "danger", action: "pay" };
        if (o.paymentStatus === "requested" || o.paymentStatus === "pending") return { label: "Waiting for your payment", tone: "warning", action: o.paymentLink ? "approve" : null };
        return { label: "Choose how to pay", tone: "warning", action: o.exchangeRef ? "pay" : null };
      }
      return { label: sip ? "Active" : o.kind === "purchase" ? "Paid" : "Accepted", tone: "success", action: null };
    case "placed":
    default:
      if (o.kind === "purchase") {
        if (o.paymentStatus === "failed") return { label: "Payment failed", tone: "danger", action: "pay" };
        if (o.paymentStatus === "paid") return { label: "Paid — NSE is confirming", tone: "info", action: null };
        if (o.paymentStatus === "requested" || o.paymentStatus === "pending") return { label: approved ? "Waiting for your payment" : "Waiting for your approval and payment", tone: "warning", action: "approve" };
        return { label: "Choose how to pay", tone: "warning", action: o.exchangeRef ? "pay" : null };
      }
      if (approved) return { label: sip ? "Approved. NSE is setting it up" : "Approved. The fund house is working on it", tone: "info", action: null };
      return { label: "Waiting for your approval", tone: "warning", action: o.exchangeRef ? "approve" : null };
  }
}

const CLIENT_STEP: Record<JourneyStep["key"], string> = { sent: "Sent to NSE", authorise: "You approve", pay: "You pay", process: "Fund house processes", finish: "Done" };

/** The order's steps in the client's words; none for one that is over. */
export function clientOrderSteps(o: JourneyOrder): JourneyStep[] {
  const j = orderJourney(o);
  if (j.closed || j.tone === "success") return [];
  return j.steps.map((s) => ({ ...s, label: s.key === "finish" ? s.label : CLIENT_STEP[s.key], note: null }));
}

/** Days offered when NSE's list does not say which ones the fund runs on. */
export const SIP_DAYS = [1, 5, 7, 10, 15, 20, 25, 28] as const;

/** The days of the month this fund takes a monthly SIP on, and its smallest instalment. */
export function clientSipDays(rules: SipRule[] | null | undefined, physical: boolean): { days: number[]; min: number | null } {
  const mine = rulesFor(rules, physical).filter((r) => r.frequency === "MONTHLY");
  const days = [...new Set(mine.flatMap((r) => r.dates))].filter((d) => d <= 28).sort((a, b) => a - b);
  const mins = mine.map((r) => r.minAmount).filter((n): n is number => n != null);
  return { days: days.length ? days : [...SIP_DAYS], min: mins.length ? Math.min(...mins) : null };
}

/** The first debit on that day of the month which NSE still takes. */
export function firstSipDate(todayIso: string, day: number): string {
  return nextSipDate(earliestSipStart(todayIso, { status: "approved", type: null }, false), [day]);
}
