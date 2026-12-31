/** What the RFQ's PDFs say, before they are drawn (documents.ts). Pure. */

import { type QuoteView, received, type RfqView, typeLabel } from "./core";
import type { Answers, RfqTable, Rows } from "./form";

export type Party = { client: string; mobile: string | null; email: string | null };
export type DocKind = "request" | "comparison" | "quotation";

export const num = (v: unknown): number => Number(String(v ?? "").replace(/[^0-9.]/g, "")) || 0;
export const plain = (v: number) => v.toLocaleString("en-IN", { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 });
export const inr = (v: number) => `₹ ${plain(v)}`;
export const dmy = (v: string | null | undefined) => (/^\d{4}-\d{2}-\d{2}/.test(v ?? "") ? v!.slice(0, 10).split("-").reverse().join("-") : v ?? "");
const upper = (v: string | undefined, or: string) => (v || or).toUpperCase();

const SHORT: Array<[string, string]> = [["digit", "DIGIT"], ["tata", "TATA"], ["bajaj", "BAJAJ"], ["hdfc", "HDFC"], ["icici", "ICICI"], ["reliance", "RELIANCE"], ["future", "FUTURE"], ["sbi", "SBI"], ["new india", "NEW INDIA"], ["national", "NATIONAL"], ["oriental", "ORIENTAL"], ["united", "UNITED"], ["chola", "CHOLA"], ["kotak", "KOTAK"], ["liberty", "LIBERTY"], ["royal", "ROYAL"], ["iffco", "IFFCO"], ["shriram", "SHRIRAM"], ["zuno", "ZUNO"], ["universal", "USGI"]];
/** The insurer as the team writes it over a narrow column. */
export const shortInsurer = (name: string) => SHORT.find(([k]) => name.toLowerCase().includes(k))?.[1] ?? (name.trim().split(/\s+/)[0] ?? "").toUpperCase();
/** Short names, or the whole name where two of them would read the same. */
export function columnNames(quotes: QuoteView[]): string[] {
  const short = quotes.map((q) => shortInsurer(q.insurer));
  return quotes.map((q, i) => (short.filter((s) => s === short[i]).length > 1 ? [q.insurer, q.plan].filter(Boolean).join(", ") : short[i]));
}

const LINE = (r: RfqView) => (r.policyType === "general_other" || r.policyType === "life_other") && r.details.line && r.details.line !== "Other" ? r.details.line : null;
export const categoryOf = (r: RfqView) => LINE(r) ?? typeLabel(r.policyType);
/** What the covers are called on the request, by kind of policy. */
export const coversHeading = (r: RfqView) => (r.policyType === "travel" ? "Covers requested" : r.policyType === "fire" ? "Perils and add-ons requested" : r.policyType === "home" ? "Covers and add-ons requested"
  : LINE(r) === "Group Term Life" ? "Riders requested" : ["workmen_comp", "group_personal_accident", "marine", "general_other"].includes(r.policyType) ? "Extensions requested" : "Add-on covers requested");

/** Sum of count × value, or of the value alone, over the rows of a table. */
const product = (rows: Rows | undefined, value: string, count?: string) => (rows ?? []).reduce((s, x) => s + num(x[value]) * (count ? num(x[count]) : 1), 0);
const people = (rows: Rows | undefined) => product(rows, "count");
export const totalsOf = (r: RfqView) => {
  const s = r.schedules ?? {}, eldest = Math.max(0, ...[...(s.health_members ?? []), ...(s.travellers ?? [])].map((x) => num(x.age)));
  return {
    employees: people(s.wage_cats), wages: product(s.wage_cats, "wages", "count"), members: people(s.member_cats), csi: product(s.member_cats, "csi", "count"),
    lifeMembers: people(s.life_cats), sa: product(s.life_cats, "sa", "count"), assets: product(s.asset_schedule, "si"), home: product(s.home_schedule, "si"),
    insured: (s.health_members ?? []).length, travellers: (s.travellers ?? []).length, eldest,
  };
};

