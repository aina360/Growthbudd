/**
 * Everything the Goals pages of the client login draw, for one client: each
 * goal with its verdict (lib/client-portal/goal-gps), the investments that
 * fuel it, the investments still free to link, and the next SIP debit.
 *
 * A goal's value and SIP are the columns the CRM keeps (recomputeOneGoal runs
 * on every link change and nightly), and its return is the CRM's glide-path
 * rate for today, so the client's status is the RM's status. Callers are
 * inside withTenant and have checked the client may see `investorId`.
 */
import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { rowsOf, type Num, type When } from "./rows";
import { pctOf, type Alloc } from "./data";
import { monthsBetween } from "@/lib/goal-planning/calc";
import { effectiveGlideReturn, type GlidePath } from "@/lib/goal-planning/glide-path";
import { monthlySipAmount } from "@/lib/metrics/sip";
import { verdict, type Verdict } from "./goal-gps";

export type GpsFund = {
  kind: "folio" | "sip";
  id: string;
  label: string;
  detail: string;
  /** Folio: value today. SIP: monthly amount. Of the whole holding. */
  amount: number;
  /** Share of it this goal takes (linked) or still free (unlinked), %. */
  pct: number;
};

export type GpsGoal = Verdict & {
  id: string;
  name: string;
  category: string;
  target: number;
  targetDate: string;
  /** When the goal began: started_on, else the day it was added. */
  startedOn: string;
  monthsLeft: number;
  value: number;
  sip: number;
  ratePct: number;
  /** A status someone set by hand (on hold). */
  onHold: boolean;
  funds: GpsFund[];
};

export type GoalGps = {
  goals: GpsGoal[];
  /** Investments with some share not yet given to a goal. */
  free: GpsFund[];
  /** The goals' current links, to add one without losing the rest. */
  links: Record<string, { folios: Array<{ id: string; pct: number }>; sips: Array<{ id: string; pct: number }> }>;
  nextSip: { on: string; amount: number; scheme: string } | null;
};

const GLIDES: readonly GlidePath[] = ["none", "conservative", "moderate", "aggressive"];
const day = (v: When) => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));

