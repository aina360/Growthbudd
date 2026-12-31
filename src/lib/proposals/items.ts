/**
 * How a proposal recommendation is named, labelled and added up — everywhere.
 *
 * The client's approval page, the RM's builder, the PDF, the pipeline totals
 * and the execution matcher all have to agree on what "₹15,000/mo SIP" means
 * for one line. Plain module (no "use client"), so server and client code can
 * both call it.
 */

import type { ProposalLineItem, RecommendationType } from "@/db/schema/proposals";
import { monthlySipAmount } from "@/lib/metrics/sip-frequency";

export const RT_LABEL: Record<RecommendationType, string> = {
  sip: "SIP", lumpsum: "Lumpsum", swp: "SWP", stp: "STP", switch: "Switch", redeem: "Redeem",
  redeem_repurchase: "Redeem & repurchase", sip_stop: "Stop SIP", sip_change: "Change SIP",
};

/** Money leaves a scheme the client holds. */
export const isLeaving = (rt: string | null | undefined): boolean => rt === "switch" || rt === "redeem" || rt === "redeem_repurchase";
/** Money goes into a second scheme (toSchemeName). */
export const goesInto = (rt: string | null | undefined): boolean => rt === "stp" || rt === "switch" || rt === "redeem_repurchase";
/** The line changes what the client already has, rather than adding money. */
export const isPortfolioChange = (rt: string | null | undefined): boolean => isLeaving(rt) || aboutSip(rt);
/** The line acts on one of their running SIPs. */
export const aboutSip = (rt: string | null | undefined): boolean => rt === "sip_stop" || rt === "sip_change";

const inr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;
const num = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v) : (v as number);
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? n : null;
};

/** "5th", "22nd": a SIP day in words; null for no day. */
export function sipDayText(day: unknown): string | null {
  const d = Number(day);
  if (!Number.isInteger(d) || d < 1 || d > 31) return null;
  const end = d % 10 === 1 && d !== 11 ? "st" : d % 10 === 2 && d !== 12 ? "nd" : d % 10 === 3 && d !== 13 ? "rd" : "th";
  return `${d}${end}`;
}

/** The product's own name, whichever kind it is. */
export function itemName(item: ProposalLineItem | any): string {
  return String(
    item?.schemeName ?? item?.policyName ?? item?.strategyName ?? item?.fundName ?? item?.productName ?? "Recommendation"
  ).trim() || "Recommendation";
}

/** For MF lines: SIP unless said otherwise (the default the old form assumed). */
export function recommendationType(item: ProposalLineItem | any): RecommendationType | null {
  if (item?.kind !== "mf") return null;
  const t = item.recommendationType as RecommendationType | undefined;
  if (t === "sip" || t === "lumpsum" || t === "swp" || t === "stp" || t === "switch" || t === "redeem" || t === "redeem_repurchase" || t === "sip_stop" || t === "sip_change") return t;
  // Older lines carry no type: a lumpsum with no monthly amount is a lumpsum.
  return num(item.lumpsum) && !num(item.monthlyAmount) ? "lumpsum" : "sip";
}

/** Short badge text: the MF type (RT_LABEL), or Insurance / PMS / AIF / Other. */
export function itemKindLabel(item: ProposalLineItem | any): string {
  const rt = recommendationType(item);
  if (rt) return RT_LABEL[rt];
  return { insurance: "Insurance", pms: "PMS", aif: "AIF", other: "Other" }[item?.kind as string] ?? "Other";
}

/** A line with no scheme picked, or no name typed. */
export function isUnnamed(item: ProposalLineItem | any): boolean {
  return itemName(item) === "Recommendation";
}

const MISSING_NAME: Record<string, string> = {
  mf: "has no scheme selected. Pick one from the list",
  insurance: "has no policy name. Type one",
  pms: "has no strategy name. Type one",
  aif: "has no fund name. Type one",
  other: "has no product name. Type one",
};

/** Says WHICH lines have no name, by their number on the Recommend step; null when all have one. */
export function unnamedLinesMessage(items: Array<ProposalLineItem | any>): string | null {
  const bad = items.map((it, i) => ({ it, n: i + 1 })).filter(({ it }) => isUnnamed(it));
  if (!bad.length) return null;
  if (bad.length === 1) {
    const { it, n } = bad[0];
    return `Line ${n} (${itemKindLabel(it)}) ${MISSING_NAME[it?.kind as string] ?? MISSING_NAME.other}, or remove the line.`;
  }
  const names = bad.map(({ it, n }) => `${n} (${itemKindLabel(it)})`);
  return `Lines ${names.slice(0, -1).join(", ")} and ${names[names.length - 1]} have no scheme or product name. Fill them in, or remove them.`;
}