/** The amount a per mille rate is charged on. Wages are asked for by the month; the premium is for the year. */
export function rateBase(r: RfqView): { label: string; amount: number } | null {
  const t = totalsOf(r), d = r.details, si = r.sumInsured ?? 0;
  const [label, amount] = ((): [string, number] => {
    switch (LINE(r) ?? r.policyType) {
      case "workmen_comp": return ["yearly wages", t.wages * 12];
      case "group_personal_accident": return ["total sum insured", t.csi];
      case "Group Term Life": return ["total sum assured", t.sa];
      case "fire": case "burglary": return ["total sum insured", t.assets || si];
      case "home": return ["total sum insured", t.home || si];
      case "Engineering": return ["project value", num(d.project_value)];
      case "Liability": return ["limit (any one year)", num(d.limit_aoy)];
      default: return ["sum insured", si];
    }
  })();
  return amount > 0 ? { label, amount } : null;
}
/** What a term just typed works out to: the rate gives the basic premium, a price for each family the net. Null: nothing to fill. */
export function workedFrom(r: RfqView, key: string, value: string): { basic?: string; net?: string } | null {
  const v = num(value), base = key === "rate" ? rateBase(r)?.amount ?? 0 : 0, families = key === "per_family" && r.policyType === "group_health" ? num(r.details.employees) : 0;
  if (!v) return null;
  return base ? { basic: String(Math.round((base * v) / 1000)) } : families ? { net: String(Math.round(families * v)) } : null;
}

/** A schedule as a table: each row's own total where people are counted, and the total under it. */
export function scheduleTable(t: RfqTable, rows: Rows): { head: string[]; money: boolean[]; rows: string[][]; total: string[] | null } {
  const count = t.columns.find((c) => c.key === "count"), value = t.columns.find((c) => c.kind === "money"), each = count && value;
  const show = (c: RfqTable["columns"][number], v: string) => (!v ? "-" : c.kind ? plain(num(v)) : v);
  const head = [...t.columns.map((c) => c.label), ...(each ? ["Total (₹)"] : [])], money = [...t.columns.map((c) => !!c.kind), ...(each ? [true] : [])];
  const total = !value ? null : t.columns.map((c, i) => (c.key === "count" ? plain(people(rows)) : c === value && !each ? plain(product(rows, value.key)) : i === 0 ? "Total" : ""));
  return { head, money, rows: rows.map((r) => [...t.columns.map((c) => show(c, r[c.key] ?? "")), ...(each ? [plain(num(r.count) * num(r[value.key]))] : [])]), total: total && [...total, ...(each ? [plain(product(rows, value!.key, "count"))] : [])] };
}