export async function loadGoalGps(tx: Tx, investorId: string, now: Date = new Date()): Promise<GoalGps> {
  // One transaction runs one query at a time: sequential, never Promise.all.
  const goalRows = rowsOf<{
    id: string; name: string; category: string; target_amount: Num; target_date: When; started_on: When; created_at: When;
    current_value: Num; existing_monthly_sip: Num; monthly_contribution: Num; expected_return: Num; glide_path: string | null; status: string;
    linked_folios: string[] | null; linked_sips: string[] | null; folio_allocations: Alloc[] | null; sip_allocations: Alloc[] | null;
  }>(await tx.execute(sql`
    SELECT id, name, category, target_amount, target_date, started_on, created_at, current_value, existing_monthly_sip,
           monthly_contribution, expected_return, glide_path, status, linked_folios, linked_sips, folio_allocations, sip_allocations
      FROM goals
     WHERE investor_id = ${investorId}::uuid AND status <> 'abandoned'
     ORDER BY target_date`));
  const folioRows = rowsOf<{ id: string; folio_number: string | null; amc_name: string | null; aum: Num; schemes: Array<{ schemeName?: string; value?: Num; units?: Num }> | null }>(
    await tx.execute(sql`
      SELECT id, folio_number, amc_name, aum, schemes FROM folios
       WHERE investor_id = ${investorId}::uuid AND closed_at IS NULL ORDER BY aum DESC NULLS LAST`));
  const sipRows = rowsOf<{ id: string; scheme_name: string | null; folio_number: string | null; amount: Num; frequency: string | null; status: string; next_installment_at: When }>(
    await tx.execute(sql`
      SELECT id, scheme_name, folio_number, amount, frequency, status, next_installment_at FROM sips
       WHERE investor_id = ${investorId}::uuid AND status IN ('active', 'paused', 'pending') ORDER BY amount DESC`));

  const folios = folioRows.map((f) => {
    const held = Array.isArray(f.schemes) ? f.schemes.filter((x) => Number(x?.value ?? x?.units ?? 0) > 0) : [];
    // One scheme in the folio: call it by the scheme, which is what a client recognises.
    const one = held.length === 1 && held[0].schemeName ? held[0].schemeName : null;
    return {
      id: f.id, amount: Number(f.aum ?? 0),
      label: one ?? f.amc_name ?? "Folio",
      detail: [one ? f.amc_name : held.length > 1 ? `${held.length} schemes` : null, `Folio ${f.folio_number ?? "—"}`].filter(Boolean).join(" · "),
    };
  });
  const sips = sipRows.map((s) => ({
    id: s.id, amount: monthlySipAmount(s.amount, s.frequency), label: s.scheme_name ?? "SIP",
    detail: `SIP${s.status === "active" ? "" : ` (${s.status})`} · folio ${s.folio_number ?? "—"}`,
    active: s.status === "active", nextOn: day(s.next_installment_at),
  }));

  const goals: GpsGoal[] = [];
  const links: GoalGps["links"] = {};
  for (const g of goalRows) {
    const targetDate = day(g.target_date) ?? now.toISOString().slice(0, 10);
    const monthsLeft = Math.max(0, monthsBetween(now, new Date(targetDate)));
    const ratePct = effectiveGlideReturn(g.expected_return != null ? Number(g.expected_return) : 12, monthsLeft / 12, GLIDES.find((x) => x === g.glide_path) ?? "none");
    const value = Number(g.current_value ?? 0);
    const sip = Number(g.existing_monthly_sip ?? g.monthly_contribution ?? 0);
    const target = Number(g.target_amount ?? 0);
    const funds: GpsFund[] = [];
    const mine = { folios: [] as Array<{ id: string; pct: number }>, sips: [] as Array<{ id: string; pct: number }> };
    for (const f of folios) {
      const pct = pctOf(f.id, g.linked_folios, g.folio_allocations, "folioId");
      if (pct > 0) { funds.push({ kind: "folio", id: f.id, label: f.label, detail: f.detail, amount: f.amount, pct }); mine.folios.push({ id: f.id, pct }); }
    }
    for (const s of sips) {
      const pct = pctOf(s.id, g.linked_sips, g.sip_allocations, "sipId");
      if (pct > 0) { funds.push({ kind: "sip", id: s.id, label: s.label, detail: s.detail, amount: s.amount, pct }); mine.sips.push({ id: s.id, pct }); }
    }
    links[g.id] = mine;
    goals.push({
      ...verdict({ value, sip, ratePct }, target, monthsLeft),
      id: g.id, name: g.name, category: g.category, target, targetDate,
      startedOn: day(g.started_on) ?? day(g.created_at) ?? targetDate,
      monthsLeft, value, sip, ratePct, onHold: g.status === "on_hold", funds,
    });
  }

  const taken = (kind: "folio" | "sip", id: string) =>
    goalRows.reduce((s, g) => s + (kind === "folio" ? pctOf(id, g.linked_folios, g.folio_allocations, "folioId") : pctOf(id, g.linked_sips, g.sip_allocations, "sipId")), 0);
  const free: GpsFund[] = [
    ...folios.filter((f) => f.amount > 0).map((f) => ({ kind: "folio" as const, id: f.id, label: f.label, detail: f.detail, amount: f.amount, pct: Math.max(0, 100 - taken("folio", f.id)) })),
    ...sips.filter((s) => s.active && s.amount > 0).map((s) => ({ kind: "sip" as const, id: s.id, label: s.label, detail: s.detail, amount: s.amount, pct: Math.max(0, 100 - taken("sip", s.id)) })),
  ].filter((x) => x.pct > 0);

  const today = now.toISOString().slice(0, 10);
  const next = sips.filter((s) => s.active && s.nextOn && s.nextOn >= today).sort((a, b) => a.nextOn!.localeCompare(b.nextOn!))[0];
  return { goals, free, links, nextSip: next ? { on: next.nextOn!, amount: next.amount, scheme: next.label } : null };
}
