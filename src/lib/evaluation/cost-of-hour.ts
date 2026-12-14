/**
 * The cost of your hour — what one hour of an MFD's time is worth, and how much
 * of the month goes on work that grows the book. Pure maths, no React, no data.
 *
 *  - Income: trail on today's AUM for a year, plus trail on this year's new SIPs
 *    (a SIP book is built up over the year, so on average half of its year
 *    of trail is earned in the year it starts).
 *      yearly income = AUM x trail % + SIP book x 12 x trail % / 2
 *  - Hour value = yearly income / 12 / hours you plan to work in a month.
 *  - Leverage score (0 to 100): every activity has a weight for how much it keeps
 *    paying after the hour is over (selling, building a team, looking after
 *    clients: high; forms and interruptions: low). Score = weighted share of your
 *    hours. The weights are a judgement, written down below so they can be argued with.
 *  - Par for the book: bigger books need to be run more like a business, so the
 *    bar rises with size: 40 + 10 x log10(AUM in crore), kept between 30 and 85
 *    (a 100 Cr book: 60).
 *
 * The income, hour value and SIP figures match the reference sheet this was built
 * from (pinned in tests/evaluation-cost-of-hour.test.ts). The score and the
 * activity list are this CRM's own.
 */

export type ActivityGroupKey = "growth" | "retention" | "running";

export type Activity = {
  key: string;
  group: ActivityGroupKey;
  label: string;
  /** 0 to 1: how much of this hour keeps paying after the hour is over. */
  weight: number;
  defaultHours: number;
  maxHours: number;
};

export const GROUPS: { key: ActivityGroupKey; title: string; subtitle: string }[] = [
  { key: "growth", title: "Growth", subtitle: "Hours that build the book" },
  { key: "retention", title: "Looking after clients", subtitle: "Hours that protect the book" },
  { key: "running", title: "Running the desk", subtitle: "Hours that keep things moving" },
];

export const ACTIVITIES: Activity[] = [
  { key: "prospecting", group: "growth", label: "Prospecting and referral meetings", weight: 1, defaultHours: 25, maxHours: 80 },
  { key: "first_meetings", group: "growth", label: "First meetings: goals, advice, why you", weight: 1, defaultHours: 10, maxHours: 60 },
  { key: "team", group: "growth", label: "Hiring, training and reviewing your team", weight: 1, defaultHours: 28, maxHours: 80 },
  { key: "content", group: "growth", label: "Content, social media and brand", weight: 1, defaultHours: 2, maxHours: 40 },

  { key: "reviews", group: "retention", label: "Portfolio review meetings", weight: 1, defaultHours: 20, maxHours: 80 },
  { key: "calls", group: "retention", label: "Client calls and WhatsApp queries", weight: 0.8, defaultHours: 12, maxHours: 60 },
  { key: "research", group: "retention", label: "Fund research and product selection", weight: 0.7, defaultHours: 1, maxHours: 40 },
  { key: "events", group: "retention", label: "Client events and thank-you calls", weight: 1, defaultHours: 6, maxHours: 40 },
  { key: "complaints", group: "retention", label: "Complaints and escalations", weight: 0.5, defaultHours: 4, maxHours: 40 },

  { key: "forms", group: "running", label: "Forms, KYC and transaction entry", weight: 0.25, defaultHours: 10, maxHours: 80 },
  { key: "followups", group: "running", label: "Chasing rejected SIPs and mandates", weight: 0.4, defaultHours: 4, maxHours: 40 },
  { key: "compliance", group: "running", label: "Compliance, audits and record keeping", weight: 0.4, defaultHours: 6, maxHours: 40 },
  { key: "interruptions", group: "running", label: "Email, calls and other interruptions", weight: 0.2, defaultHours: 4, maxHours: 40 },
];

export type CostOfHourInputs = {
  aum: number;
  sipBookPerMonth: number;
  trailPct: number;
  hoursPerMonth: number;
  /** hours by activity key (a missing key counts as 0) */
  hours: Record<string, number>;
};

