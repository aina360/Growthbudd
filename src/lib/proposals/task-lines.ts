/**
 * A proposal's lines as rows of a task's request table — PURE.
 *
 * What the client accepted (or every line, before they answer) becomes the
 * Financial task Operations works from: scheme, folio, amount and family member
 * already in place, so nobody types them twice. A redeem & repurchase is two
 * rows, because it is two transactions, each naming the other. Insurance goes
 * to an Insurance task; products no request covers (an FD, a bond) are named in
 * the task's description instead of being dropped.
 */

import type { TableLine } from "@/lib/tasks/request-table-rules";
import { frequenciesFor } from "@/lib/tasks/request-types";
import type { HeldScheme } from "./snapshot";
import { itemExitAmount, itemHeadline, itemName, recommendationType } from "./items";

export type TaskCategoryPart = "financial" | "insurance";
export type TaskRow = Partial<TableLine> & { requestKey: string; investorId: string };

export type ProposalTaskRows = {
  financial: TaskRow[];
  insurance: TaskRow[];
  /** Lines no request type covers, in words. */
  other: string[];
};

const inr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;
const num = (v: unknown): number | undefined => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) && n > 0 ? n : undefined;
};
/** The task table takes 1 to 28; a SIP running later in the month is left to pick. */
const day = (v: unknown) => {
  const d = Number(v);
  return Number.isInteger(d) && d >= 1 && d <= 28 ? { sipDay: String(d) } : {};
};
const note = (...parts: Array<string | number | null | undefined | false>) => {
  const s = parts.filter(Boolean).join(" · ");
  return s ? { note: s.slice(0, 200) } : {};
};