export type Bold = string | { b: string };
/** What the insurer is asked for, in the words the team uses for that kind of policy. */
export function askNote(r: RfqView): Bold[] {
  const t = totalsOf(r), d = r.details, by: Bold[] = r.replyBy ? [" by ", { b: dmy(r.replyBy) }] : [], end = ". Please quote your best terms.", si = r.sumInsured ?? 0;
  const amount = (n: number, words: string): Bold[] => (n > 0 ? [` ${words} `, { b: inr(n) }] : []), many = (n: number, words: string): Bold[] => (n > 0 ? [" for ", { b: String(n) }, ` ${words}`] : []);
  switch (r.policyType) {
    case "workmen_comp": return ["Kindly provide your most competitive rate per mille (‰)", ...amount(t.wages, "on the declared monthly wage roll of"), ...many(t.employees, "employees"), ...by, ", along with the medical extension premium and the requested extensions", end];
    case "group_personal_accident": return ["Kindly provide your most competitive rate per mille (‰)", ...amount(t.csi, "on the total capital sum insured of"), ...many(t.members, "members"), ...by, ", covering Accidental Death, PTD and PPD, along with the requested TTD / medical extensions", end];
    case "group_health": return ["Kindly provide your most competitive per-family premium", ...amount(si, "for a sum insured of"), ...(d.family ? [` (${d.family})`] : []), ...(num(d.lives) ? [" covering ", { b: d.lives }, " lives"] : []), ...by, ", along with maternity, pre-existing waiver and the requested add-ons", end];
    case "health": return ["Kindly provide your most competitive premium", ...amount(si, "for a sum insured of"), ...(d.plan_type ? [` (${d.plan_type})`] : []), ...many(t.insured, `members${t.eldest ? ` (eldest ${t.eldest} years)` : ""}`), ...by, ", along with the requested add-ons", end];
    case "travel": return ["Kindly provide your most competitive premium", ...(num(d.si_usd) ? [" for a medical cover of ", { b: `USD ${plain(num(d.si_usd))}` }] : []), ...(d.trip ? [` (${[d.trip, d.region].filter(Boolean).join(", ")})`] : []), ...many(t.travellers, `travellers${t.eldest ? `, eldest ${t.eldest} years` : ""}`), ...by, ", along with the covers requested and any deductible", end];
    case "fire": case "burglary": return ["Kindly provide your most competitive rate per mille (‰)", ...amount(t.assets || si, "on the total sum insured of"), ...by, r.policyType === "fire" ? ", covering Fire and Special Perils along with the requested perils" : ", along with the requested covers", end];
    case "home": return ["Kindly provide your most competitive rate per mille (‰)", ...amount(t.home || si, "on the total sum insured of"), ...by, ", covering fire and allied perils along with the requested sections", end];
    case "marine": return ["Kindly provide your most competitive rate per mille (‰)", ...amount(si, "on the consignment value of"), ...(d.from || d.to ? [` for transit ${[d.from, d.to].filter(Boolean).join(" → ")}`] : []), ...(d.basis ? [` (${d.basis})`] : []), ...by, ", along with the requested extensions", end];
    case "motor": return ["Kindly provide your most competitive quotation for the above risk", ...by, ", including IDV, own-damage and third-party premium and the requested add-on covers", end];
  }
  if (LINE(r) === "Liability") return ["Kindly provide your most competitive premium", ...amount(num(d.limit_aoy), "for a limit of indemnity (any one year) of"), ...by, ", along with the requested extensions", end];
  if (LINE(r) === "Engineering") return ["Kindly provide your most competitive rate per mille (‰)", ...amount(num(d.project_value), "on the project / plant value of"), ...by, ", along with the requested extensions", end];
  if (LINE(r) === "Group Term Life") return ["Kindly provide your most competitive rate per mille (‰)", ...amount(t.sa, "on the total sum assured of"), ...many(t.lifeMembers, "members"), ...by, ", covering death benefit along with the requested riders", end];
  return ["Kindly provide your most competitive quotation for the above risk", ...amount(si, "for a sum insured of"), ...by, end];
}

/* ───────────────────────────── the comparison ───────────────────────────── */

export type Mark = "yes" | "no" | null;
export type Line = { label: string; values: string[]; mark?: Mark[]; total?: true; cover?: true };
/** Is a cover in this quote? Unknown when nobody recorded that quote's covers. */
export const hasCover = (q: QuoteView, cover: string): boolean | null => (q.covers.length ? q.covers.some((c) => c.toLowerCase() === cover.toLowerCase()) : null);

