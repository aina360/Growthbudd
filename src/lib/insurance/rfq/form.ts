/**
 * The RFQ form (flag "insuranceRfq"): what each policy type asks for, section by
 * section, the tables, the add-on covers, the papers and what an insurer's quote
 * is broken into. One list for the form, the insurer's mail, the PDFs and the
 * import from the WCA CRM, whose form this follows. Pure.
 */

import { GENERAL_POLICY_TYPES, LIFE_POLICY_TYPES } from "@/lib/opportunities/insurance-journey-data";

export type Answers = Record<string, string>;
export type Rows = Array<Record<string, string>>;
export type Schedules = Record<string, Rows>;

export type RfqField = {
  key: string; label: string; kind?: "money" | "number" | "date" | "long"; options?: readonly string[];
  /** Asked only when these answers call for it. */
  show?: (d: Answers) => boolean;
  /** Typed suggestions; anything else may be typed. */
  suggest?: readonly string[];
  /** An answer saved before the form had its own boxes for it: shown only when there. */
  old?: boolean;
};
export type RfqTable = {
  key: string; title: string; add: string;
  columns: Array<{ key: string; label: string; kind?: "money" | "number"; options?: readonly string[] }>;
  /** What the rows come to, for the insurer. */
  totals: (rows: Rows) => Array<[string, string]>;
  show?: (d: Answers) => boolean;
};
export type RfqSection = { title: string; fields: RfqField[]; table?: RfqTable; previous?: boolean; show?: (d: Answers) => boolean };