export const DEFAULT_COST_OF_HOUR: CostOfHourInputs = {
  aum: 1_000_000_000,
  sipBookPerMonth: 5_000_000,
  trailPct: 0.75,
  hoursPerMonth: 132,
  hours: Object.fromEntries(ACTIVITIES.map((a) => [a.key, a.defaultHours])),
};

export type Income = {
  fromAum: number;
  fromNewSips: number;
  yearly: number;
  monthly: number;
  /** Rupees for one hour; 0 when no hours are set. */
  hourValue: number;
  /** New-SIP share of yearly income, 0 to 1. */
  sipShare: number;
};

export function income(i: Pick<CostOfHourInputs, "aum" | "sipBookPerMonth" | "trailPct" | "hoursPerMonth">): Income {
  const rate = i.trailPct / 100;
  const fromAum = i.aum * rate;
  const fromNewSips = (i.sipBookPerMonth * 12 * rate) / 2;
  const yearly = fromAum + fromNewSips;
  const monthly = yearly / 12;
  return {
    fromAum,
    fromNewSips,
    yearly,
    monthly,
    hourValue: i.hoursPerMonth > 0 ? monthly / i.hoursPerMonth : 0,
    sipShare: yearly > 0 ? fromNewSips / yearly : 0,
  };
}

export type Band = "trapped" | "stretched" | "leveraged";
export const BANDS: { key: Band; label: string; from: number; to: number }[] = [
  { key: "trapped", label: "Trapped", from: 0, to: 39 },
  { key: "stretched", label: "Stretched", from: 40, to: 59 },
  { key: "leveraged", label: "Leveraged", from: 60, to: 100 },
];

export const bandOf = (score: number): Band => (score >= 60 ? "leveraged" : score >= 40 ? "stretched" : "trapped");

/** The role the score describes. */
export const ROLE_OF: Record<Band, string> = { leveraged: "Owner", stretched: "Operator", trapped: "Employee" };

/** The score a book of this size should be able to reach: 60 for a 100 Cr book. */
export function parForBook(aum: number): number {
  const crore = aum / 1e7;
  if (!(crore > 0)) return 30;
  return Math.round(Math.min(85, Math.max(30, 40 + 10 * Math.log10(crore))));
}

export type HourRow = Activity & { hours: number; cost: number };

export type CostOfHour = {
  income: Income;
  rows: HourRow[];
  groups: { key: ActivityGroupKey; title: string; subtitle: string; hours: number; cost: number; rows: HourRow[] }[];
  allocatedHours: number;
  /** Planned hours minus hours placed (positive: hours not placed yet). */
  unplaced: number;
  /** null until at least one hour is placed. */
  score: number | null;
  band: Band | null;
  par: number;
  /** Hours on work that pays little after the hour is over (weight 0.4 or less), and what they cost. */
  lowHours: number;
  lowCost: number;
};

export function costOfHour(i: CostOfHourInputs): CostOfHour {
  const inc = income(i);
  const rows: HourRow[] = ACTIVITIES.map((a) => {
    const h = Math.max(0, Number(i.hours[a.key]) || 0);
    return { ...a, hours: h, cost: h * inc.hourValue };
  });
  const allocatedHours = rows.reduce((s, r) => s + r.hours, 0);
  const weighted = rows.reduce((s, r) => s + r.hours * r.weight, 0);
  const score = allocatedHours > 0 ? Math.round((weighted / allocatedHours) * 100) : null;
  const low = rows.filter((r) => r.weight <= 0.4);
  const lowHours = low.reduce((s, r) => s + r.hours, 0);
  return {
    income: inc,
    rows,
    groups: GROUPS.map((g) => {
      const gr = rows.filter((r) => r.group === g.key);
      return { ...g, rows: gr, hours: gr.reduce((s, r) => s + r.hours, 0), cost: gr.reduce((s, r) => s + r.cost, 0) };
    }),
    allocatedHours,
    unplaced: i.hoursPerMonth - allocatedHours,
    score,
    band: score === null ? null : bandOf(score),
    par: parForBook(i.aum),
    lowHours,
    lowCost: lowHours * inc.hourValue,
  };
}
