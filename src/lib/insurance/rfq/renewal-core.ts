/** A renewal RFQ: which policies take one and what it starts with. Pure. */

import { GENERAL_POLICY_TYPES } from "@/lib/opportunities/insurance-journey-data";
import { cleanDetails, cleanSchedules, fieldsFor, MAKES, productOfType, type Answers, type Schedules } from "./form";

/** The choices for raising them by themselves, in days before expiry. */
export const RENEWAL_DAY_CHOICES = [15, 30, 45, 60] as const;
/** The comparison should reach the client this long before the policy ends. */
export const QUOTE_LEAD_DAYS = 7;
const NCB = [0, 20, 25, 35, 45, 50];

/** Insurance that is quoted again each year: general and health. A life policy only pays its next premium. */
export const RENEWABLE_TYPES = GENERAL_POLICY_TYPES.map(([k]) => k);
export const productForType = productOfType;

export const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
/** Today in India. */
export const istToday = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
export const dmy = (iso: string) => iso.slice(0, 10).split("-").reverse().join("-");

/** One step up after a year with no claim, back to nothing after one. */
export function nextNcb(now: unknown, claimed: boolean): string | null {
  const n = Number(String(now ?? "").replace(/[^0-9.]/g, ""));
  if (String(now ?? "").trim() === "" || !NCB.includes(n)) return null;
  return `${claimed ? 0 : NCB[Math.min(NCB.indexOf(n) + 1, NCB.length - 1)]}%`;
}

export type OldPolicy = {
  policyType: string; policyNumber: string | null; insurer: string; sumAssured: number | null; dueOn: string | null; details: Record<string, unknown>;
};
export type OldClaim = { on: string | null; status: string; amount: number | null };

const text = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v).trim() : "");
const age = (v: { age?: unknown; dob?: unknown }) => {
  if (text(v.age)) return text(v.age);
  const born = text(v.dob).slice(0, 10), now = istToday();
  return /^\d{4}-\d{2}-\d{2}$/.test(born) ? String(Number(now.slice(0, 4)) - Number(born.slice(0, 4)) - (now.slice(5) < born.slice(5) ? 1 : 0)) : "";
};

/** "Maruti Suzuki Swift" → the make and the rest. A make not on the list stays in the model. */
export function splitMakeModel(v: string): { make: string; model: string } {
  const at = MAKES.find((m) => v.toLowerCase().startsWith(`${m.toLowerCase()} `)) ?? MAKES.find((m) => v.toLowerCase().startsWith(`${m.split(/[ -]/)[0].toLowerCase()} `));
  if (!at) return { make: "", model: v };
  const cut = v.toLowerCase().startsWith(at.toLowerCase()) ? at.length : at.split(/[ -]/)[0].length;
  return { make: at, model: v.slice(cut).trim() };
}

/** What the old policy already tells the insurer. A blank field stays blank. */
export function renewalDetails(p: OldPolicy, claims: readonly OldClaim[]): { details: Answers; schedules: Schedules } {
  const d = p.details, fuel = text(d.fuelType).toLowerCase(), vehicle = splitMakeModel(text(d.makeModel));
  const members = Array.isArray(d.insuredMembers) ? d.insuredMembers.filter((x) => text(x?.name)) : [];
  return {
    details: cleanDetails(p.policyType, {
      prev_insurer: p.insurer, prev_policy_no: p.policyNumber, prev_expiry: p.dueOn, claim_taken: claims.length ? "Yes" : "",
      reg_no: d.vehicleRegNo, make: vehicle.make, model: vehicle.model, variant: d.variant, year: d.manufacturingYear,
      fuel: fieldsFor("motor").find((x) => x.key === "fuel")?.options?.find((o) => o.toLowerCase() === fuel),
      idv: text(d.idv) || (p.policyType === "motor" ? p.sumAssured : null), ncb: nextNcb(d.ncbPercent, claims.length > 0) ?? "",
      plan_type: d.familyFloater === true || d.familyFloater === "Yes" || d.planVariant === "Family Floater" ? "Family Floater" : "",
    }),
    schedules: cleanSchedules(p.policyType, {
      health_members: members.map((x) => ({ name: x.name, relation: x.relation, age: age(x) })), travellers: members.map((x) => ({ name: x.name, age: age(x) })),
      claim_history: claims.map((c) => ({ year: c.on?.slice(0, 4), insurer: p.insurer, amount: c.amount ?? "", status: c.status.startsWith("settled") ? "Settled" : c.status === "rejected" ? "Repudiated" : c.status === "withdrawn" ? "Withdrawn" : "Outstanding" })),
    }),
  };
}

/** The day the comparison is due, never in the past. */
export const quoteDueFor = (dueOn: string, today: string) => { const d = addDays(dueOn, -QUOTE_LEAD_DAYS); return d < today ? today : d; };