export function proposalTaskRows(
  products: any[],
  opts: {
    /** Whose a line is when it names no member. */
    clientId: string;
    /** Indices the client took; null = every line. */
    acceptedItems?: number[] | null;
    /** What a person already holds, for "Additional purchase" and its folio. */
    heldOf?: (investorId: string) => HeldScheme[];
  },
): ProposalTaskRows {
  const out: ProposalTaskRows = { financial: [], insurance: [], other: [] };
  const take = opts.acceptedItems ? new Set(opts.acceptedItems) : null;

  (products ?? []).forEach((it, i) => {
    if (!it || (take && !take.has(i))) return;
    const investorId: string = it.memberId || opts.clientId;
    const goal = String(it.goal ?? "").trim() && `Goal: ${String(it.goal).trim()}`;
    const scheme = {
      investorId,
      schemeName: String(it.schemeName ?? "").trim(),
      ...(it.schemeCode ? { schemeCode: String(it.schemeCode) } : {}),
      ...(it.amcName ? { amcName: String(it.amcName) } : {}),
      ...(it.category ? { assetCategory: String(it.category) } : {}),
      ...(it.folioNumber ? { folio: String(it.folioNumber) } : {}),
    };
    // Buying: into a folio they already have when there is exactly one of that scheme.
    const buy = (s: typeof scheme, amount: number | undefined, ...notes: Array<string | false | undefined>): TaskRow => {
      const same = (opts.heldOf?.(investorId) ?? []).filter((h) => (s.schemeCode ? h.schemeCode === s.schemeCode : h.schemeName === s.schemeName));
      const held = s.folio ? null : same.length === 1 ? same[0] : null;
      const own = !!s.folio || same.length > 0;
      return {
        ...s,
        ...(held ? { schemeName: held.schemeName, ...(held.folioNumber ? { folio: held.folioNumber } : {}) } : {}),
        requestKey: own ? "additional_purchase" : "purchase",
        ...(amount ? { amount } : {}),
        ...note(...notes),
      };
    };

    if (it.kind === "mf") {
      const rt = recommendationType(it) ?? "sip";
      const into = {
        investorId,
        schemeName: String(it.toSchemeName ?? "").trim(),
        ...(it.toSchemeCode ? { schemeCode: String(it.toSchemeCode) } : {}),
        ...(it.toAmcName ? { amcName: String(it.toAmcName) } : {}),
        ...(it.toCategory ? { assetCategory: String(it.toCategory) } : {}),
      } as typeof scheme;
      const from = { fromSchemeName: scheme.schemeName, ...(scheme.schemeCode ? { fromSchemeCode: scheme.schemeCode } : {}), ...(scheme.folio ? { folio: scheme.folio } : {}) };
      const exit = it.allUnits ? { allUnits: true } : num(it.amount) ? { amount: num(it.amount) } : {};

      if (rt === "sip") {
        const sip = num(it.monthlyAmount), lump = num(it.lumpsum);
        if (sip || !lump) {
          out.financial.push({
            ...scheme, requestKey: "sip_registration", ...(sip ? { amount: sip } : {}), frequency: "monthly", ...day(it.sipDay),
            ...note(num(it.sipTermYears) && `${it.sipTermYears} years`, num(it.stepUpPct) && `Step-up ${it.stepUpPct}% a year`, goal),
          });
        }
        if (lump) out.financial.push(buy(scheme, lump, "Starting lumpsum", goal));
      } else if (rt === "lumpsum") {
        out.financial.push(buy(scheme, num(it.lumpsum), goal));
      } else if (rt === "swp") {
        out.financial.push({
          ...scheme, requestKey: "swp", ...(num(it.monthlyWithdrawal) ? { amount: num(it.monthlyWithdrawal) } : {}), frequency: "monthly", ...day(it.sipDay),
          ...note(num(it.swpPeriodMonths) && `${it.swpPeriodMonths} months`, goal),
        });
      } else if (rt === "stp") {
        out.financial.push({
          ...into, ...from, requestKey: "stp", ...(num(it.monthlyTransfer) ? { amount: num(it.monthlyTransfer) } : {}), frequency: "monthly", ...day(it.sipDay),
          ...note(num(it.numInstallments) && `${it.numInstallments} instalments`, goal),
        });
      } else if (rt === "switch") {
        out.financial.push({ ...into, ...from, requestKey: "switch", ...exit });
      } else if (rt === "redeem") {
        out.financial.push({ ...scheme, requestKey: "redemption", ...exit });
      } else if (rt === "redeem_repurchase") {
        const target = into.schemeName || "the new scheme";
        out.financial.push({ ...scheme, requestKey: "redemption", ...exit, ...note(`Step 1 of 2: the money then goes into ${target}`) });
        out.financial.push(
          buy(into, it.allUnits ? undefined : itemExitAmount(it) ?? undefined, `Step 2 of 2: after the redemption from ${itemName(it)} is credited${it.allUnits && itemExitAmount(it) ? ` (about ${inr(itemExitAmount(it)!)})` : ""}`),
        );
      } else if (rt === "sip_stop") {
        out.financial.push({ ...scheme, requestKey: "sip_stop", ...(num(it.sipAmount) ? { amount: num(it.sipAmount) } : {}) });
      } else if (rt === "sip_change") {
        const was = num(it.sipAmount), now = num(it.newSipAmount) ?? was;
        const moved = it.sipDay && Number(it.sipDay) !== Number(it.sipDayNow);
        out.financial.push({
          ...scheme, requestKey: "sip_modification", ...(now ? { amount: now } : {}), ...(frequenciesFor("sip_modification").some(([k]) => k === (it.sipFrequency || "monthly")) ? { frequency: it.sipFrequency || "monthly" } : {}), ...day(it.sipDay ?? it.sipDayNow),
          ...note(was && now !== was && `Now ${inr(was)}, change to ${inr(now!)}`, moved && `Move to day ${it.sipDay}${it.sipDayNow ? ` from day ${it.sipDayNow}` : ""}`),
        });
      }
    } else if (it.kind === "pms" || it.kind === "aif") {
      out.financial.push({
        investorId, requestKey: it.kind, schemeName: itemName(it),
        ...(it.manager ? { amcName: String(it.manager) } : {}),
        ...(num(it.proposedAmount) ? { amount: num(it.proposedAmount) } : {}),
      });
    } else if (it.kind === "insurance") {
      const type = String(it.policyType ?? "");
      out.insurance.push({
        investorId, requestKey: "ins_new_policy",
        ...(type && type !== "other" ? { insuranceType: type } : {}),
        ...(num(it.annualPremium) ? { amount: num(it.annualPremium) } : {}),
        ...note(it.insurer, it.policyName, num(it.sumAssured) && `Sum assured ${inr(Number(it.sumAssured))}`, num(it.termYears) && `${it.termYears} years`),
      });
    } else {
      out.other.push(`${itemHeadline(it)}${num(it.amount) ? `: ${inr(Number(it.amount))}` : ""}`);
    }
  });
  return out;
}
