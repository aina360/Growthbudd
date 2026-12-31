/**
 * What the client's form, the request for quotes and the chosen quote already
 * say about the cover, under the policy record's own names, so nobody types it
 * again when the policy is recorded. The client's word comes before the request's. Pure.
 */

type Bag = Record<string, unknown> | null | undefined;
const t = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v).trim() : "");
const day = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : "");
const digits = (v: string) => v.replace(/[^0-9.]/g, "");
/** The policy form's own choices. */
const FUELS: Array<[RegExp, string]> = [[/hybrid/i, "hybrid"], [/cng|lpg/i, "cng"], [/petrol/i, "petrol"], [/diesel/i, "diesel"], [/electric/i, "electric"]];
const COVERS: Array<[RegExp, string]> = [[/own damage/i, "od_only"], [/third party/i, "third_party"], [/package|bundled|comprehensive/i, "comprehensive"]];
const TRIPS: Array<[RegExp, string]> = [[/multi/i, "multi"], [/student/i, "student"], [/single/i, "single"]];
const among = (list: Array<[RegExp, string]>, v: string) => list.find(([re]) => re.test(v))?.[1] ?? "";
/** The client's form asks for the last six characters only; the request may have the whole number. */
const longer = (...v: unknown[]) => v.map(t).sort((x, y) => y.length - x.length)[0].toUpperCase();

/** New with every renewal: these replace what a policy that keeps its number still says from last year. */
const THIS_YEAR = ["idv", "ncbPercent", "tripStart", "tripEnd"];
export type PolicyFacts = { details: Record<string, string>; thisYear: Record<string, string>; nominee: { name: string; relation: string | null; dob: string | null } | null };

export function policyFacts(policyType: string, answers: Bag, asked: Bag, terms: Bag): PolicyFacts {
  const a = answers ?? {}, r = asked ?? {}, q = terms ?? {}, first = (...v: unknown[]) => v.map(t).find(Boolean) ?? "";
  const details: Record<string, string> = {}, put = (key: string, v: string) => { if (v) details[key] = v.slice(0, 200); };
  if (policyType === "motor") {
    put("vehicleRegNo", first(a.reg_no, r.reg_no).toUpperCase());
    put("makeModel", first(a.make_model) || [t(r.make), t(r.model)].filter(Boolean).join(" ") || t(r.make_model));
    put("variant", t(r.variant));
    put("fuelType", among(FUELS, first(a.fuel, r.fuel)));
    put("manufacturingYear", first(a.mfg_year, r.year));
    put("rtoLocation", t(r.rto));
    put("engineNo", longer(a.engine_no, r.engine_no));
    put("chassisNo", longer(a.chassis_no, r.chassis_no));
    put("cubicCapacity", digits(first(a.cc, r.cc)));
    put("seatingCapacity", digits(first(a.seating, r.seating)));
    put("coverType", among(COVERS, t(r.cover_type)));
    // This year's bonus is the one the insurer quoted, else the one asked for.
    put("ncbPercent", digits(first(q.ncb, r.ncb)));
    put("idv", digits(first(q.idv, r.idv)));
    put("financier", first(a.financier, r.financier));
    put("previousInsurer", first(a.prev_insurer, r.prev_insurer));
    put("previousPolicyNo", first(a.prev_policy_no, r.prev_policy_no));
  }
  if (policyType === "travel") {
    const kind = /^yes$/i.test(t(a.multi_trip)) ? "multi" : among(TRIPS, t(r.trip)) || (t(a.multi_trip) ? "single" : "");
    put("tripType", kind);
    put("destination", first(a.destination, r.destination, r.region));
    put("tripStart", day(first(a.depart, r.depart_date)));
    put("tripEnd", day(first(a.return, r.return_date)));
    // A single trip is over when they are home: it is never due again.
    if (kind === "single") details.renewable = "No";
  }
  const name = first(a.nominee_name, r.nominee_name);
  return { details, thisYear: Object.fromEntries(Object.entries(details).filter(([k]) => THIS_YEAR.includes(k))), nominee: name ? { name: name.slice(0, 120), relation: first(a.nominee_relation, r.nominee_relation).slice(0, 40) || null, dob: day(first(a.nominee_dob, r.nominee_dob)) || null } : null };
}
