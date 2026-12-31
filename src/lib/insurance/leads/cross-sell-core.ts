/**
 * What insurance a client holds and what to offer them next, each a lead in one
 * click (flag "insuranceLeads"). A person and a business are offered different
 * covers. Pure; cross-sell.ts reads the records.
 */

import { clientTypeDef } from "@/lib/investors/client-types";
import { isBusinessType } from "@/lib/investors/business-record";
import { PRODUCTS, productOf } from "../policy-care/core";

/** `product` is a lead product (./core.ts); `covers` the policies that already answer it. */
type Offer = { product: string; covers: readonly string[]; needs?: readonly string[]; reason: string; perPerson?: boolean };

const LIFE = ["Life", "Term", "Endowment", "ULIP", "SISO", "Money Back", "Whole Life", "Pension / Annuity", "Child Plan", "Other life"];
const HEALTH: Offer = { product: "Health", covers: ["Health", "Super Top Up", "Critical Illness"], reason: "No health cover on file" };
const TOP_UP: Offer = { product: "Super Top Up", covers: ["Super Top Up"], needs: ["Health"], reason: "Has a base health policy; a super top-up raises the cover at a low premium" };
const PERSON: readonly Offer[] = [
  HEALTH,
  { product: "Life / Term", covers: LIFE, reason: "No life cover on file" },
  { product: "Personal Accident", covers: ["Personal Accident"], reason: "No personal accident cover", perPerson: true },
  TOP_UP,
  { product: "Householder", covers: ["Householder", "Fire & Property"], reason: "Home and contents not insured" },
];
const BUSINESS: readonly Offer[] = [
  { product: "Workmen Compensation", covers: ["Workmen Compensation"], reason: "Employees not covered under WC" },
  { product: "Group Health Insurance", covers: ["Group Health"], reason: "No group health for employees" },
  { product: "Group Personal Accident", covers: ["Group Personal Accident"], reason: "No group PA for employees" },
  { product: "Fire & Property", covers: ["Fire & Property", "Office Premises"], reason: "Premises and stock not insured" },
  { product: "Liability", covers: ["Liability"], reason: "No liability cover" },
  { product: "Group Term Life", covers: ["Group Term Life"], reason: "No group term life" },
];
const OFFERS = { person: PERSON, business: BUSINESS, minor: [HEALTH, TOP_UP] } as const;
export type ClientKind = keyof typeof OFFERS;

type ClientBits = { name: string; investorCategory?: string | null; customFields?: Record<string, unknown> | null; crossSell?: Record<string, string> | null };
const yes = (v: unknown) => v === true || /^(yes|y|true|1|done|active)$/i.test(String(v ?? "").trim());
const BUSINESS_NAME = /\b(pvt|private|ltd|limited|llp|industries|enterprises|corporation|traders|company)\b/i;

export function clientKind(c: ClientBits): ClientKind {
  if (clientTypeDef(c.investorCategory).kind === "minor") return "minor";
  return clientTypeDef(c.investorCategory).kind === "entity" || isBusinessType(c.investorCategory)
    || yes(c.customFields?.cf_zoho_corporate_insurance) || BUSINESS_NAME.test(c.name) ? "business" : "person";
}

/** The product name of a policy; the name typed on it wins, as several products share a type. */
export function heldProduct(policyType: string, stored: unknown): string {
  const typed = String(stored ?? "").trim().toLowerCase();
  return PRODUCTS.find((p) => p.label.toLowerCase() === typed)?.label ?? productOf(policyType, stored);
}

const FLAGS: Record<string, string> = {
  cf_zoho_health_insurance: "Health", cf_zoho_super_top_up: "Super Top Up", cf_zoho_critical_illness: "Critical Illness",
  cf_zoho_life_insurance: "Life", cf_zoho_ulip: "ULIP", cf_zoho_siso: "SISO", cf_zoho_personal_accident: "Personal Accident",
};
/** Cover the client record says they have, here or elsewhere, without a policy on file. */
export function heldPerRecord(c: ClientBits): string[] {
  const held = Object.entries(FLAGS).filter(([k]) => yes(c.customFields?.[k])).map(([, v]) => v);
  const marked = (k: string) => (c.crossSell?.[k] ?? "").startsWith("held_");
  if (marked("health_insurance")) held.push("Health");
  if (marked("life_insurance")) held.push("Life");
  return held;
}

export type Holding = { product: string; family?: boolean };
/** Cover a family member holds counts too, as on Protection gap, except where each person needs their own. */
export function offersFor(kind: ClientKind, holdings: readonly Holding[]): Array<{ product: string; reason: string }> {
  const has = (names: readonly string[], ownOnly?: boolean) => holdings.some((h) => names.includes(h.product) && !(ownOnly && h.family));
  return OFFERS[kind]
    .filter((o) => !has(o.covers, o.perPerson) && (!o.needs || has(o.needs)))
    .map(({ product, reason }) => ({ product, reason }));
}