const YES_NO = ["No", "Yes"] as const;
const n = (v: string | undefined) => Number(String(v ?? "").replace(/[^0-9.]/g, "")) || 0;
const inr = (v: number) => `Rs. ${v.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const f = (key: string, label: string, options?: readonly string[], show?: RfqField["show"]): RfqField => ({ key, label, options, show });
const money = (key: string, label: string, show?: RfqField["show"]): RfqField => ({ key, label, kind: "money", show });
const count = (key: string, label: string, show?: RfqField["show"]): RfqField => ({ key, label, kind: "number", show });
const date = (key: string, label: string, show?: RfqField["show"]): RfqField => ({ key, label, kind: "date", show });
const long = (key: string, label: string, show?: RfqField["show"]): RfqField => ({ key, label, kind: "long", show });
const old = (key: string, label: string): RfqField => ({ key, label, kind: "long", old: true });
const is = (key: string, value: string) => (d: Answers) => d[key] === value;

/* ───────────────────────────── the choices ───────────────────────────── */

export const PRIORITIES = [["high", "High"], ["medium", "Medium"], ["low", "Low"]] as const;
export type Priority = (typeof PRIORITIES)[number][0];
export const MAKES = ["Maruti Suzuki", "Hyundai", "Tata", "Mahindra", "Honda", "Toyota", "Kia", "MG", "Renault", "Nissan", "Skoda", "Volkswagen", "Ford", "Jeep", "BMW", "Mercedes-Benz", "Audi", "Volvo", "Jaguar", "Land Rover", "Hero", "Bajaj", "TVS", "Royal Enfield", "Yamaha", "Suzuki", "KTM", "Ashok Leyland", "Eicher", "BharatBenz", "Force", "Isuzu", "Piaggio", "JCB"];
const EMPLOYEES = ["Unskilled", "Semi-skilled", "Skilled", "Clerical / Admin", "Supervisor", "Managerial", "Driver", "Contract Labour"];
const TENURES = ["1", "2", "3", "4", "5", "6", "9", "12", "18", "24", "36", "Custom"];
const FAMILY_COUNTS: Record<string, string[]> = {
  "Employee only": ["employee"], "Employee + Spouse (1+1)": ["employee", "spouse"], "Employee + Spouse + 2 Kids (1+3)": ["employee", "spouse", "kids"],
  "Employee + Spouse + 3 Dependents (1+5)": ["employee", "spouse", "dependents"], "1+5 incl. Parents": ["employee", "spouse", "kids", "parents"],
};
const FAMILY_LABEL: Record<string, string> = { employee: "Employees", spouse: "Spouses", kids: "Children", dependents: "Dependents", parents: "Parents" };
const inFamily = (who: string) => (d: Answers) => (FAMILY_COUNTS[d.family] ?? ["employee"]).includes(who);
export const liveCount = (d: Answers) => (FAMILY_COUNTS[d.family] ?? ["employee"]).reduce((s, k) => s + n(d[k === "employee" ? "employees" : `fam_${k}`]), 0);

/* ───────────────────────────── the sections ───────────────────────────── */

const claimHistory: RfqTable = {
  key: "claim_history", title: "Claim history", add: "Add claim",
  columns: [{ key: "year", label: "Year" }, { key: "insurer", label: "Insurer" }, { key: "claim_no", label: "Claim no." }, { key: "amount", label: "Amount (₹)", kind: "money" }, { key: "status", label: "Status", options: ["Settled", "Repudiated", "Withdrawn", "Outstanding"] }],
  totals: (rows) => [["Claims", `${rows.length}, ${inr(rows.reduce((s, r) => s + n(r.amount), 0))}`]],
};
/** The present cover: asked of a renewal, a rollover or an endorsement. */
const PREVIOUS: RfqSection = {
  title: "Previous policy and claims", previous: true, table: claimHistory,
  fields: [f("prev_insurer", "Previous insurer"), f("prev_policy_no", "Previous policy no."), date("prev_expiry", "Previous expiry"), f("claims_3yr", "Claims in the last 3 years"), old("previous", "Current insurer and expiry"), old("claims", "Claims in the last 3 years, as typed")],
};
const people = (key: string, title: string, add: string, columns: RfqTable["columns"], more: (rows: Rows) => Array<[string, string]>): RfqTable => ({ key, title, add, columns, totals: more });
const ages = (label: string) => (rows: Rows): Array<[string, string]> => {
  const eldest = Math.max(0, ...rows.map((r) => n(r.age)));
  return [[label, String(rows.length)], ...(eldest ? [["Eldest", `${eldest} years`] as [string, string]] : [])];
};
const sums = (key: string) => (rows: Rows): Array<[string, string]> => [["Total sum insured", inr(rows.reduce((s, r) => s + n(r[key]), 0))]];
const OLD_MEMBERS = old("members", "Members with age"), OLD_VALUES = old("values", "Values, as typed"), OLD_WORKERS = old("workers", "People by category, as typed");

const MOTOR: RfqSection[] = [
  { title: "Vehicle", fields: [
    f("cover_type", "Policy type", ["Package (Comprehensive)", "Own Damage (OD) Only", "Third Party (TP) Only", "Bundled (1+3)", "Bundled (1+5)"]),
    f("vehicle_class", "Vehicle class", ["Private Car", "Two Wheeler", "GCV", "PCV", "Miscellaneous"]), f("reg_no", "Registration no."),
    { key: "make", label: "Make", suggest: MAKES }, f("model", "Model"), f("variant", "Variant"), f("year", "Year of manufacture"), date("reg_date", "Registration date"), f("rto", "RTO"),
    f("fuel", "Fuel", ["Petrol", "Diesel", "CNG", "LPG", "Electric"]), f("kw", "Power (kW)", undefined, is("fuel", "Electric")), f("cc", "Cubic capacity", undefined, (d) => d.fuel !== "Electric"), count("seating", "Seating"),
    count("gvw", "Gross vehicle weight (kg)", is("vehicle_class", "GCV")), f("ncb", "NCB", ["0%", "20%", "25%", "35%", "45%", "50%"]), old("make_model", "Make, model and variant"),
  ] },
  { ...PREVIOUS, fields: [...PREVIOUS.fields.filter((x) => x.key !== "claims_3yr"), f("claim_taken", "Claim taken", YES_NO)] },
  { title: "Finance and nominee", fields: [
    f("hypothecation", "Hypothecation", YES_NO), f("financier", "Financier / bank", undefined, is("hypothecation", "Yes")), f("loan_account", "Loan account no.", undefined, is("hypothecation", "Yes")), f("existing_loans", "Existing loans"),
    f("nominee_name", "Nominee name"), date("nominee_dob", "Nominee date of birth"), f("nominee_relation", "Nominee relationship", ["Spouse", "Son", "Daughter", "Father", "Mother", "Brother", "Sister", "Other"]),
  ] },
  { title: "Cover required", fields: [money("idv", "Requested IDV (₹)"), money("chassis_idv", "Chassis IDV (₹)", is("vehicle_class", "GCV")), money("body_idv", "Body IDV (₹)", is("vehicle_class", "GCV"))] },
];
const medical = (who: string) => [f("medical_ext", "Medical extension", YES_NO), money("med_limit", `Medical limit per ${who} (₹)`, is("medical_ext", "Yes")), old("medical", "Medical extension per person")];

const SECTIONS: Record<string, RfqSection[]> = {
  motor: MOTOR,
  workmen_comp: [
    { title: "Business", fields: [
      f("cover_type", "Policy basis", ["Table A (WC Act only)", "Table B (WC Act + Common Law)", "Both (Table A & B)"]), f("trade", "Nature of business / trade"),
      f("work_type", "Type of work", ["Manufacturing", "Construction", "Trading", "Services", "Transport / Logistics", "Hospitality", "Other"]), f("work_type_other", "Which work", undefined, is("work_type", "Other")),
      f("gst", "GSTIN"), f("pan", "PAN"), f("tenure_months", "Policy period (months)", TENURES), date("tenure_from", "Policy from", is("tenure_months", "Custom")), date("tenure_to", "Policy to", is("tenure_months", "Custom")),
      long("address", "Risk location"), old("tenure", "Policy period, as typed"),
    ] },
    { title: "Employees and wages", fields: [...medical("employee"), OLD_WORKERS], table: people("wage_cats", "Employees", "Add category", [{ key: "cat", label: "Category", options: EMPLOYEES }, { key: "count", label: "Employees", kind: "number" }, { key: "wages", label: "Monthly wages each (₹)", kind: "money" }],
      (rows) => [["Employees", String(rows.reduce((s, r) => s + n(r.count), 0))], ["Monthly wage roll", inr(rows.reduce((s, r) => s + n(r.count) * n(r.wages), 0))]]) },
    PREVIOUS,
  ],
  group_personal_accident: [
    { title: "Business", fields: [f("trade", "Nature of business / industry"), f("risk_group", "Risk group", ["Risk Group I (clerical / admin)", "Risk Group II (supervisory / some manual)", "Risk Group III (heavy manual)"]), f("change", "Endorsement for", ["Addition", "Deletion", "Both"], (d) => d._nature === "endorsement"), f("gst", "GSTIN"), long("address", "Location / address")] },
    { title: "Members and sum insured", fields: [f("basis", "Sum insured basis", ["Flat Sum Insured", "24× Monthly Salary", "60× Monthly Salary", "Graded by Cadre"]), ...medical("member"), money("ttd_weekly", "Weekly benefit, TTD (₹)"), OLD_WORKERS],
      table: people("member_cats", "Members", "Add category", [{ key: "cat", label: "Category", options: ["Directors / Management", "Officers / Executives", "Clerical / Admin", "Field Staff", "Skilled Workmen", "Unskilled Workmen", "Drivers", "Contract Staff"] }, { key: "count", label: "Members", kind: "number" }, { key: "csi", label: "Sum insured each (₹)", kind: "money" }],
        (rows) => [["Members", String(rows.reduce((s, r) => s + n(r.count), 0))], ["Total sum insured", inr(rows.reduce((s, r) => s + n(r.count) * n(r.csi), 0))]]) },
    PREVIOUS,
  ],
  group_health: [
    { title: "Business", fields: [f("trade", "Nature of business / industry"), f("change", "Endorsement for", ["Addition", "Deletion", "Both"], (d) => d._nature === "endorsement"), f("gst", "GSTIN"), long("address", "Location / address")] },
    { title: "Group and sum insured", fields: [
      f("family", "Family covered", Object.keys(FAMILY_COUNTS)), count("employees", "Employees"), ...["spouse", "kids", "dependents", "parents"].map((k) => count(`fam_${k}`, FAMILY_LABEL[k], inFamily(k))), count("lives", "Total lives"),
      f("room_rent", "Room rent", ["1% of SI / day", "2% of SI / day (ICU 4%)", "Single Private AC Room", "Capped ₹5,000 / day", "No Room Rent Capping"]), count("copay", "Co-pay %"), f("ped_waiver", "Pre-existing waiver from day 1", YES_NO), money("maternity_limit", "Maternity limit (₹)"), OLD_MEMBERS,
    ] },
    { ...PREVIOUS, fields: PREVIOUS.fields.map((x) => (x.key === "claims_3yr" ? { ...x, label: "Claims ratio / burning cost" } : x)) },
  ],
  health: [
    { title: "Cover", fields: [
      f("plan_type", "Individual / floater", ["Individual", "Family Floater"]), f("city", "City"), f("ped", "Pre-existing disease", YES_NO), long("conditions", "Pre-existing disease details", (d) => d.ped === "Yes" || !!d.conditions),
      f("room_rent", "Room rent"), count("copay", "Co-pay %"), f("ported", "Porting from another insurer", YES_NO), OLD_MEMBERS,
    ], table: people("health_members", "Members to cover", "Add member", [{ key: "relation", label: "Relation", options: ["Self", "Spouse", "Son", "Daughter", "Father", "Mother", "Father-in-law", "Mother-in-law"] }, { key: "name", label: "Name" }, { key: "age", label: "Age", kind: "number" }], ages("Members")) },
    PREVIOUS,
  ],
  critical_illness: [{ title: "Cover", fields: [f("occupation", "Occupation"), long("conditions", "Pre-existing conditions"), OLD_MEMBERS], table: people("health_members", "Members to cover", "Add member", [{ key: "relation", label: "Relation" }, { key: "name", label: "Name" }, { key: "age", label: "Age", kind: "number" }], ages("Members")) }, PREVIOUS],
  personal_accident: [{ title: "Cover", fields: [f("occupation", "Occupation"), money("income", "Yearly income (₹)"), OLD_MEMBERS], table: people("health_members", "Members to cover", "Add member", [{ key: "relation", label: "Relation" }, { key: "name", label: "Name" }, { key: "age", label: "Age", kind: "number" }], ages("Members")) }, PREVIOUS],
  travel: [
    { title: "Trip", fields: [
      f("trip", "Trip type", ["Single Trip", "Annual Multi-Trip", "Student Travel"]), f("region", "Region", ["Asia (excl. Japan)", "Schengen / Europe", "Worldwide excl. USA & Canada", "Worldwide incl. USA & Canada", "India (domestic)"]), f("destination", "Countries"),
      date("depart_date", "Departure"), f("max_trip_days", "Longest single trip (days)", ["30", "45", "60", "90"], is("trip", "Annual Multi-Trip")), date("return_date", "Return", (d) => d.trip !== "Annual Multi-Trip"),
      f("purpose", "Purpose", ["Holiday", "Business", "Study", "Visiting family", "Employment", "Other"]), f("si_usd", "Medical cover (USD)", ["30000", "50000", "100000", "250000", "500000"]), f("schengen", "For a Schengen visa", YES_NO),
      f("ped", "Pre-existing illness", YES_NO), long("conditions", "Illness details", (d) => d.ped === "Yes" || !!d.conditions), old("dates", "Travel dates"), OLD_MEMBERS,
    ], table: people("travellers", "Travellers", "Add traveller", [{ key: "name", label: "Name" }, { key: "age", label: "Age", kind: "number" }], ages("Travellers")) },
    PREVIOUS,
  ],
  fire: [
    { title: "Risk", fields: [
      f("cover_type", "Policy type", ["Sookshma", "Laghu", "Standard Fire", "Bharat Griha Raksha"]), f("trade", "Nature of business"), f("occupancy", "Occupancy", ["Dwelling", "Shop / Retail", "Office", "Industrial / Factory", "Warehouse / Godown", "Hotel / Restaurant", "Hospital / School"]),
      f("construction", "Construction", ["Pucca (RCC)", "Semi-Pucca", "Kutcha"]), f("bank", "Bank / financier"), long("address", "Risk location"), OLD_VALUES,
    ], table: { key: "asset_schedule", title: "Property and assets", add: "Add asset", columns: [{ key: "asset", label: "Asset", options: ["Building", "Plant & Machinery", "Stock / Inventory", "Furniture, Fixtures & Fittings", "Electronic Equipment", "Cash / Valuables"] }, { key: "si", label: "Sum insured (₹)", kind: "money" }], totals: sums("si") } },
    PREVIOUS,
  ],
  burglary: [
    { title: "Risk", fields: [f("trade", "Nature of business"), f("security", "Security arrangements"), long("address", "Risk location"), OLD_VALUES], table: { key: "asset_schedule", title: "What is covered", add: "Add item", columns: [{ key: "asset", label: "Item", options: ["Stock / Inventory", "Furniture, Fixtures & Fittings", "Electronic Equipment", "Cash / Valuables"] }, { key: "si", label: "Sum insured (₹)", kind: "money" }], totals: sums("si") } },
    PREVIOUS,
  ],
  home: [
    { title: "Property", fields: [f("property", "Property", ["Owned", "Rented", "Under Construction"]), f("building_type", "Building type"), f("year_built", "Year built"), f("pin", "PIN code"), long("address", "Address"), old("area", "Area and year built"), OLD_VALUES],
      table: { key: "home_schedule", title: "What is covered", add: "Add section", columns: [{ key: "section", label: "Section", options: ["Building / Structure", "Home Contents", "Jewellery & Valuables", "Electronic Appliances", "Portable Equipment"] }, { key: "si", label: "Sum insured (₹)", kind: "money" }], totals: sums("si") } },
    PREVIOUS,
  ],
  marine: [
    { title: "Consignment and transit", fields: [
      f("cover_type", "Policy type", ["Open Marine Inland", "Open Marine Import", "Open Marine Export", "Single Marine Inland", "Single Marine Import", "Single Marine Export"]), f("goods", "Nature of goods"), f("packing", "Packing"), f("from", "From"), f("to", "To"),
      f("mode", "Transit by", ["Road", "Rail", "Sea", "Air", "Multimodal", "Courier / Post"]), f("marine_basis", "Policy basis", ["Specific / Single Transit", "Open Policy (Annual)", "Sales Turnover Policy (STOP)"]),
      f("basis", "Cover basis", ["ICC (A) — All Risks", "ICC (B)", "ICC (C) — Basic", "Inland Transit (Basic)", "Inland Transit (All Risks)"]), date("voyage_date", "Transit date"), f("turnover", "Yearly turnover / limit per transit"), old("route", "From and to"),
    ] },
    PREVIOUS,
  ],
  general_other: [
    { title: "Cover", fields: [f("line", "Kind of cover", ["Liability", "Engineering", "Other"]), long("requirement", "What is to be covered")] },
    { title: "Liability", show: is("line", "Liability"), fields: [
      f("liability_type", "Liability type", ["Professional Indemnity", "Public Liability", "Product Liability", "Directors & Officers (D&O)", "Public + Product Liability"]), f("trade", "Nature of business / profession"),
      money("limit_aoa", "Limit, any one accident (₹)"), money("limit_aoy", "Limit, in the year (₹)"), money("turnover", "Yearly turnover (₹)"), date("retroactive_date", "Retroactive date"), f("jurisdiction", "Jurisdiction"),
    ] },
    { title: "Project", show: is("line", "Engineering"), fields: [
      f("eng_type", "Engineering type", ["Contractors All Risks (CAR)", "Erection All Risks (EAR)", "Contractors Plant & Machinery (CPM)", "Machinery Breakdown (MB)", "Boiler & Pressure Plant", "Electronic Equipment (EEI)"]), f("project", "Project / plant"), money("project_value", "Project / plant value (₹)"),
      f("address", "Location / site"), date("commencement", "Starts on"), count("period_months", "Project period (months)"), count("testing_period", "Testing period (weeks)"),
    ] },
    PREVIOUS,
  ],
};
const LIFE: RfqSection[] = [{ title: "Life to be covered", fields: [
  date("birth", "Date of birth"), f("smoker", "Tobacco use", YES_NO), f("occupation", "Occupation"), money("income", "Yearly income (₹)"), f("term", "Policy term"), f("pay_term", "Premium paying term"), long("conditions", "Medical history"), old("dob", "Date of birth, as typed"),
] }];
const GROUP_TERM: RfqSection[] = [
  { title: "Cover", fields: [f("line", "Kind of cover", ["Group Term Life", "Other"])] },
  { title: "Group", show: is("line", "Group Term Life"), fields: [f("trade", "Nature of business"), f("basis", "Sum assured basis", ["Flat Sum Assured", "24× Annual Salary", "36× Annual Salary", "Graded by Grade"]), money("fcl", "Free cover limit (₹)"), long("address", "Location")],
    table: people("life_cats", "Members", "Add grade", [{ key: "cat", label: "Grade", options: ["Directors / Management", "Officers / Executives", "Clerical / Admin", "Field / Skilled Staff", "Support / Unskilled"] }, { key: "count", label: "Members", kind: "number" }, { key: "sa", label: "Sum assured each (₹)", kind: "money" }],
      (rows) => [["Members", String(rows.reduce((s, r) => s + n(r.count), 0))], ["Total sum assured", inr(rows.reduce((s, r) => s + n(r.count) * n(r.sa), 0))]]) },
  { ...LIFE[0], show: (d) => d.line !== "Group Term Life" },
];

const LIFE_KEYS = new Set(LIFE_POLICY_TYPES.map(([k]) => k));
export const isLifeType = (t: string) => LIFE_KEYS.has(t);
export const sectionsFor = (t: string): RfqSection[] => (t === "life_other" ? GROUP_TERM : LIFE_KEYS.has(t) ? LIFE : SECTIONS[t] ?? SECTIONS.general_other);
export const fieldsFor = (t: string): RfqField[] => [...new Map(sectionsFor(t).flatMap((s) => s.fields).map((x) => [x.key, x])).values()];
export const tablesFor = (t: string): RfqTable[] => sectionsFor(t).flatMap((s) => (s.table ? [s.table] : []));

/** The sections with what is asked now: a new policy has no previous one, unless one is on file. */
export function askedSections(t: string, nature: string, details: Answers, schedules: Schedules): RfqSection[] {
  const d = { ...details, _nature: nature };
  return sectionsFor(t).filter((s) => !s.show || s.show(d))
    .filter((s) => !s.previous || nature !== "new" || s.fields.some((x) => details[x.key]) || !!schedules[s.table?.key ?? ""]?.length)
    .map((s) => ({ ...s, fields: s.fields.filter((x) => (x.old ? !!details[x.key] : !x.show || x.show(d))) }));
}

/* ───────────────────────────── covers, papers, quotes ───────────────────────────── */

const COVERS: Record<string, string[]> = {
  motor: ["Zero Depreciation", "Engine Protection", "Roadside Assistance", "Return to Invoice", "NCB Protection", "Consumables Cover", "Key & Lock Replacement", "Tyre Protection", "Loss of Personal Belongings", "Personal Accident (Owner)", "Passenger Cover", "PA Paid Driver", "IMT 23", "Towing", "Cleaner"],
  workmen_comp: ["Medical Extension", "Occupational Disease", "Sub-contractors", "Terrorism", "Act of God Perils", "Cover for Trainees / Apprentices", "Legal Liability (Common Law)", "Transit / Off-premises"],
  group_personal_accident: ["Temporary Total Disablement (Weekly)", "Medical Extension", "Ambulance Charges", "Education Fund", "Funeral Expenses", "Hospital Cash", "Broken Bones", "Terrorism", "Worldwide Cover", "Adventure Sports"],
  group_health: ["Maternity Cover", "Baby Day-1 Cover", "Parental Cover", "Pre-existing Waiver Day-1", "Room Rent Waiver", "Corporate Buffer", "OPD Cover", "Ambulance", "Day-care Procedures", "Domiciliary Hospitalisation", "Co-pay Waiver", "30 Days Waive Off", "Reasonable and Customary Charges"],
  health: ["Maternity Cover", "OPD Cover", "No Room Rent Capping", "Restoration of SI", "Unlimited SI", "Pre-existing Waiver", "NCB / Cumulative Bonus Protect", "Consumables Cover", "Hospital Cash", "Air Ambulance", "Annual Health Check-up"],
  travel: ["Trip Cancellation", "Trip Interruption / Curtailment", "Baggage Loss", "Baggage Delay", "Passport Loss", "Flight Delay / Missed Connection", "Personal Liability", "Pre-existing Disease Cover", "Adventure Sports", "Home Burglary (while away)", "Emergency Cash Advance", "Hijack Distress Allowance", "Sponsor Protection (Student)", "Study Interruption (Student)"],
  fire: ["STFI (Storm, Tempest, Flood)", "Earthquake", "Terrorism", "Burglary & Theft", "Riot, Strike & Malicious Damage", "Business Interruption (Loss of Profit)", "Electrical / Machinery Breakdown", "Escalation"],
  marine: ["War & SRCC", "Warehouse-to-Warehouse", "Customs Duty", "Debris Removal", "Loading / Unloading Risks"],
  home: ["Burglary & Theft", "All-Risk (Jewellery)", "Electronic Equipment", "Public Liability", "Alternative Accommodation", "Terrorism", "STFI", "Earthquake", "Domestic Servant PA"],
  personal_accident: ["Weekly benefit (TTD)", "Medical extension", "Education fund", "Hospital cash"],
};
const LINE_COVERS: Record<string, string[]> = {
  Liability: ["Retroactive Cover", "Worldwide Jurisdiction", "Legal Defense Costs", "Pollution Liability", "Cyber Liability", "Employee Dishonesty"],
  Engineering: ["Third Party Liability", "Debris Removal", "Escalation", "Surrounding Property", "Maintenance (Extended)", "Design Defect (DE)", "Terrorism", "Earthquake", "STFI", "Express Freight"],
  "Group Term Life": ["Accidental Death Benefit (ADB)", "Permanent Total Disability", "Critical Illness", "Terminal Illness", "Terrorism", "Waiver of Premium"],
};
const LIFE_COVERS = ["Accidental death", "Disability", "Critical illness", "Terminal illness", "Waiver of premium", "Return of premium"];
export const coversFor = (t: string, line?: string): string[] => LINE_COVERS[line ?? ""] ?? (LIFE_KEYS.has(t) ? LIFE_COVERS : COVERS[t] ?? []);

/** The first paper a policy type needs, then the ones any request may carry. */
const FIRST_PAPER: Record<string, string> = {
  motor: "RC book copy", workmen_comp: "Employee / wage details", group_personal_accident: "Member list", group_health: "Employee census", health: "Member / age details", travel: "Passport copies",
  fire: "Property / asset statement", burglary: "Property / asset statement", home: "Property / contents statement", marine: "Invoice / packing list", general_other: "Proposal / risk details",
};
export const papersFor = (t: string): Array<{ slot: string; label: string }> => [
  { slot: "rc", label: FIRST_PAPER[t] ?? "Proposal details" }, { slot: "aadhaar", label: "Aadhaar card" }, { slot: "pan", label: "PAN card" }, { slot: "gst", label: "GST certificate" }, { slot: "prev", label: "Previous policy copy" }, { slot: "other", label: "Other document" },
];
export const FILE_KINDS = ["pdf", "jpg", "jpeg", "png", "webp", "xls", "xlsx", "csv", "doc", "docx"] as const;
export const FILE_ACCEPT = FILE_KINDS.map((x) => `.${x}`).join(",");
/** An insurer quotes without it, so it goes only when someone ticks it. */
export const NOT_SENT_BY_ITSELF = new Set(["aadhaar"]);

export type QuoteTerm = { key: string; label: string; kind?: "money" };
const m = (key: string, label: string): QuoteTerm => ({ key, label, kind: "money" });
const RATE = [{ key: "rate", label: "Rate (per mille)" }, m("basic", "Basic premium (₹)")];
const QUOTE_TERMS: Record<string, QuoteTerm[]> = {
  motor: [m("idv", "IDV (₹)"), { key: "ncb", label: "NCB %" }, m("od", "Own damage (₹)"), m("tp", "Third party (₹)"), m("addon", "Add-on premium (₹)")],
  workmen_comp: [...RATE, m("medical", "Medical extension (₹)"), m("addon", "Add-on premium (₹)")],
  group_personal_accident: [...RATE, m("medical", "TTD / medical (₹)"), m("addon", "Add-on premium (₹)")],
  group_health: [{ key: "lives", label: "Lives" }, m("per_family", "Per family (₹)"), m("addon", "Add-on / loading (₹)"), { key: "room_rent", label: "Room rent" }, { key: "copay", label: "Co-pay %" }, { key: "ped_wait", label: "Pre-existing waiting" }],
  health: [m("addon", "Add-on / loading (₹)"), { key: "room_rent", label: "Room rent" }, { key: "copay", label: "Co-pay %" }, { key: "ped_wait", label: "Pre-existing waiting (years)" }],
  travel: [{ key: "cover_usd", label: "Cover (USD)" }, { key: "deductible", label: "Deductible (USD)" }, m("addon", "Add-on / loading (₹)")],
};
const OTHER_TERMS = [...RATE, m("addon", "Add-on premium (₹)"), { key: "deductible", label: "Deductible / excess" }];
export const quoteTermsFor = (t: string): QuoteTerm[] => QUOTE_TERMS[t] ?? (LIFE_KEYS.has(t) && t !== "life_other" ? [] : OTHER_TERMS);

/** A goods vehicle's IDV is its chassis and body together; it can still be typed over. */
export function withIdv(d: Answers, changed: string): Answers {
  if (changed !== "chassis_idv" && changed !== "body_idv") return d;
  const sum = n(d.chassis_idv) + n(d.body_idv);
  return sum ? { ...d, idv: String(sum) } : d;
}

/* ───────────────────────────── cleaning ───────────────────────────── */

const text = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);

/** Keeps only the answers this policy type asks for. */
export function cleanDetails(type: string, raw: Record<string, unknown>): Answers {
  const out: Answers = {};
  for (const { key } of fieldsFor(type)) {
    const v = Object.hasOwn(raw, key) ? text(raw[key], 2000) : "";
    if (v) out[key] = v;
  }
  return out;
}

export const MAX_ROWS = 300;
/** Keeps this type's tables, their own columns, and rows with something in them. */
export function cleanSchedules(type: string, raw: unknown): Schedules {
  const out: Schedules = {}, given = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  for (const t of tablesFor(type)) {
    const rows = (Array.isArray(given[t.key]) ? (given[t.key] as Array<Record<string, unknown>>) : []).slice(0, MAX_ROWS)
      .map((r) => Object.fromEntries(t.columns.map((c) => [c.key, text(r?.[c.key], 200)] as const).filter(([, v]) => v)))
      .filter((r) => Object.keys(r).length > 0);
    if (rows.length) out[t.key] = rows;
  }
  return out;
}

/** What the tables come to, when they carry sums insured. */
export function scheduleSum(schedules: Schedules): number {
  const each = (key: string, sum: (r: Record<string, string>) => number) => (schedules[key] ?? []).reduce((s, r) => s + sum(r), 0);
  return each("asset_schedule", (r) => n(r.si)) + each("home_schedule", (r) => n(r.si)) + each("member_cats", (r) => n(r.count) * n(r.csi)) + each("life_cats", (r) => n(r.count) * n(r.sa));
}

/** The one line that says what is insured: the vehicle, the trade, the trip. */
export function riskOf(type: string, d: Answers): string | null {
  const joined = (...v: Array<string | undefined>) => v.filter(Boolean).join(" ") || null;
  if (type === "motor") return joined(joined(d.make, d.model) ?? d.make_model, d.reg_no ? `(${d.reg_no})` : undefined);
  return d.liability_type ?? d.eng_type ?? d.trade ?? d.goods ?? d.destination ?? d.region ?? d.property ?? d.occupancy ?? d.plan_type ?? d.requirement?.slice(0, 80) ?? d.cover_type ?? null;
}

export function cleanTerms(type: string, raw: Record<string, unknown> | null | undefined): Answers {
  return Object.fromEntries(quoteTermsFor(type).map((t) => [t.key, text(raw?.[t.key], 200)] as const).filter(([, v]) => v));
}

/* ───────────────────────────── the pick list ───────────────────────────── */

/** What a new request can be for: every policy type, with the ones WCA kept apart named on their own. */
export const RFQ_CATEGORIES: Array<{ value: string; label: string; type: string; line?: string }> = [
  ...["motor", "workmen_comp", "group_personal_accident", "group_health", "health", "travel", "fire", "home", "marine"].map((t) => ({ value: t, label: GENERAL_POLICY_TYPES.find(([k]) => k === t)![1], type: t })),
  { value: "liability", label: "Liability", type: "general_other", line: "Liability" }, { value: "engineering", label: "Engineering", type: "general_other", line: "Engineering" },
  { value: "group_term", label: "Group Term Life", type: "life_other", line: "Group Term Life" },
  ...["critical_illness", "personal_accident", "burglary", "general_other"].map((t) => ({ value: t, label: GENERAL_POLICY_TYPES.find(([k]) => k === t)![1], type: t })),
  ...LIFE_POLICY_TYPES.map(([type, label]) => ({ value: type, label, type })),
];
export const categoryOf = (type: string, line?: string) => (RFQ_CATEGORIES.find((c) => c.type === type && c.line && c.line === line) ?? RFQ_CATEGORIES.find((c) => c.type === type && !c.line))?.value ?? type;
export const productOfType = (type: string) => (LIFE_KEYS.has(type) ? "life_insurance" : ["health", "critical_illness", "group_health"].includes(type) ? "health_insurance" : "general_insurance");