/** Money going in each month (SIP), or null. */
export function itemMonthly(item: ProposalLineItem | any): number | null {
  return recommendationType(item) === "sip" ? num(item.monthlyAmount) : null;
}

/** Money going in once (lumpsum, PMS, AIF, other), or null. */
export function itemOneTime(item: ProposalLineItem | any): number | null {
  const rt = recommendationType(item);
  if (rt === "lumpsum") return num(item.lumpsum);
  if (rt === "sip") return num(item.lumpsum); // a SIP may carry a starting lumpsum
  if (item?.kind === "pms" || item?.kind === "aif") return num(item.proposedAmount);
  if (item?.kind === "other") return num(item.amount);
  return null;
}

/** The rupees a switch / redemption / repurchase acts on: the amount, or for "all units"
 *  the value the server estimated (null when not known). */
export function itemExitAmount(item: ProposalLineItem | any): number | null {
  const rt = recommendationType(item);
  if (!isLeaving(rt)) return null;
  return item.allUnits ? num(item.taxEstimate?.amount) : num(item.amount);
}

/** Money taken out (a redemption), or null. */
export function itemRedemption(item: ProposalLineItem | any): number | null {
  return recommendationType(item) === "redeem" ? itemExitAmount(item) : null;
}

/** Money moved between schemes (STP, switch, redeem & repurchase), or null. */
export function itemTransfers(item: ProposalLineItem | any): number | null {
  const rt = recommendationType(item);
  if (rt === "switch" || rt === "redeem_repurchase") return itemExitAmount(item);
  if (rt !== "stp") return null;
  const m = num(item.monthlyTransfer), n = num(item.numInstallments);
  return m && n ? m * n : m;
}

/** What a stopped SIP came to a month, or null. */
export function itemSipStopped(item: ProposalLineItem | any): number | null {
  if (recommendationType(item) !== "sip_stop") return null;
  const a = num(item.sipAmount);
  return a ? monthlySipAmount(a, item.sipFrequency) : null;
}

/** What a changed SIP adds (or, below zero, takes off) a month; null when it is not one, or no amount is known. */
export function itemSipChange(item: ProposalLineItem | any): number | null {
  if (recommendationType(item) !== "sip_change") return null;
  const was = num(item.sipAmount), now = num(item.newSipAmount);
  return was && now ? Math.round((monthlySipAmount(now, item.sipFrequency) - monthlySipAmount(was, item.sipFrequency)) * 100) / 100 : null;
}
/** The extra a month of a SIP that goes up, or null. */
export const itemSipRaised = (item: ProposalLineItem | any): number | null => num(itemSipChange(item));
/** The drop a month of a SIP that goes down, or null. */
export const itemSipReduced = (item: ProposalLineItem | any): number | null => num(-(itemSipChange(item) ?? 0));

/** Nothing new is bought, so there is no risk level to judge: a redemption, a
 *  stopped SIP, and a changed one unless its amount goes up. */
export function buysNothing(item: ProposalLineItem | any): boolean {
  const rt = recommendationType(item);
  return rt === "redeem" || rt === "sip_stop" || (rt === "sip_change" && !itemSipRaised(item));
}

const SIP_EVERY: Record<string, string> = {
  monthly: "/mo", weekly: " a week", fortnightly: " a fortnight", quarterly: " a quarter", half_yearly: " every 6 months", yearly: " a year",
};