const term = (q: QuoteView, key: string) => q.terms?.[key]?.trim() ?? "";
const percent = (v: string) => (v ? `${v.replace(/%/g, "").trim()}%` : "");
const waiting = (q: QuoteView) => (/^[0-9.]+$/.test(term(q, "ped_wait")) ? `${term(q, "ped_wait")} years` : term(q, "ped_wait"));
const cash = (v: unknown) => (num(v) > 0 ? inr(num(v)) : "");
const FACT_TOTAL = (r: RfqView): { band: Array<[string, string]>; base: [string, string] | null; same: Array<[string, string]> } => {
  const d = r.details, t = totalsOf(r), si = r.sumInsured ?? 0, trade = d.trade ?? "";
  switch (LINE(r) ?? r.policyType) {
    case "workmen_comp": return { band: [["Business", trade], ["Employees", t.employees ? String(t.employees) : ""], ["Monthly wage roll", cash(t.wages)], ["Basis", upper(d.cover_type, "WC Act")]], base: ["Wage roll", cash(t.wages)], same: [["No. of employees", t.employees ? String(t.employees) : ""]] };
    case "group_personal_accident": return { band: [["Business", trade], ["Members", t.members ? String(t.members) : ""], ["Total CSI", cash(t.csi)], ["Risk group", d.risk_group ?? ""]], base: ["Total CSI", cash(t.csi)], same: [["No. of members", t.members ? String(t.members) : ""]] };
    case "group_health": return { band: [["Business", trade], ["Lives", d.lives ?? ""], ["Sum insured", si ? `${inr(si)} / family` : ""], ["Family", d.family ?? ""]], base: ["Sum insured", cash(si)], same: [["Family definition", d.family ?? ""], ["Lives covered", d.lives ?? ""]] };
    case "health": return { band: [["Sum insured", cash(si)], ["Members", t.insured ? `${t.insured}${t.eldest ? ` (eldest ${t.eldest} years)` : ""}` : ""], ["Type", d.plan_type ?? ""], ["Room rent", d.room_rent ?? ""]], base: ["Sum insured", cash(si)], same: [["Members covered", t.insured ? String(t.insured) : ""]] };
    case "travel": return { band: [["Destination", d.destination || d.region || ""], ["Trip", d.trip === "Annual Multi-Trip" ? `Annual, up to ${d.max_trip_days || 30} days a trip` : [dmy(d.depart_date), dmy(d.return_date)].filter(Boolean).join(" to ")], ["Travellers", t.travellers ? `${t.travellers}${t.eldest ? ` (eldest ${t.eldest} years)` : ""}` : ""], ["Medical cover", num(d.si_usd) ? `USD ${plain(num(d.si_usd))}` : ""]], base: ["Medical cover", num(d.si_usd) ? `USD ${plain(num(d.si_usd))}` : ""], same: [] };
    case "fire": case "burglary": return { band: [["Business", trade], ["Occupancy", d.occupancy ?? ""], ["Sum insured", cash(t.assets || si)], ["Construction", d.construction ?? ""]], base: ["Total sum insured", cash(t.assets || si)], same: [["Occupancy", d.occupancy ?? ""]] };
    case "home": return { band: [["Property", d.property ?? ""], ["Location", d.address ?? ""], ["Sum insured", cash(t.home || si)], ["Building", d.building_type ?? ""]], base: ["Total sum insured", cash(t.home || si)], same: [["Property", d.property ?? ""]] };
    case "marine": return { band: [["Goods", d.goods ?? ""], ["Mode", d.mode ?? ""], ["Sum insured", cash(si)], ["Cover basis", d.basis ?? ""]], base: ["Sum insured", cash(si)], same: [["Transit", [d.from, d.to].filter(Boolean).join(" → ")], ["Cover basis", d.basis ?? ""]] };
    case "Liability": return { band: [["Type", d.liability_type ?? ""], ["Jurisdiction", d.jurisdiction ?? ""], ["Limit (AOY)", cash(d.limit_aoy)], ["Limit (AOA)", cash(d.limit_aoa)]], base: ["Limit of indemnity (AOY)", cash(d.limit_aoy)], same: [["Liability type", d.liability_type ?? ""]] };
    case "Engineering": return { band: [["Project", d.project ?? ""], ["Location", d.address ?? ""], ["Project value", cash(d.project_value)], ["Type", d.eng_type ?? ""]], base: ["Project / plant value", cash(d.project_value)], same: [["Type", d.eng_type ?? ""]] };
    case "Group Term Life": return { band: [["Business", trade], ["Members", t.lifeMembers ? String(t.lifeMembers) : ""], ["Total SA", cash(t.sa)], ["Basis", d.basis ?? ""]], base: ["Total sum assured", cash(t.sa)], same: [["No. of members", t.lifeMembers ? String(t.lifeMembers) : ""]] };
    default: return { band: [["Policy", typeLabel(r.policyType)], ["Sum insured", cash(si)]], base: ["Sum insured", cash(si)], same: [] };
  }
};

/** The cover rows: what was asked for, else whatever the insurers named. */
export const coverRows = (r: RfqView, quotes: QuoteView[]) => (r.covers.length ? r.covers : [...new Set(quotes.flatMap((q) => q.covers))]);
const coverLine = (cover: string, quotes: QuoteView[], yes: string, no: string): Line => {
  const has = quotes.map((q) => hasCover(q, cover));
  return { label: cover, cover: true, values: has.map((h) => (h == null ? "-" : h ? yes : no)), mark: has.map((h) => (h == null ? null : h ? "yes" : "no")) };
};

