/**
 * The order form's arithmetic and checks — pure, so they are tested and the
 * form says what is wrong before NSE does. The server checks again.
 */
import { datesText, earliestSipStart, nextSipDate, rulesFor, sipRuleErrors, type SipRule } from "./sip-rules";

export const PLAN_FREQS = ["MONTHLY", "WEEKLY", "FORTNIGHTLY", "QUARTERLY", "SEMI-ANNUAL", "ANNUAL"] as const;
export type PlanFreq = (typeof PLAN_FREQS)[number];
export const FREQ_LABEL: Record<PlanFreq, string> = { MONTHLY: "Every month", WEEKLY: "Every week", FORTNIGHTLY: "Every fortnight", QUARTERLY: "Every quarter", "SEMI-ANNUAL": "Every six months", ANNUAL: "Every year" };
const PER_YEAR: Record<PlanFreq, number> = { MONTHLY: 12, WEEKLY: 52, FORTNIGHTLY: 26, QUARTERLY: 4, "SEMI-ANNUAL": 2, ANNUAL: 1 };

/** Years → instalments. NSE takes 1,200 at most. */
export const instalmentsFor = (freq: PlanFreq, years: number) => Math.min(1200, Math.round(PER_YEAR[freq] * years));

export type SipHelp = {
  /** The frequencies NSE's list has for this scheme; all of them when it says nothing. */
  frequencies: PlanFreq[];
  /** The earliest date NSE takes, moved to a day the scheme runs on. */
  start: string;
  earliest: string;
  datesHint: string | null;
  minAmount: number | null;
};

export function sipHelp(
  rules: SipRule[] | null | undefined,
  o: { frequency: PlanFreq; physical: boolean; today: string; mandate: { status: string; type: string | null } | null; firstOrderToday: boolean }
): SipHelp {
  const mine = rulesFor(rules, o.physical);
  const has = PLAN_FREQS.filter((f) => mine.some((r) => r.frequency === f));
  const same = mine.filter((r) => r.frequency === o.frequency);
  const byDate = o.frequency !== "WEEKLY" && o.frequency !== "FORTNIGHTLY";
  const dates = byDate ? [...new Set(same.flatMap((r) => r.dates))].sort((a, b) => a - b) : [];
  const mins = same.map((r) => r.minAmount).filter((n): n is number => n != null);
  const earliest = earliestSipStart(o.today, o.mandate, o.firstOrderToday);
  return {
    frequencies: has.length ? has : [...PLAN_FREQS],
    earliest,
    start: nextSipDate(earliest, dates),
    datesHint: dates.length ? `This scheme runs on: ${datesText(dates)}` : null,
    minAmount: mins.length ? Math.min(...mins) : null,
  };
}

export type SipDraft = { frequency: PlanFreq; startDate: string; amount: number; installments: number; mandateLimit: number | null };

/** The first thing wrong with a SIP, or null. */
export function sipProblem(rules: SipRule[] | null | undefined, x: SipDraft, help: SipHelp, physical: boolean): string | null {
  if (!(x.amount > 0)) return "Enter the instalment.";
  if (!x.startDate) return "Pick the first instalment's date.";
  if (x.startDate < help.earliest) return "NSE needs a few working days before the first instalment. Pick a later date.";
  if (!(x.installments > 0)) return "Enter the number of instalments.";
  if (x.mandateLimit != null && x.amount > x.mandateLimit) return "The instalment is above the mandate's limit.";
  return sipRuleErrors(rules, { ...x, physical })[0] ?? null;
}

const LIQUID = /\b(liquid|overnight)\b/i;

/**
 * What today's cut-off means for an order placed now (India time).
 * Purchases 2:30 pm (liquid / overnight 1:00 pm), redemptions and switches
 * 3:00 pm — NSE MF Invest's own timings, earlier than the fund houses'.
 */
export function cutOff(kind: string, schemeName: string | null, now: Date = new Date()): string | null {
  if (kind !== "purchase" && kind !== "redemption" && kind !== "switch") return null;
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(now);
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const mins = Number(g("hour")) * 60 + Number(g("minute"));
  const weekend = g("weekday") === "Sat" || g("weekday") === "Sun";
  const [limit, text] = kind === "purchase" ? (LIQUID.test(schemeName ?? "") ? [13 * 60, "1:00 pm"] : [14 * 60 + 30, "2:30 pm"]) : [15 * 60, "3:00 pm"];
  if (weekend) return "NSE takes this on the next working day.";
  if (mins >= limit) return `Today's ${text} cut-off has passed, so NSE takes it as the next working day's order.`;
  return kind === "purchase"
    ? `Cut-off today: ${text}. The client must approve and the money must reach NSE by then for today's NAV.`
    : `Cut-off today: ${text}. The client must approve by then for today's NAV.`;
}
