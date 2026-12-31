/**
 * What the request for quotes, the insurer's quote and the client's form
 * already say about the cover, written on the policy when it is issued, so
 * nobody types it again and next year's renewal request starts from it. Pure.
 */

import { nextNcb } from "../rfq/renewal-core";
import { TRIP_ENDS_COVER, tripKind } from "./core";

type Bag = Record<string, unknown>;
const text = (v: unknown): string => (typeof v === "string" || typeof v === "number" ? String(v).trim() : "");
const digits = (v: unknown): string => text(v).replace(/[^0-9.]/g, "");
const isDay = (v: string) => /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(v);
const filled = (o: Bag): Bag => Object.fromEntries(Object.entries(o).filter(([, v]) => (Array.isArray(v) ? v.length > 0 : text(v) !== "")));

const FUELS: ReadonlyArray<[RegExp, string]> = [[/hybrid/i, "hybrid"], [/electric|\bev\b/i, "electric"], [/cng|lpg/i, "cng"], [/diesel/i, "diesel"], [/petrol/i, "petrol"]];
const fuelOf = (v: unknown) => FUELS.find(([re]) => re.test(text(v)))?.[1] ?? "";
const coverOf = (v: string) => (/third/i.test(v) ? "third_party" : /^own/i.test(v) ? "od_only" : v ? "comprehensive" : "");
const ADD_ONS: ReadonlyArray<[RegExp, string]> = [
  [/zero dep/i, "zero_dep"], [/engine/i, "engine_protect"], [/roadside/i, "rsa"], [/^ncb/i, "ncb_protect"], [/consumable/i, "consumables"],
  [/return to invoice/i, "return_to_invoice"], [/^key/i, "key_replacement"], [/tyre/i, "tyre_protect"],
];
/** "20%" as the policy form keeps it: 20. Nought is an answer too. */
const ncbOf = (...from: unknown[]) => digits(from.map(text).find((v) => nextNcb(v, false) !== null));

/** From the request and the insurer's quote. */
export function carryFromRfq(policyType: string, asked: Bag, quote: { terms?: Bag | null; covers?: readonly string[] | null } | null): Bag {
  const a = asked, q = quote?.terms ?? {}, covers = quote?.covers ?? [], out: Bag = { addOnsText: covers.join(", ") };
  if (policyType === "motor") {
    Object.assign(out, {
      vehicleRegNo: text(a.reg_no).toUpperCase(), makeModel: [a.make, a.model].map(text).filter(Boolean).join(" ") || text(a.make_model), variant: a.variant, manufacturingYear: digits(a.year),
      fuelType: fuelOf(a.fuel), rtoLocation: a.rto, cubicCapacity: digits(a.cc), seatingCapacity: digits(a.seating), financier: a.financier,
      planVariant: text(a.cover_type).replace("Own Damage (OD) Only", "Own Damage Only").replace("Third Party (TP) Only", "Third Party Only"), coverType: coverOf(text(a.cover_type)),
      ncbPercent: ncbOf(q.ncb, a.ncb), idv: digits(q.idv), previousInsurer: a.prev_insurer, previousPolicyNo: a.prev_policy_no,
      addOns: ADD_ONS.filter(([re]) => covers.some((c) => re.test(c))).map(([, k]) => k),
    });
  } else if (policyType === "travel") {
    Object.assign(out, tripDetails(null, a));
  } else if (policyType === "health") {
    Object.assign(out, { planVariant: a.plan_type, roomRent: text(q.room_rent) || a.room_rent, coPayPercent: digits(q.copay) || digits(a.copay), preExistingWaitingMonths: Number(digits(q.ped_wait)) > 0 ? String(Math.round(Number(digits(q.ped_wait)) * 12)) : "" });
  }
  return filled(out);
}

/** The trip, and that a cover which ends with it is not renewed. The client's own answers come first. */
export function tripDetails(answers: Bag | null, asked: Bag | null): Bag {
  const a = answers ?? {}, d = asked ?? {}, kind = tripKind(answers, asked), day = (...v: unknown[]) => v.map(text).find(isDay) ?? "";
  return filled({
    destination: text(a.destination) || d.destination, tripStart: day(a.depart, d.depart_date), tripEnd: day(a.return, d.return_date),
    tripType: kind === "Annual Multi-Trip" ? "multi" : kind === "Student Travel" ? "student" : "single", planVariant: kind, ...(kind === TRIP_ENDS_COVER ? { renewable: "No" } : {}),
  });
}

export type CarriedNominee = { name: string; relation: string; dob: string; share: string };
/** From the client's form. */
export function carryFromForm(policyType: string, answers: Bag): { details: Bag; nominees: CarriedNominee[] } {
  const a = answers, rows = Array.isArray(a.nominees) ? (a.nominees as Bag[]) : [];
  const nominees = (rows.some((r) => text(r?.name)) ? rows : [{ name: a.nominee_name, relation: a.nominee_relation, dob: a.nominee_dob, share: "100" }])
    .map((r) => ({ name: text(r.name), relation: text(r.relation), dob: isDay(text(r.dob)) ? text(r.dob) : "", share: digits(r.share) })).filter((r) => r.name);
  const details: Bag = policyType === "motor" ? {
    vehicleRegNo: text(a.reg_no).toUpperCase(), makeModel: a.make_model, manufacturingYear: digits(a.mfg_year), fuelType: fuelOf(a.fuel), engineNo: a.engine_no, chassisNo: a.chassis_no,
    cubicCapacity: digits(a.cc), seatingCapacity: digits(a.seats), financier: a.financier, previousInsurer: a.prev_insurer, previousPolicyNo: a.prev_policy_no,
  } : {};
  return { details: filled(details), nominees };
}

/** What the client's form can start with, from the request for quotes. The client still checks it. */
export function formStart(policyType: string, asked: Bag | null | undefined): Bag {
  const d = asked ?? {};
  if (policyType === "motor") return filled({ reg_no: d.reg_no, make_model: [d.make, d.model, d.variant].map(text).filter(Boolean).join(" ") || d.make_model, mfg_year: d.year, fuel: d.fuel, cc: d.cc, seats: d.seating, prev_insurer: d.prev_insurer, prev_policy_no: d.prev_policy_no, prev_expiry: d.prev_expiry });
  if (policyType !== "travel") return {};
  const SUM: Record<string, string> = { 50000: "USD 50,000", 100000: "USD 1,00,000", 250000: "USD 2,50,000", 500000: "USD 5,00,000" };
  return filled({ destination: d.destination, depart: d.depart_date, return: d.return_date, purpose: text(d.purpose) === "Employment" ? "Other" : d.purpose, travel_si: SUM[digits(d.si_usd)], schengen: d.schengen, multi_trip: text(d.trip) ? (text(d.trip) === "Annual Multi-Trip" ? "Yes" : "No") : "" });
}