/** The matrix the client gets for everything but motor: facts, the terms each insurer gave, the covers, the total. */
export function matrix(r: RfqView): { band: Array<[string, string]>; corner: string; quotes: QuoteView[]; lines: Line[] } {
  const quotes = received(r.quotes), f = FACT_TOTAL(r), t = r.policyType, medical = t === "workmen_comp" || t === "group_personal_accident";
  const row = (label: string, of: (q: QuoteView) => string): Line | null => { const v = quotes.map(of); return v.some(Boolean) ? { label, values: v.map((x) => x || "-") } : null; };
  // Only a medical premium says it is covered; without one, the ticked covers do.
  const medicalLine: Line | null = medical && quotes.some((q) => num(term(q, "medical")) > 0 || hasCover(q, "Medical Extension") != null) ? (() => {
    const v = quotes.map((q) => (num(term(q, "medical")) > 0 ? cash(term(q, "medical")) : hasCover(q, "Medical Extension") == null ? "-" : hasCover(q, "Medical Extension") ? "COVER" : "NOT COVER"));
    return { label: t === "workmen_comp" ? "Medical extension" : "TTD / medical", values: v, mark: v.map((x): Mark => (x === "COVER" ? "yes" : x === "NOT COVER" ? "no" : null)) };
  })() : null;
  const skip = medicalLine ? ["Medical Extension", ...(t === "group_personal_accident" ? ["Temporary Total Disablement (Weekly)"] : [])] : [];
  const lines = [
    ...f.same.map(([k, v]): Line | null => (v ? { label: k, values: quotes.map(() => v) } : null)),
    row("Plan", (q) => q.plan ?? ""),
    row("Sum insured offered", (q) => (q.sumInsured && q.sumInsured !== r.sumInsured ? inr(q.sumInsured) : "")),
    row("Cover (USD)", (q) => term(q, "cover_usd")), row("Rate ‰ (per mille)", (q) => term(q, "rate")), row("Per-family premium", (q) => cash(term(q, "per_family"))),
    row("Basic premium", (q) => cash(term(q, "basic"))), medicalLine, row("Add-on / loading", (q) => cash(term(q, "addon"))),
    row("Room rent", (q) => term(q, "room_rent")), row("Co-pay", (q) => percent(term(q, "copay"))), row("Pre-existing waiting", waiting),
    row("Deductible", (q) => (term(q, "deductible") ? `${t === "travel" ? "USD " : ""}${term(q, "deductible")}` : "")),
    row("Net premium", (q) => cash(q.netPremium)), row("GST", (q) => cash(q.gst)),
    ...coverRows(r, quotes).filter((c) => !skip.includes(c)).map((c) => coverLine(c, quotes, "COVER", "NOT COVER")),
    { label: "TOTAL PREMIUM", values: quotes.map((q) => inr(Number(q.premium))), total: true as const },
  ].filter((x): x is Line => !!x);
  return { band: f.band.filter(([, v]) => v), corner: f.base?.[1] ? `${f.base[0]} - ${f.base[1]}` : "Insurer", quotes, lines };
}

/** The motor quotation's table. Third party is in every policy but an own-damage-only one. */
export function motorLines(r: RfqView): { quotes: QuoteView[]; kind: string; lines: Line[] } {
  const quotes = received(r.quotes), d = r.details, od = /own damage/i.test(d.cover_type ?? "");
  const ncb = quotes.map((q) => percent(term(q, "ncb")) || percent(d.ncb ?? "")), idv = quotes.map((q) => num(term(q, "idv")) || num(d.idv));
  return {
    quotes, kind: (d.cover_type || "Package").replace(/\s*\(.*?\)\s*/g, " ").replace(/\s+only/i, "").trim().toUpperCase(),
    lines: [
      ...(ncb.some(Boolean) ? [{ label: "NCB", values: ncb.map((v) => v || "-") }] : []), ...(idv.some(Boolean) ? [{ label: "IDV", values: idv.map((v) => (v ? plain(v) : "-")) }] : []),
      ...coverRows(r, quotes).map((c) => coverLine(c, quotes, "YES", "NO")),
      { label: "Third party liability", values: quotes.map(() => (od ? "NO" : "YES")), mark: quotes.map((): Mark => (od ? "no" : "yes")) },
      { label: "TOTAL PREMIUM (Rs.)", values: quotes.map((q) => plain(Number(q.premium))), total: true as const },
    ],
  };
}

