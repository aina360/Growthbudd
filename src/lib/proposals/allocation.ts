/**
 * The client's asset mix today and once the proposal is acted on — PURE
 * (builder, proposal page, client link, PDF all draw it).
 *
 * "After" adds the one-time money, the first 12 SIP instalments and 12
 * months of STP transfers, moves a switch or a repurchase from one class to
 * the other and takes a redemption out. A SIP that goes up adds a year of the
 * extra; one that stops or goes down changes nothing already invested, so it is
 * left out. Market movement is ignored, and SWP / insurance
 * lines are left out — it is a picture of where the money sits, not a
 * projection.
 */

import type { ProposalLineItem } from "@/db/schema/proposals";
import { capClass, type CapClass } from "./settings-core";
import { isLeaving, itemExitAmount, itemMonthly, itemOneTime, itemSipRaised, recommendationType } from "./items";
import { heldTogether, memberIdOf, type ProposalPeople } from "./members-core";

export const ALLOC_ORDER: CapClass[] = ["equity", "hybrid", "debt", "gold", "other"];
export const ALLOC_LABEL: Record<CapClass, string> = {
  equity: "Equity", hybrid: "Hybrid", debt: "Debt", gold: "Gold", other: "Other",
};

export type AllocationView = {
  before: Record<CapClass, number>;
  after: Record<CapClass, number>;
  beforeTotal: number;
  afterTotal: number;
};

const zero = (): Record<CapClass, number> => ({ equity: 0, hybrid: 0, debt: 0, gold: 0, other: 0 });

export function allocationAfter(
  before: Record<string, number> | null | undefined,
  items: Array<ProposalLineItem | any>,
  /** The client's holdings — an "all units" exit with no estimate yet is worth the holding. */
  held?: Array<{ schemeCode: string | null; folioNumber?: string | null; value: number; memberId?: string }> | null
): AllocationView | null {
  const b = zero();
  for (const [k, v] of Object.entries(before ?? {})) {
    const cls = (ALLOC_ORDER as string[]).includes(k) ? (k as CapClass) : "other";
    b[cls] += Number(v) || 0;
  }
  const a = { ...b };
  let moved = false;
  for (const it of items ?? []) {
    if (it?.kind === "mf") {
      const rt = recommendationType(it);
      const from = capClass(it.category, it.schemeName);
      const to = capClass(it.toCategory, it.toSchemeName);
      if (rt === "sip" || rt === "lumpsum" || rt === "sip_change") {
        const add = (itemOneTime(it) ?? 0) + (itemMonthly(it) ?? itemSipRaised(it) ?? 0) * 12;
        if (add > 0) { a[from] += add; moved = true; }
      } else if (rt === "stp") {
        const m = Number(it.monthlyTransfer) || 0;
        const k = Math.min(12, Number(it.numInstallments) || 12);
        if (m > 0) { a[from] -= m * k; a[to] += m * k; moved = true; }
      } else if (isLeaving(rt)) {
        const out = itemExitAmount(it) ?? (it.allUnits ? heldValue(held, it) : 0);
        if (out > 0) {
          a[from] -= out;
          if (rt !== "redeem") a[to] += out;
          moved = true;
        }
      }
    } else if (it?.kind === "pms" || it?.kind === "aif" || it?.kind === "other") {
      const add = itemOneTime(it) ?? 0;
      if (add > 0) { a.other += add; moved = true; }
    }
  }
  for (const k of ALLOC_ORDER) a[k] = Math.max(0, a[k]);
  const beforeTotal = ALLOC_ORDER.reduce((s, k) => s + b[k], 0);
  const afterTotal = ALLOC_ORDER.reduce((s, k) => s + a[k], 0);
  if (!moved || afterTotal <= 0) return null;
  return { before: b, after: a, beforeTotal, afterTotal };
}

/** The mix of everyone the lines are for, today and after. */
export function proposalAllocation(people: ProposalPeople, items: any[]): AllocationView | null {
  const held = heldTogether(items, people);
  return allocationAfter(held?.allocation, items, held?.schemes);
}

function heldValue(held: Parameters<typeof allocationAfter>[2], it: any): number {
  const code = it?.schemeCode ? String(it.schemeCode) : null;
  if (!code) return 0;
  const who = memberIdOf(it);
  const rows = (held ?? []).filter((h) => h.schemeCode === code && (!who || !h.memberId || h.memberId === who) && (!it.folioNumber || !h.folioNumber || h.folioNumber === it.folioNumber));
  return rows.reduce((s, h) => s + (Number(h.value) || 0), 0);
}

/** Share of the total, rounded; 0 when the total is 0. */
export const sharePct = (v: number, total: number) => (total > 0 ? Math.round((v / total) * 100) : 0);
