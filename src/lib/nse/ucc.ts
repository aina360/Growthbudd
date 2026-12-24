/**
 * Registering a client on NSE MF Invest — the 183-field UCC record
 * (registration/CLIENTCOMMON183) and the FATCA declaration
 * (registration/FATCA). Pure: no I/O, tested in tests/nse-ucc.test.ts.
 *
 * The code lists are NSE's own masters, from its "Web file structure"
 * document (tax status, occupation, state, country, relation, income, wealth
 * source). Two traps in them: the state list is NOT the usual one (Gujarat is
 * GU, Uttarakhand is UL) and the UCC's foreign country is a three-digit code
 * (230 = USA) while FATCA's is the ISO letters (US).
 */

/** ISO → NSE's DD/MM/YYYY. (Kept here, not imported, so the form can use this module in the browser.) */
function dmy(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

type Opt = readonly [code: string, label: string];

export const UCC_TAX_STATUSES: readonly (readonly [string, string, "person" | "minor" | "nri" | "huf" | "entity"])[] = [
  ["01", "Individual", "person"],
  ["02", "On behalf of minor", "minor"],
  ["03", "HUF", "huf"],
  ["04", "Company", "entity"],
  ["05", "AOP", "entity"],
  ["06", "Partnership firm", "entity"],
  ["07", "Body corporate", "entity"],
  ["08", "Trust", "entity"],
  ["09", "Society", "entity"],
  ["10", "Others", "entity"],
  ["11", "NRI – Others", "nri"],
  ["13", "Sole proprietorship", "person"],
  ["21", "NRI – Repatriable (NRE)", "nri"],
  ["24", "NRI – Non-repatriable (NRO)", "nri"],
  ["26", "NRI child", "minor"],
  ["28", "NRI minor (NRO)", "minor"],
  ["47", "LLP", "entity"],
  ["61", "OCI – Repatriable", "nri"],
  ["62", "OCI – Non-repatriable", "nri"],
  ["70", "Person of Indian Origin", "nri"],
];

export function taxStatusKind(code: string): "person" | "minor" | "nri" | "huf" | "entity" {
  return UCC_TAX_STATUSES.find((t) => t[0] === code)?.[2] ?? "person";
}

/** UCC occupation (and FATCA occupation) codes, with FATCA's occupation type. */
export const UCC_OCCUPATIONS: readonly (readonly [string, string, "B" | "S" | "O" | "X"])[] = [
  ["01", "Business", "B"],
  ["02", "Services", "S"],
  ["03", "Professional", "S"],
  ["04", "Agriculture", "S"],
  ["05", "Retired", "O"],
  ["06", "Housewife", "O"],
  ["07", "Student", "O"],
  ["08", "Others", "O"],
];

export const UCC_STATES: readonly Opt[] = [
  ["AN", "Andaman & Nicobar"], ["AP", "Andhra Pradesh"], ["AR", "Arunachal Pradesh"], ["AS", "Assam"],
  ["BH", "Bihar"], ["CH", "Chandigarh"], ["CG", "Chhattisgarh"], ["DN", "Dadra & Nagar Haveli"], ["DD", "Daman & Diu"],
  ["GO", "Goa"], ["GU", "Gujarat"], ["HA", "Haryana"], ["HP", "Himachal Pradesh"], ["JM", "Jammu & Kashmir"],
  ["JK", "Jharkhand"], ["KA", "Karnataka"], ["KE", "Kerala"], ["LD", "Lakshadweep"],
  ["MP", "Madhya Pradesh"], ["MA", "Maharashtra"], ["MN", "Manipur"], ["ME", "Meghalaya"], ["MI", "Mizoram"],
  ["NA", "Nagaland"], ["ND", "Delhi"], ["OR", "Odisha"], ["PO", "Puducherry"], ["PU", "Punjab"],
  ["RA", "Rajasthan"], ["SI", "Sikkim"], ["TN", "Tamil Nadu"], ["TG", "Telangana"], ["TR", "Tripura"],
  ["UP", "Uttar Pradesh"], ["UL", "Uttarakhand"], ["WB", "West Bengal"], ["OH", "Others"],
];

export const UCC_RELATIONS: readonly Opt[] = [
  ["01", "Aunt"], ["02", "Brother-in-law"], ["03", "Brother"], ["04", "Daughter"], ["05", "Daughter-in-law"],
  ["06", "Father"], ["07", "Father-in-law"], ["08", "Granddaughter"], ["09", "Grandfather"], ["10", "Grandmother"],
  ["11", "Grandson"], ["12", "Mother-in-law"], ["13", "Mother"], ["14", "Nephew"], ["15", "Niece"],
  ["16", "Sister"], ["17", "Sister-in-law"], ["18", "Son"], ["19", "Son-in-law"], ["20", "Spouse"],
  ["21", "Uncle"], ["22", "Others"], ["23", "Court-appointed legal guardian"],
];

export const UCC_GUARDIAN_RELATIONS: readonly Opt[] = [["06", "Father"], ["13", "Mother"], ["23", "Court-appointed legal guardian"]];

/** SEBI's whose-contact declaration. */
export const UCC_DECLARATIONS: readonly Opt[] = [
  ["SE", "Self"], ["SP", "Spouse"], ["DC", "Dependent children"], ["DP", "Dependent parents"],
  ["DS", "Dependent siblings"], ["GD", "Guardian"],
];

export const UCC_KYC_TYPES: readonly Opt[] = [["K", "KRA compliant"], ["C", "CKYC compliant"], ["B", "Biometric KYC"], ["E", "Aadhaar e-KYC (PAN)"]];

export const UCC_ACCOUNT_TYPES: readonly Opt[] = [["SB", "Savings"], ["CB", "Current"], ["NE", "NRE"], ["NO", "NRO"]];

export const UCC_ID_TYPES: readonly Opt[] = [["1", "PAN"], ["2", "Aadhaar (last 4 digits)"], ["3", "Driving licence"], ["4", "OCI / passport"]];

export const COUNTRIES: readonly Opt[] = [
  ["IN", "India"], ["US", "United States"], ["GB", "United Kingdom"], ["AE", "United Arab Emirates"], ["SG", "Singapore"],
  ["CA", "Canada"], ["AU", "Australia"], ["NZ", "New Zealand"], ["SA", "Saudi Arabia"], ["QA", "Qatar"], ["KW", "Kuwait"],
  ["OM", "Oman"], ["BH", "Bahrain"], ["DE", "Germany"], ["FR", "France"], ["NL", "Netherlands"], ["CH", "Switzerland"],
  ["IE", "Ireland"], ["HK", "Hong Kong"], ["MY", "Malaysia"], ["JP", "Japan"], ["ZA", "South Africa"], ["KE", "Kenya"],
  ["TZ", "Tanzania"], ["UG", "Uganda"], ["NG", "Nigeria"], ["SE", "Sweden"], ["IT", "Italy"],
];

/** NSE's three-digit country master: the UCC's foreign address uses it, FATCA does not. */
const UCC_COUNTRY: Record<string, string> = {
  IN: "101", US: "230", GB: "229", AE: "228", SG: "196", CA: "039", AU: "014", NZ: "157", SA: "191", QA: "178", KW: "118",
  OM: "165", BH: "018", DE: "081", FR: "074", NL: "154", CH: "210", IE: "105", HK: "098", MY: "133", JP: "110", ZA: "201", KE: "114",
  TZ: "214", UG: "226", NG: "160", SE: "209", IT: "108",
};

export const FATCA_INCOME_SLABS: readonly Opt[] = [
  ["31", "Below ₹1 lakh"], ["32", "₹1 – 5 lakh"], ["33", "₹5 – 10 lakh"], ["34", "₹10 – 25 lakh"],
  ["35", "₹25 lakh – ₹1 crore"], ["36", "Above ₹1 crore"],
];

export const FATCA_WEALTH_SOURCES: readonly Opt[] = [
  ["01", "Salary"], ["02", "Business income"], ["03", "Gift"], ["04", "Ancestral property"],
  ["05", "Rental income"], ["06", "Prize money"], ["07", "Royalty"], ["08", "Others"],
];

// ─── the form ───────────────────────────────────────────────────────────────

export type UccPerson = {
  firstName: string;
  middleName: string;
  lastName: string;
  /** ISO date. */
  dob: string;
  pan: string;
  kycType: string;
  ckyc: string;
  email: string;
  mobile: string;
  emailDecl: string;
  mobileDecl: string;
};

export type UccNominee = {
  name: string;
  relation: string;
  sharePct: number;
  dob: string;
  minor: boolean;
  guardianName: string;
  guardianPan: string;
  idType: string;
  idNumber: string;
  email: string;
  mobile: string;
  sameAddress: boolean;
  address1: string;
  city: string;
  pincode: string;
  country: string;
};

export type UccForm = {
  clientCode: string;
  taxStatus: string;
  holding: "SI" | "JO" | "AS";
  gender: "M" | "F" | "O" | "";
  occupation: string;
  primary: UccPerson;
  second: UccPerson | null;
  third: UccPerson | null;
  guardian: (UccPerson & { relation: string }) | null;
  /** P physical (statement of account), D demat. */
  clientType: "P" | "D";
  defaultDp: "CDSL" | "NSDL" | "";
  dpId: string;
  dpClientId: string;
  bank: { accountType: string; accountNo: string; ifsc: string; micr: string };
  chequeName: string;
  address: { line1: string; line2: string; line3: string; city: string; state: string; pincode: string; country: string };
  foreign: { line1: string; line2: string; line3: string; city: string; state: string; pincode: string; country: string } | null;
  communication: "E" | "P" | "M";
  paperless: "Z" | "P";
  nominationOpt: boolean;
  /** Nothing on record says whether the client nominates or opts out: it is
   *  asked, never assumed. */
  nominationAsk?: boolean;
  /** NSE takes OTP or a wet signature (v1.9.8). */
  nominationAuth: "O" | "W";
  nominees: UccNominee[];
  nomineeSoa: boolean;
  fatca: {
    file: boolean;
    placeOfBirth: string;
    countryOfBirth: string;
    taxResidency: string;
    tin: string;
    sourceOfWealth: string;
    incomeSlab: string;
    pep: "N" | "Y" | "R";
  };
};

export const emptyPerson = (): UccPerson => ({
  firstName: "", middleName: "", lastName: "", dob: "", pan: "", kycType: "K", ckyc: "", email: "", mobile: "", emailDecl: "SE", mobileDecl: "SE",
});

// ─── from the CRM's client master ───────────────────────────────────────────

export type ClientForUcc = {
  name: string;
  pan: string;
  dob: string | null;
  gender: string | null;
  email: string | null;
  phone: string | null;
  investorCategory: string | null;
  taxStatus: string | null;
  occupation: string | null;
  incomeRange: string | null;
  modeOfHolding: string | null;
  birthPlace: string | null;
  ckycNumber: string | null;
  mobileRelation: string | null;
  emailRelation: string | null;
  address: { line1?: string; city?: string; state?: string; pincode?: string; country?: string } | null;
  nominees: { name: string; relation?: string; dob?: string; mobile?: string; pan?: string; idType?: string; sharePct?: number; aadhaarLast4?: string }[] | null;
  nominationOptOut: boolean;
  guardian: { name?: string; pan?: string; dob?: string; relation?: string; mobile?: string; email?: string } | null;
  nri: { countryOfResidence?: string; overseasAddress?: string; taxResidencyCountry?: string; foreignTin?: string; accountType?: string } | null;
  secondHolderFirstName: string | null;
  secondHolderLastName: string | null;
  bankIfsc: string | null;
  /** The firm's holding mode for orders: P physical, C/N demat. */
  firmDematPhysical: "P" | "C" | "N";
};

const up = (v: string | null | undefined) => (v ?? "").trim().toUpperCase();
const digits10 = (v: string | null | undefined) => {
  const d = (v ?? "").replace(/\D/g, "");
  return d.length >= 10 ? d.slice(-10) : d;
};

/** "Rahul Kumar Shah" → first / middle / last. */
export function splitName(full: string): { firstName: string; middleName: string; lastName: string } {
  const parts = up(full).replace(/[^A-Z .'-]/g, " ").split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return { firstName: parts[0] ?? "", middleName: "", lastName: "" };
  if (parts.length === 2) return { firstName: parts[0], middleName: "", lastName: parts[1] };
  return { firstName: parts[0], middleName: parts.slice(1, -1).join(" "), lastName: parts[parts.length - 1] };
}

function byLabel(list: readonly Opt[], label: string | null | undefined): string | null {
  const l = (label ?? "").trim().toLowerCase();
  if (!l) return null;
  return list.find(([c, x]) => x.toLowerCase() === l || c.toLowerCase() === l)?.[0] ?? null;
}

export function stateCode(name: string | null | undefined): string {
  const n = (name ?? "").trim().toLowerCase().replace(/&/g, "and").replace(/\s+/g, " ");
  if (!n) return "";
  const hit = UCC_STATES.find(([c, label]) => c.toLowerCase() === n || label.toLowerCase().replace(/&/g, "and") === n);
  if (hit) return hit[0];
  const loose: Record<string, string> = {
    "new delhi": "ND", "nct of delhi": "ND", orissa: "OR", pondicherry: "PO", uttaranchal: "UL",
    "jammu and kashmir": "JM", ladakh: "JM", "daman and diu": "DD",
    "dadra and nagar haveli and daman and diu": "DN", "andaman and nicobar islands": "AN",
  };
  return loose[n] ?? "";
}

export function countryCode(name: string | null | undefined): string {
  const n = (name ?? "").trim().toLowerCase();
  if (!n) return "";
  const hit = COUNTRIES.find(([c, label]) => c.toLowerCase() === n || label.toLowerCase() === n);
  if (hit) return hit[0];
  const loose: Record<string, string> = { usa: "US", "u.s.a.": "US", uk: "GB", "great britain": "GB", england: "GB", uae: "AE", dubai: "AE" };
  return loose[n] ?? "";
}

export function relationCode(text: string | null | undefined): string {
  const t = (text ?? "").trim().toLowerCase();
  if (!t) return "";
  if (["wife", "husband", "spouse"].includes(t)) return "20";
  return byLabel(UCC_RELATIONS, t) ?? (/court/.test(t) ? "23" : "22");
}

function taxStatusFor(c: ClientForUcc): string {
  const t = (c.taxStatus ?? "").toLowerCase();
  if (/nre/.test(t)) return "21";
  if (/nro/.test(t)) return c.investorCategory === "minor" ? "28" : "24";
  if (/pio|indian origin/.test(t)) return "70";
  switch (c.investorCategory) {
    case "minor":
      return "02";
    case "huf":
      return "03";
    case "nri":
      return c.nri?.accountType === "nro" ? "24" : "21";
    case "sole_proprietor":
      return "13";
    case "company":
    case "corporate":
      return "04";
    case "llp":
      return "47";
    case "partnership":
      return "06";
    case "trust":
      return "08";
    case "aop_boi":
      return /society/.test(t) ? "09" : "05";
    default:
      return "01";
  }
}

function occupationFor(text: string | null | undefined): string {
  const t = (text ?? "").toLowerCase();
  if (!t) return "";
  if (/salar|service|employ(ed|ee)$/.test(t) && !/self/.test(t)) return "02";
  if (/self|business|owner|trader/.test(t)) return "01";
  if (/profession|doctor|ca\b|lawyer|consult/.test(t)) return "03";
  if (/agri|farm/.test(t)) return "04";
  if (/retire/.test(t)) return "05";
  if (/home|house/.test(t)) return "06";
  if (/student/.test(t)) return "07";
  return "08";
}

function incomeSlabFor(range: string | null | undefined): string {
  const r = range ?? "";
  if (/Below ₹5L/.test(r)) return "32";
  if (/₹5L – ₹15L/.test(r)) return "33";
  if (/₹15L – ₹50L/.test(r)) return "34";
  if (/₹50L – ₹1Cr/.test(r)) return "35";
  if (/₹1Cr|Above ₹5Cr/.test(r)) return "36";
  return "";
}

/** Split a typed address into three lines (NSE: 120 characters each; 40 for an overseas address). */
export function addressLines(text: string | null | undefined, max = 120): [string, string, string] {
  const words = up(text).replace(/\s+/g, " ").split(" ").filter(Boolean);
  const lines: string[] = ["", "", ""];
  let i = 0;
  for (const w of words) {
    if (i > 2) {
      lines[2] = `${lines[2]} ${w}`.trim().slice(0, max);
      continue;
    }
    if (`${lines[i]} ${w}`.trim().length > max) i++;
    if (i > 2) continue;
    lines[i] = `${lines[i]} ${w}`.trim().slice(0, max);
  }
  return [lines[0], lines[1], lines[2]];
}

/** A first draft of the NSE record from what the CRM already holds. Everything stays editable. */
export function draftFromClient(c: ClientForUcc): UccForm {
  const taxStatus = taxStatusFor(c);
  const kind = taxStatusKind(taxStatus);
  const name = splitName(c.name);
  const holding: UccForm["holding"] = /anyone|survivor/i.test(c.modeOfHolding ?? "") ? "AS" : /joint/i.test(c.modeOfHolding ?? "") ? "JO" : "SI";
  const [l1, l2, l3] = addressLines(c.address?.line1);
  const declFor = (rel: string | null) => byLabel(UCC_DECLARATIONS, rel) ?? "SE";
  const primary: UccPerson = {
    ...name,
    dob: c.dob ?? "",
    pan: up(c.pan),
    kycType: c.ckycNumber ? "C" : "K",
    ckyc: (c.ckycNumber ?? "").replace(/\D/g, "").slice(0, 14),
    email: (c.email ?? "").trim(),
    mobile: digits10(c.phone),
    emailDecl: declFor(c.emailRelation),
    mobileDecl: declFor(c.mobileRelation),
  };
  const second =
    holding !== "SI" && (c.secondHolderFirstName || c.secondHolderLastName)
      ? { ...emptyPerson(), firstName: up(c.secondHolderFirstName), lastName: up(c.secondHolderLastName) }
      : holding !== "SI"
        ? emptyPerson()
        : null;
  const guardian =
    kind === "minor"
      ? {
          ...emptyPerson(),
          ...splitName(c.guardian?.name ?? ""),
          dob: c.guardian?.dob ?? "",
          pan: up(c.guardian?.pan),
          email: (c.guardian?.email ?? "").trim(),
          mobile: digits10(c.guardian?.mobile),
          relation: c.guardian?.relation === "mother" ? "13" : c.guardian?.relation === "court_appointed" ? "23" : "06",
        }
      : null;
  const country = countryCode(c.address?.country) || "IN";
  const resident = kind !== "nri";
  const foreignCountry = countryCode(c.nri?.countryOfResidence);
  const [f1, f2, f3] = addressLines(c.nri?.overseasAddress, 40);
  const canNominate = kind === "person" || kind === "nri";
  const nominees: UccNominee[] = canNominate
    ? (c.nominees ?? []).slice(0, 3).map((n, i, all) => {
        const minor = !!n.dob && ageOn(n.dob, new Date()) < 18;
        const idIsPan = /^[A-Z]{5}\d{4}[A-Z]$/.test(up(n.pan));
        return {
          name: up(n.name).slice(0, 70),
          relation: relationCode(n.relation),
          sharePct: n.sharePct ?? (all.length === 1 ? 100 : Math.floor(100 / all.length) + (i === 0 ? 100 % all.length : 0)),
          dob: n.dob ?? "",
          minor,
          guardianName: "",
          guardianPan: "",
          idType: idIsPan ? "1" : n.aadhaarLast4 ? "2" : n.pan ? (n.idType === "passport" ? "4" : n.idType === "driving_licence" ? "3" : "1") : "",
          idNumber: idIsPan ? up(n.pan) : n.aadhaarLast4 ? n.aadhaarLast4 : up(n.pan),
          email: "",
          mobile: digits10(n.mobile),
          sameAddress: true,
          address1: "",
          city: "",
          pincode: "",
          country: "INDIA",
        };
      })
    : [];
  const occ = occupationFor(c.occupation);
  return {
    clientCode: up(c.pan).slice(0, 10),
    taxStatus,
    holding: kind === "person" || kind === "nri" ? holding : "SI",
    gender: (["M", "F", "O"].includes(c.gender ?? "") ? c.gender : "") as UccForm["gender"],
    occupation: occ,
    primary,
    second: kind === "person" || kind === "nri" ? second : null,
    third: null,
    guardian,
    clientType: c.firmDematPhysical === "P" ? "P" : "D",
    defaultDp: c.firmDematPhysical === "C" ? "CDSL" : c.firmDematPhysical === "N" ? "NSDL" : "",
    dpId: "",
    dpClientId: "",
    bank: { accountType: kind === "nri" ? (c.nri?.accountType === "nro" ? "NO" : "NE") : kind === "entity" ? "CB" : "SB", accountNo: "", ifsc: up(c.bankIfsc), micr: "" },
    chequeName: "",
    address: { line1: l1, line2: l2, line3: l3, city: up(c.address?.city), state: stateCode(c.address?.state), pincode: (c.address?.pincode ?? "").replace(/\D/g, "").slice(0, 6), country: resident ? "INDIA" : country === "IN" ? "INDIA" : country },
    foreign: kind === "nri" ? { line1: f1, line2: f2, line3: f3, city: "", state: "", pincode: "", country: foreignCountry } : null,
    communication: "E",
    paperless: "Z",
    nominationOpt: canNominate && nominees.length > 0 && !c.nominationOptOut,
    nominationAsk: canNominate && !nominees.length && !c.nominationOptOut,
    nominationAuth: "O",
    nominees,
    nomineeSoa: true,
    fatca: {
      file: kind !== "entity",
      placeOfBirth: up(c.birthPlace),
      countryOfBirth: "IN",
      taxResidency: kind === "nri" ? countryCode(c.nri?.taxResidencyCountry) || foreignCountry || "" : "IN",
      tin: kind === "nri" && countryCode(c.nri?.taxResidencyCountry) && countryCode(c.nri?.taxResidencyCountry) !== "IN" ? (c.nri?.foreignTin ?? "") : up(c.pan),
      sourceOfWealth: occ === "02" ? "01" : occ === "01" ? "02" : "08",
      incomeSlab: incomeSlabFor(c.incomeRange),
      pep: "N",
    },
  };
}

function ageOn(dobIso: string, on: Date): number {
  const d = new Date(`${dobIso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return 99;
  let a = on.getUTCFullYear() - d.getUTCFullYear();
  const m = on.getUTCMonth() - d.getUTCMonth();
  if (m < 0 || (m === 0 && on.getUTCDate() < d.getUTCDate())) a--;
  return a;
}

// ─── checks ─────────────────────────────────────────────────────────────────

const PAN_RE = /^[A-Z]{5}\d{4}[A-Z]$/;
const IFSC = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

function checkPerson(p: UccPerson, who: string, e: string[], opts: { needContact: boolean }) {
  if (!p.firstName.trim()) e.push(`${who}: enter the first name.`);
  if (!ISO.test(p.dob)) e.push(`${who}: enter the date of birth.`);
  if (!PAN_RE.test(up(p.pan))) e.push(`${who}: enter a valid PAN.`);
  if (p.kycType === "C" && !/^\d{14}$/.test(p.ckyc)) e.push(`${who}: a CKYC-compliant KYC needs the 14-digit CKYC number.`);
  if (opts.needContact) {
    if (!EMAIL_RE.test(p.email.trim())) e.push(`${who}: enter an email address.`);
    if (!/^\d{10}$/.test(p.mobile)) e.push(`${who}: enter a 10-digit mobile number.`);
  }
}

/** What is wrong with the record before it is sent. Empty = fine. */
export function validateUcc(f: UccForm, todayIso: string): string[] {
  const e: string[] = [];
  const kind = taxStatusKind(f.taxStatus);
  if (!/^[A-Z0-9]{1,10}$/.test(up(f.clientCode))) e.push("The client code is 1–10 letters or digits.");
  if (!UCC_TAX_STATUSES.some((t) => t[0] === f.taxStatus)) e.push("Pick the tax status.");
  if (!f.occupation) e.push("Pick the occupation.");
  if (kind !== "entity" && kind !== "huf" && !f.gender) e.push("Pick the gender.");
  checkPerson(f.primary, kind === "entity" ? "The entity" : "First holder", e, { needContact: kind !== "minor" });
  if (kind === "minor") {
    if (!f.guardian) e.push("A minor needs the guardian's details.");
    else {
      checkPerson(f.guardian, "Guardian", e, { needContact: true });
      if (!UCC_GUARDIAN_RELATIONS.some(([c]) => c === f.guardian!.relation)) e.push("Guardian: pick the relation.");
    }
    if (ISO.test(f.primary.dob) && ageOn(f.primary.dob, new Date(`${todayIso}T00:00:00Z`)) >= 18) e.push("A minor's date of birth must be under 18 years ago.");
  }
  if (f.holding !== "SI") {
    if (kind !== "person" && kind !== "nri") e.push("Only an individual can hold jointly.");
    else if (!f.second) e.push("Joint holding needs the second holder.");
    else checkPerson(f.second, "Second holder", e, { needContact: true });
  }
  if (f.third) checkPerson(f.third, "Third holder", e, { needContact: true });
  if (f.clientType === "D") {
    if (!f.defaultDp) e.push("Pick the depository (CDSL or NSDL).");
    if (!/^[A-Z0-9]{8}$/.test(up(f.dpId))) e.push("Enter the 8-character DP ID.");
    if (!/^\d{8,16}$/.test(f.dpClientId.trim())) e.push("Enter the client's DP client ID.");
  }
  if (!UCC_ACCOUNT_TYPES.some(([c]) => c === f.bank.accountType)) e.push("Pick the bank account type.");
  if (!/^\d{6,40}$/.test(f.bank.accountNo.replace(/\s+/g, ""))) e.push("Enter the full bank account number.");
  if (!IFSC.test(up(f.bank.ifsc))) e.push("Enter a valid IFSC.");
  if (kind === "nri") {
    if (!f.foreign?.line1.trim() || !f.foreign.city.trim() || !f.foreign.country) e.push("An NRI needs the overseas address (line, city, country).");
    if (f.foreign && !f.foreign.pincode.trim()) e.push("Enter the overseas postal code.");
    if (f.foreign && !f.foreign.state.trim()) e.push("Enter the overseas state or province.");
  } else {
    if (!f.address.line1.trim()) e.push("Enter the address.");
    if (!f.address.city.trim()) e.push("Enter the city.");
    if (!UCC_STATES.some(([c]) => c === f.address.state)) e.push("Pick the state.");
    if (!/^\d{6}$/.test(f.address.pincode)) e.push("Enter the 6-digit pincode.");
  }
  if (f.nominationAsk && (kind === "person" || kind === "nri")) e.push("Pick whether the client nominates or opts out.");
  if (f.nominationOpt) {
    if (kind !== "person" && kind !== "nri") e.push("Only an individual can nominate.");
    if (!f.nominees.length) e.push("Add a nominee, or record that the client opts out.");
    if (f.nominees.length > 3) e.push("NSE takes at most three nominees.");
    const total = f.nominees.reduce((a, n) => a + (Number(n.sharePct) || 0), 0);
    if (f.nominees.length && Math.abs(total - 100) > 0.001) e.push("Nominee shares must add up to 100%.");
    f.nominees.forEach((n, i) => {
      const who = `Nominee ${i + 1}`;
      if (!n.name.trim()) e.push(`${who}: enter the name.`);
      if (!UCC_RELATIONS.some(([c]) => c === n.relation)) e.push(`${who}: pick the relation.`);
      if (!UCC_ID_TYPES.some(([c]) => c === n.idType) || !n.idNumber.trim()) e.push(`${who}: enter an identity document.`);
      else if (n.idType === "1" && !PAN_RE.test(up(n.idNumber))) e.push(`${who}: the PAN is not valid.`);
      else if (n.idType === "2" && !/^\d{4}$/.test(n.idNumber.trim())) e.push(`${who}: give the last 4 digits of the Aadhaar.`);
      if (!/^\d{10}$/.test(n.mobile) && !EMAIL_RE.test(n.email.trim())) e.push(`${who}: enter a mobile number or an email address.`);
      if (n.minor) {
        if (!ISO.test(n.dob)) e.push(`${who}: a minor nominee needs the date of birth.`);
        if (!n.guardianName.trim()) e.push(`${who}: a minor nominee needs a guardian.`);
      }
      if (!n.sameAddress && (!n.address1.trim() || !n.city.trim() || !n.pincode.trim())) e.push(`${who}: enter the address, or use the client's.`);
    });
  }
  if (f.fatca.file && kind !== "entity") {
    if (!f.fatca.placeOfBirth.trim()) e.push("FATCA: enter the place of birth.");
    if (!f.fatca.countryOfBirth) e.push("FATCA: pick the country of birth.");
    if (!f.fatca.taxResidency) e.push("FATCA: pick the country of tax residency.");
    if (!f.fatca.tin.trim()) e.push("FATCA: enter the tax identification number.");
    if (!f.fatca.sourceOfWealth) e.push("FATCA: pick the source of wealth.");
    if (!f.fatca.incomeSlab) e.push("FATCA: pick the income range.");
  }
  return e;
}

/** Which step of the registration form an error belongs to. */
export type UccStep = "client" | "bank" | "nominee" | "fatca";
export function uccStepOf(error: string): UccStep {
  if (/nominee|nominate/i.test(error)) return "nominee";
  if (/^FATCA/.test(error)) return "fatca";
  if (/bank|IFSC|address|\bcity\b|\bstate\b|pincode|postal/i.test(error) && !/holder|guardian|entity:/i.test(error)) return "bank";
  return "client";
}

// ─── NSE's bodies ───────────────────────────────────────────────────────────

const d = (iso: string) => (ISO.test(iso) ? dmy(iso) : "");

function holderBlock(prefix: "second_holder" | "third_holder", p: UccPerson | null) {
  return {
    [`${prefix}_first_name`]: p ? up(p.firstName) : "",
    [`${prefix}_middle_name`]: p ? up(p.middleName) : "",
    [`${prefix}_last_name`]: p ? up(p.lastName) : "",
  };
}

function nomineeBlock(i: 1 | 2 | 3, n: UccNominee | undefined, f: UccForm) {
  const k = (x: string) => `nominee_${i}_${x}`;
  if (!n) {
    return {
      [k("name")]: "", [k("relationship")]: "", [k("applicable")]: "", [k("minor_flag")]: "", [k("dob")]: "", [k("guardian")]: "",
      [k("guardian_pan")]: "", [k("identity_type")]: "", [k("identity_number")]: "", [k("email")]: "", [k("mobile")]: "",
      [k("address1")]: "", [k("address2")]: "", [k("address3")]: "", [k("city")]: "", [k("pin")]: "", [k("country")]: "",
    };
  }
  const own = f.foreign && taxStatusKind(f.taxStatus) === "nri" ? f.foreign : f.address;
  return {
    [k("name")]: up(n.name).slice(0, 70),
    [k("relationship")]: n.relation,
    [k("applicable")]: String(Number(n.sharePct) || 0),
    [k("minor_flag")]: n.minor ? "Y" : "N",
    [k("dob")]: d(n.dob),
    [k("guardian")]: n.minor ? up(n.guardianName).slice(0, 35) : "",
    [k("guardian_pan")]: n.minor ? up(n.guardianPan) : "",
    [k("identity_type")]: n.idType,
    [k("identity_number")]: n.idType === "1" ? up(n.idNumber) : n.idNumber.trim(),
    [k("email")]: n.email.trim(),
    [k("mobile")]: n.mobile,
    // NSE: "IF THE ADDRESS OF NOMINEE AS THAT OF FH, SPECIFY AS SAME".
    [k("address1")]: n.sameAddress ? "SAME" : up(n.address1).slice(0, 40),
    [k("address2")]: "",
    [k("address3")]: "",
    [k("city")]: n.sameAddress ? up(own.city) : up(n.city),
    [k("pin")]: n.sameAddress ? own.pincode : n.pincode.trim(),
    [k("country")]: n.sameAddress ? (own.country === "IN" ? "INDIA" : up(own.country)) : up(n.country) || "INDIA",
  };
}

/** NSE's CLIENTCOMMON183 body for one client. */
export function uccPayload(f: UccForm) {
  const kind = taxStatusKind(f.taxStatus);
  const p = f.primary;
  const g = kind === "minor" ? f.guardian : null;
  const demat = f.clientType === "D";
  const cdsl = demat && f.defaultDp === "CDSL";
  const nsdl = demat && f.defaultDp === "NSDL";
  const nri = kind === "nri" && f.foreign;
  const noms = f.nominationOpt ? f.nominees : [];
  const rec: Record<string, string> = {
    client_code: up(f.clientCode),
    primary_holder_first_name: up(p.firstName),
    primary_holder_middle_name: up(p.middleName),
    primary_holder_last_name: up(p.lastName),
    tax_status: f.taxStatus,
    gender: f.gender,
    primary_holder_dob_incorporation: d(p.dob),
    occupation_code: f.occupation,
    holding_nature: f.holding,
    ...holderBlock("second_holder", f.holding !== "SI" ? f.second : null),
    ...holderBlock("third_holder", f.holding !== "SI" ? f.third : null),
    second_holder_dob: f.holding !== "SI" && f.second ? d(f.second.dob) : "",
    third_holder_dob: f.holding !== "SI" && f.third ? d(f.third.dob) : "",
    guardian_first_name: g ? up(g.firstName) : "",
    guardian_middle_name: g ? up(g.middleName) : "",
    guardian_last_name: g ? up(g.lastName) : "",
    guardian_dob: g ? d(g.dob) : "",
    primary_holder_pan_exempt: "N",
    second_holder_pan_exempt: f.holding !== "SI" && f.second ? "N" : "",
    third_holder_pan_exempt: f.holding !== "SI" && f.third ? "N" : "",
    guardian_pan_exempt: g ? "N" : "",
    primary_holder_pan: up(p.pan),
    second_holder_pan: f.holding !== "SI" && f.second ? up(f.second.pan) : "",
    third_holder_pan: f.holding !== "SI" && f.third ? up(f.third.pan) : "",
    guardian_pan: g ? up(g.pan) : "",
    primary_holder_exempt_category: "",
    second_holder_exempt_category: "",
    third_holder_exempt_category: "",
    guardian_exempt_category: "",
    client_type: f.clientType,
    pms: demat ? "N" : "",
    default_dp: demat ? f.defaultDp : "",
    cdsl_dpid: cdsl ? up(f.dpId) : "",
    cdslcltid: cdsl ? f.dpClientId.trim() : "",
    cmbp_id: "",
    nsdldpid: nsdl ? up(f.dpId) : "",
    nsdlcltid: nsdl ? f.dpClientId.trim() : "",
    account_type_1: f.bank.accountType,
    account_no_1: f.bank.accountNo.replace(/\s+/g, ""),
    micr_no_1: f.bank.micr.trim(),
    ifsc_code_1: up(f.bank.ifsc),
    default_bank_flag_1: "Y",
  };
  for (const i of [2, 3, 4, 5]) {
    rec[`account_type_${i}`] = "";
    rec[`account_no_${i}`] = "";
    rec[`micr_no_${i}`] = "";
    rec[`ifsc_code_${i}`] = "";
    rec[`default_bank_flag_${i}`] = "";
  }
  Object.assign(rec, {
    cheque_name: up(f.chequeName).slice(0, 35),
    div_pay_mode: "02",
    address_1: nri ? "" : up(f.address.line1).slice(0, 120),
    address_2: nri ? "" : up(f.address.line2).slice(0, 120),
    address_3: nri ? "" : up(f.address.line3).slice(0, 120),
    city: nri ? "" : up(f.address.city).slice(0, 35),
    state: nri ? "" : f.address.state,
    pincode: nri ? "" : f.address.pincode,
    country: nri ? "" : "INDIA",
    resi_phone: "",
    resi_fax: "",
    office_phone: "",
    office_fax: "",
    email: (kind === "minor" && g ? g.email : p.email).trim(),
    communication_mode: f.communication,
    foreign_address_1: nri ? up(f.foreign!.line1).slice(0, 40) : "",
    foreign_address_2: nri ? up(f.foreign!.line2).slice(0, 40) : "",
    foreign_address_3: nri ? up(f.foreign!.line3).slice(0, 40) : "",
    foreign_address_city: nri ? up(f.foreign!.city).slice(0, 35) : "",
    foreign_address_pincode: nri ? f.foreign!.pincode.trim().slice(0, 10) : "",
    foreign_address_state: nri ? up(f.foreign!.state).slice(0, 50) : "",
    foreign_address_country: nri ? UCC_COUNTRY[f.foreign!.country] ?? f.foreign!.country : "",
    foreign_address_resi_phone: "",
    foreign_address_fax: "",
    foreign_address_off_phone: "",
    foreign_address_off_fax: "",
    indian_mobile_no: kind === "minor" && g ? g.mobile : p.mobile,
    primary_holder_kyc_type: p.kycType,
    primary_holder_ckyc_number: p.kycType === "C" ? p.ckyc : "",
    second_holder_kyc_type: f.holding !== "SI" && f.second ? f.second.kycType : "",
    second_holder_ckyc_number: f.holding !== "SI" && f.second?.kycType === "C" ? f.second.ckyc : "",
    third_holder_kyc_type: f.holding !== "SI" && f.third ? f.third.kycType : "",
    third_holder_ckyc_number: f.holding !== "SI" && f.third?.kycType === "C" ? f.third.ckyc : "",
    guardian_kyc_type: g ? g.kycType : "",
    guardian_ckyc_number: g?.kycType === "C" ? g.ckyc : "",
    primary_holder_kra_exempt_ref_no: "",
    second_holder_kra_exempt_ref_no: "",
    third_holder_kra_exempt_ref_no: "",
    guardian_exempt_ref_no: "",
    aadhaar_updated: "",
    mapin_id: "",
    paperless_flag: f.paperless,
    lei_no: "",
    lei_validity: "",
    mobile_declaration_flag: kind === "minor" ? "GD" : p.mobileDecl,
    email_declaration_flag: kind === "minor" ? "GD" : p.emailDecl,
    second_holder_email: f.holding !== "SI" && f.second ? f.second.email.trim() : "",
    second_holder_email_declaration: f.holding !== "SI" && f.second ? f.second.emailDecl : "",
    second_holder_mobile: f.holding !== "SI" && f.second ? f.second.mobile : "",
    second_holder_mobile_declaration: f.holding !== "SI" && f.second ? f.second.mobileDecl : "",
    third_holder_email: f.holding !== "SI" && f.third ? f.third.email.trim() : "",
    third_holder_email_declaration: f.holding !== "SI" && f.third ? f.third.emailDecl : "",
    third_holder_mobile: f.holding !== "SI" && f.third ? f.third.mobile : "",
    third_holder_mobile_declaration: f.holding !== "SI" && f.third ? f.third.mobileDecl : "",
    guardian_relation: g ? g.relation : "",
    nomination_opt: f.nominationOpt ? "Y" : "N",
    nomination_authentication: f.nominationOpt ? (f.nominationAuth === "W" ? "W" : "O") : "",
    ...nomineeBlock(1, noms[0], f),
    ...nomineeBlock(2, noms[1], f),
    ...nomineeBlock(3, noms[2], f),
    nominee_soa: f.nominationOpt && f.nomineeSoa ? "Y" : "N",
    nominee_opt_out_ref_no: "",
    reg_id: "",
    reg_status: "",
    reg_remark: "",
  });
  return { reg_details: [rec] };
}

/** The body as we keep it: bank account numbers masked. */
export function redactUccPayload(body: { reg_details: Record<string, string>[] }) {
  return {
    reg_details: body.reg_details.map((r) => {
      const out = { ...r };
      for (const i of [1, 2, 3, 4, 5]) {
        const a = out[`account_no_${i}`];
        if (a) out[`account_no_${i}`] = a.length <= 4 ? a : `XXXX${a.slice(-4)}`;
      }
      return out;
    }),
  };
}

/**
 * NSE's FATCA body for an individual, minor or NRI (an entity's FATCA needs
 * its owners and classification, which this form does not collect). `logName`
 * records who made the electronic declaration.
 */
export function fatcaPayload(f: UccForm, logName: string) {
  const kind = taxStatusKind(f.taxStatus);
  const reporting = kind === "minor" && f.guardian ? f.guardian : f.primary;
  const occ = UCC_OCCUPATIONS.find(([c]) => c === f.occupation);
  const name = [reporting.firstName, reporting.middleName, reporting.lastName].map(up).filter(Boolean).join(" ");
  return {
    reg_details: [
      {
        pan_rp: up(reporting.pan),
        pekrn: "",
        inv_name: name.slice(0, 70),
        dob: d(f.primary.dob),
        fr_name: "",
        sp_name: "",
        tax_status: f.taxStatus,
        data_src: "E",
        addr_type: kind === "nri" ? "1" : "2",
        po_bir_inc: up(f.fatca.placeOfBirth).slice(0, 60),
        co_bir_inc: f.fatca.countryOfBirth,
        tax_res1: f.fatca.taxResidency,
        tpin1: up(f.fatca.tin).slice(0, 20),
        // C = PAN card; T = the tax number of the foreign country.
        id1_type: f.fatca.taxResidency === "IN" ? "C" : "T",
        tax_res2: "", tpin2: "", id2_type: "",
        tax_res3: "", tpin3: "", id3_type: "",
        tax_res4: "", tpin4: "", id4_type: "",
        srce_wealt: f.fatca.sourceOfWealth,
        corp_servs: "",
        inc_slab: f.fatca.incomeSlab,
        net_worth: "",
        nw_date: "",
        pep_flag: f.fatca.pep,
        occ_code: f.occupation,
        occ_type: occ?.[2] ?? "O",
        exemp_code: "",
        ffi_drnfe: "",
        giin_no: "",
        spr_entity: "",
        giin_na: "",
        giin_exemc: "",
        nffe_catg: "",
        act_nfe_sc: "",
        nature_bus: "",
        rel_listed: "",
        exch_name: "O",
        ubo_appl: "N",
        ubo_count: "", ubo_name: "", ubo_pan: "", ubo_nation: "", ubo_add1: "", ubo_add2: "", ubo_add3: "",
        ubo_city: "", ubo_pin: "", ubo_state: "", ubo_cntry: "", ubo_add_ty: "", ubo_ctr: "", ubo_tin: "",
        ubo_id_ty: "", ubo_cob: "", ubo_dob: "", ubo_gender: "", ubo_fr_nam: "", ubo_occ: "", ubo_occ_ty: "",
        ubo_tel: "", ubo_mobile: "", ubo_code: "", ubo_hol_pc: "",
        sdf_flag: "",
        ubo_df: "N",
        aadhaar_rp: "",
        new_change: "N",
        log_name: logName.slice(0, 30),
        filler1: "",
        filler2: "",
      },
    ],
  };
}