/** Our pick, else the cheapest; and the one the client took. */
export function picks(quotes: QuoteView[], approved: string | null): { best: QuoteView | null; taken: QuoteView | null } {
  const taken = approved ? quotes.find((q) => q.insurer.toLowerCase() === approved.toLowerCase()) ?? null : null;
  return { best: quotes.find((q) => q.recommended) ?? quotes[0] ?? null, taken };
}

/** "Inclusive of 18% GST" is said only when the quotes say so: retail health and life carry none. */
export function gstWords(quotes: QuoteView[]): string | null {
  if (!quotes.length || !quotes.every((q) => Number(q.gst) > 0)) return null;
  const rates = new Set(quotes.map((q) => (q.netPremium ? Math.round((Number(q.gst) / q.netPremium) * 100) : 0)));
  return rates.size === 1 && !rates.has(0) ? `${[...rates][0]}% GST` : "GST";
}

/** The quotation: one column per insurer, the premium broken up, the covers, the remarks. */
export function quotationLines(r: RfqView): { quotes: QuoteView[]; terms: Line[]; premium: Line[]; total: Line; covers: Line[]; remarks: Line | null } {
  const quotes = received(r.quotes), motor = r.policyType === "motor";
  const row = (label: string, of: (q: QuoteView) => string): Line[] => { const v = quotes.map(of); return v.some(Boolean) ? [{ label, values: v.map((x) => x || "-") }] : []; };
  return {
    quotes,
    terms: [
      ...row(motor ? "IDV" : "Sum insured", (q) => cash(motor ? term(q, "idv") || r.details.idv : q.sumInsured ?? r.sumInsured)), ...(motor ? row("No Claim Bonus", (q) => percent(term(q, "ncb"))) : []),
      ...row("Cover (USD)", (q) => term(q, "cover_usd")), ...row("Rate (per mille)", (q) => term(q, "rate")), ...row("Room rent", (q) => term(q, "room_rent")), ...row("Co-pay", (q) => percent(term(q, "copay"))),
      ...row("Pre-existing waiting", waiting), ...row("Deductible", (q) => term(q, "deductible")),
    ],
    premium: [
      ...row("Own damage", (q) => cash(term(q, "od"))), ...row("Third party", (q) => cash(term(q, "tp"))), ...row("Basic premium", (q) => cash(term(q, "basic"))), ...row("Medical extension", (q) => cash(term(q, "medical"))),
      ...row("Add-on premium", (q) => cash(term(q, "addon"))), ...row("Net premium", (q) => cash(q.netPremium)), ...row("GST", (q) => cash(q.gst)),
    ],
    total: { label: "TOTAL PREMIUM", values: quotes.map((q) => inr(Number(q.premium))), total: true },
    covers: coverRows(r, quotes).map((c) => coverLine(c, quotes, "✓ Covered", "✗ Not covered")), remarks: row("Remarks", (q) => q.notes ?? "")[0] ?? null,
  };
}

/* ───────────────────────────── file names ───────────────────────────── */

const safe = (v: string | null | undefined) => String(v ?? "").replace(/[/:*?"<>|\\]+/g, "").replace(/\s+/g, " ").trim();
export const NATURE: Record<string, string> = { new: "New", renewal: "Renewal", port: "Rollover", endorsement: "Endorsement" };
export const requestName = (r: RfqView, client: string) => `${[categoryOf(r), NATURE[r.nature], client].map(safe).filter(Boolean).join("_")}.pdf`;
export const comparisonName = (r: RfqView, client: string) => `${[client, r.details.reg_no].map(safe).filter(Boolean).join(" - ") || "Comparison"}.pdf`;
export const vehicle = (d: Answers): Array<[string, string]> => [
  ["Registration number", d.reg_no ?? ""], ["Make", d.make || d.make_model || ""], ["Model", [d.model, d.variant].filter(Boolean).join(" ")], ["Year of manufacture", d.year ?? ""], ["Fuel type", d.fuel ?? ""],
  ["Any claims during policy period", d.claim_taken || d.claims || ""], ["Insurance due date", dmy(d.prev_expiry)], ["Renewal NCB", percent(d.ncb ?? "")],
].filter((x): x is [string, string] => !!x[1]);
