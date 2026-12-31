/** A renewal RFQ: which policies take one and what it starts with. Pure. */

import { GENERAL_POLICY_TYPES } from "@/lib/opportunities/insurance-journey-data";
import { cleanDetails, fieldsFor } from "./core";

/** The choices for raising them by themselves, in days before expiry. */
export const RENEWAL_DAY_CHOICES = [15, 30, 45, 60] as const;
/** The comparison should reach the client this long before the policy ends. */
export const QUOTE_LEAD_DAYS = 7;
const HEALTH = new Set(["health", "critical_illness", "group_health"]);
const NCB = [0, 20, 25, 35, 45, 50];

/** Insurance that is quoted again each year: general and health. A life policy only pays its next premium. */
export const RENEWABLE_TYPES = GENERAL_POLICY_TYPES.map(([k]) => k);
export const productForType = (type: string) => (HEALTH.has(type) ? "health_insurance" : "general_insurance");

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

function members(rows: unknown): string {
  if (!Array.isArray(rows)) return "";
  return rows.map((r) => {
    const name = text(r?.name), more = [text(r?.relation), text(r?.age) || (/^\d{4}-\d{2}-\d{2}/.test(text(r?.dob)) ? `born ${dmy(text(r.dob))}` : "")].filter(Boolean);
    return name && `${name}${more.length ? ` (${more.join(", ")})` : ""}`;
  }).filter(Boolean).join(", ");
}

/** What the old policy already tells the insurer. A blank field stays blank. */
export function renewalDetails(p: OldPolicy, claims: readonly OldClaim[]): Record<string, string> {
  const d = p.details, fuel = text(d.fuelType).toLowerCase();
  return cleanDetails(p.policyType, {
    previous: [p.insurer, p.policyNumber ? `policy ${p.policyNumber}` : "", p.dueOn ? `expires ${dmy(p.dueOn)}` : ""].filter(Boolean).join(", "),
    claims: claims.map((c) => [c.on ? dmy(c.on) : "", c.status.replace(/_/g, " "), c.amount ? `Rs. ${c.amount.toLocaleString("en-IN")}` : ""].filter(Boolean).join(", ")).join("\n"),
    reg_no: d.vehicleRegNo, make_model: [text(d.makeModel), text(d.variant)].filter(Boolean).join(" "), year: d.manufacturingYear,
    fuel: fieldsFor("motor").find((x) => x.key === "fuel")?.options?.find((o) => o.toLowerCase() === fuel),
    idv: d.idv, ncb: nextNcb(d.ncbPercent, claims.length > 0) ?? "",
    members: members(d.insuredMembers),
    plan_type: d.familyFloater === true || d.familyFloater === "Yes" ? "Family floater" : "",
  });
}

/** The day the comparison is due, never in the past. */
export const quoteDueFor = (dueOn: string, today: string) => { const d = addDays(dueOn, -QUOTE_LEAD_DAYS); return d < today ? today : d; };