/** One human line describing the money: "₹15,000/mo · 10% step-up". */
export function itemAmountText(item: ProposalLineItem | any): string {
  const rt = recommendationType(item);
  const on = sipDayText(item?.sipDay) ? ` on the ${sipDayText(item.sipDay)}` : "";
  if (rt === "sip") {
    const m = num(item.monthlyAmount);
    const parts = [m ? `${inr(m)}/mo${on}` : null, num(item.stepUpPct) ? `${item.stepUpPct}% step-up` : null, num(item.lumpsum) ? `+ ${inr(item.lumpsum)} now` : null];
    return parts.filter(Boolean).join(" · ") || "—";
  }
  if (rt === "lumpsum") return num(item.lumpsum) ? inr(item.lumpsum) : "—";
  if (rt === "swp") {
    const w = num(item.monthlyWithdrawal);
    return w ? `${inr(w)}/mo out${num(item.swpPeriodMonths) ? ` for ${item.swpPeriodMonths} months` : ""}${on}` : "—";
  }
  if (rt === "stp") {
    const m = num(item.monthlyTransfer);
    return m ? `${inr(m)}${num(item.numInstallments) ? ` × ${item.numInstallments}` : "/mo"} into ${item.toSchemeName ?? "the target scheme"}${on}` : "—";
  }
  if (rt === "sip_stop") {
    const a = num(item.sipAmount);
    return a ? `${inr(a)}${SIP_EVERY[item.sipFrequency ?? "monthly"] ?? "/mo"} stops` : "SIP stops";
  }
  if (rt === "sip_change") {
    const was = num(item.sipAmount), now = num(item.newSipAmount), every = SIP_EVERY[item.sipFrequency ?? "monthly"] ?? "/mo";
    const amount = was && now && was !== now ? `${inr(was)} → ${inr(now)}${every}` : now ?? was ? `${inr((now ?? was)!)}${every}` : "";
    return `${amount}${on}` || "—";
  }
  if (isLeaving(rt)) {
    const a = item.allUnits ? "All units" : num(item.amount) ? inr(item.amount) : null;
    if (!a) return "—";
    return rt === "redeem" ? `${a} out` : `${a} into ${item.toSchemeName || "the new scheme"}`;
  }
  if (item?.kind === "insurance") {
    const sa = num(item.sumAssured), pr = num(item.annualPremium);
    return [sa ? `${inr(sa)} cover` : null, pr ? `${inr(pr)}/yr premium` : null].filter(Boolean).join(" · ") || "—";
  }
  const one = itemOneTime(item);
  return one ? inr(one) : "—";
}

/** AMFI riskometer level in words, or null. */
export function itemRiskLabel(item: ProposalLineItem | any): string | null {
  const r = item?.riskRating as string | undefined;
  if (!r) return null;
  return r.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

/**
 * What a line says when only its name fits (an email's list, "accepted: …").
 * A bare scheme name reads as "buy this", so a line that leaves a scheme says so.
 */
export function itemHeadline(item: ProposalLineItem | any): string {
  const rt = recommendationType(item), name = itemName(item);
  const what =
    rt === "sip_stop" ? `Stop the SIP in ${name}`
    : rt === "sip_change" ? `${itemSipRaised(item) ? "Raise" : itemSipReduced(item) ? "Reduce" : "Change"} the SIP in ${name}`
    : rt === "redeem" ? `Redeem from ${name}`
    : isLeaving(rt) ? `${rt === "switch" ? "Switch" : "Redeem and repurchase"}: ${name} → ${item?.toSchemeName || "the new scheme"}`
    : name;
  const who = item?.memberId ? String(item.memberName ?? "").trim() : "";
  return who ? `${what} (for ${who})` : what;
}

/** Totals across a set of lines — what the builder footer and pipeline show. */
export function totals(items: Array<ProposalLineItem | any>): { monthly: number; oneTime: number; transfers: number; redemptions: number; sipStopped: number; sipRaised: number; sipReduced: number } {
  let monthly = 0, oneTime = 0, transfers = 0, redemptions = 0, sipStopped = 0, sipRaised = 0, sipReduced = 0;
  for (const it of items) {
    monthly += itemMonthly(it) ?? 0;
    oneTime += itemOneTime(it) ?? 0;
    transfers += itemTransfers(it) ?? 0;
    redemptions += itemRedemption(it) ?? 0;
    sipStopped += itemSipStopped(it) ?? 0;
    sipRaised += itemSipRaised(it) ?? 0;
    sipReduced += itemSipReduced(it) ?? 0;
  }
  return { monthly, oneTime, transfers, redemptions, sipStopped, sipRaised, sipReduced };
}

/** One rupee figure for "how big is this proposal": a year of SIP (new, or the rise in an existing one) + one-time money. */
export function proposalValue(items: Array<ProposalLineItem | any>): number {
  const t = totals(items);
  return (t.monthly + t.sipRaised) * 12 + t.oneTime;
}
