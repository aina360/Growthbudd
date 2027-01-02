/**
 * Data clean-up rules — PURE (no DB), so the scan, the apply step and the
 * tests all read the same answers.
 *
 * Each rule takes the value on file and returns one of:
 *   • null                      — nothing to say;
 *   • { fix, why }              — a safe correction the firm can apply;
 *   • { flag, why }             — a problem a person must look at (no fix
 *                                 is guessed: a wrong guess is worse than a
 *                                 blank).
 *
 * The rules are deliberately conservative:
 *   • a name is re-cased only when it is ALL CAPS or all lower case — a name
 *     somebody typed in mixed case ("McDonald", "DSouza") is theirs;
 *   • an organisation's name is never re-cased ("HDFC Ltd" must not become
 *     "Hdfc Ltd");
 *   • an email domain is corrected only for a known misspelling of a big
 *     provider ("gmial.com"), never by guessing.
 */

export type Suggestion = { fix: string; why: string } | { flag: string; why: string } | null;

export const isFix = (s: Suggestion): s is { fix: string; why: string } => !!s && "fix" in s;
export const isFlag = (s: Suggestion): s is { flag: string; why: string } => !!s && "flag" in s;

const squash = (s: string) => s.replace(/\s+/g, " ").trim();

// ─────────────────────────── email ───────────────────────────

/** Known misspellings of the big providers → the real domain. */
export const EMAIL_DOMAIN_TYPOS: Record<string, string> = {
  "gmial.com": "gmail.com",
  "gmai.com": "gmail.com",
  "gamil.com": "gmail.com",
  "gmal.com": "gmail.com",
  "gmaill.com": "gmail.com",
  "gnail.com": "gmail.com",
  "gmail.co": "gmail.com",
  "gmail.con": "gmail.com",
  "gmail.cm": "gmail.com",
  "gmail.om": "gmail.com",
  "gmail.comm": "gmail.com",
  "gmail.in": "gmail.com",
  "gmail": "gmail.com",
  "yaho.com": "yahoo.com",
  "yahooo.com": "yahoo.com",
  "yahoo.con": "yahoo.com",
  "yahoo.cm": "yahoo.com",
  "yahoo.co.i": "yahoo.co.in",
  "yahoo.coin": "yahoo.co.in",
  "hotmial.com": "hotmail.com",
  "hotmal.com": "hotmail.com",
  "hotmail.con": "hotmail.com",
  "outlok.com": "outlook.com",
  "outlook.con": "outlook.com",
  "redifmail.com": "rediffmail.com",
  "rediffmail.con": "rediffmail.com",
  "rediff.com": "rediffmail.com",
  "icloud.con": "icloud.com",
};

const EMAIL_RE = /^[a-z0-9._%+'-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/;
/** Addresses people type to get past a required field. */
const PLACEHOLDER_EMAIL = /^(na|n\.a|nil|none|no|noemail|nomail|test|abc|xyz|dummy|email|example)@|@(example|test|abc|xyz)\.(com|in)$/;

export function cleanEmail(raw: string | null | undefined): Suggestion {
  if (raw == null) return null;
  const trimmedOnly = raw.trim();
  if (!trimmedOnly) return null;
  let v = trimmedOnly.replace(/^mailto:/i, "").replace(/\s+/g, "").toLowerCase().replace(/[.,;]+$/, "");
  const whys: string[] = [];
  if (v !== trimmedOnly) whys.push(trimmedOnly.toLowerCase() === v ? "small letters" : "spaces and stray characters removed");
  else if (raw !== trimmedOnly) whys.push("spaces removed");
  const at = v.lastIndexOf("@");
  if (at > 0) {
    const domain = v.slice(at + 1);
    const real = EMAIL_DOMAIN_TYPOS[domain];
    if (real) {
      v = `${v.slice(0, at + 1)}${real}`;
      whys.push(`"${domain}" is a misspelling of ${real}`);
    }
  }
  if (PLACEHOLDER_EMAIL.test(v)) return { flag: raw, why: "Looks like a placeholder, not a real email" };
  if ((v.match(/@/g) ?? []).length !== 1 || !EMAIL_RE.test(v)) {
    if (/[,;/]/.test(trimmedOnly) && (trimmedOnly.match(/@/g) ?? []).length > 1) return { flag: raw, why: "Two emails in one field" };
    return { flag: raw, why: "Not a valid email address" };
  }
  if (v === raw) return null;
  return { fix: v, why: whys.join("; ") || "tidied" };
}

// ─────────────────────────── phone ───────────────────────────

/**
 * An Indian mobile written cleanly — ten digits ("9876543210") or the
 * international "+919876543210" — is left alone. One written with spaces,
 * dashes, a leading 0 or a bare 91 is reduced to its ten digits, the form
 * every registrar file and the WhatsApp sender understand. A
 * foreign number (+ and a country code other than 91) is kept as "+<digits>".
 */
export function cleanPhone(raw: string | null | undefined): Suggestion {
  if (raw == null) return null;
  const t = raw.trim();
  if (!t) return null;
  const digitsAll = t.replace(/[^0-9]/g, "");
  // Two numbers in one field ("98250 11111 / 98250 22222").
  if (/[/,;]|\bor\b/i.test(t) && digitsAll.length >= 20) return { flag: raw, why: "Two numbers in one field" };
  if (/^[^0-9]*$/.test(t)) return { flag: raw, why: "No digits in the number" };

  let ten: string | null = null;
  // "+65 8123 4567" is ten digits too, with its country code.
  const foreign = t.startsWith("+") && !digitsAll.startsWith("91");
  if (foreign) ten = null;
  else if (digitsAll.length === 10) ten = digitsAll;
  else if (digitsAll.length === 12 && digitsAll.startsWith("91")) ten = digitsAll.slice(2);
  else if (digitsAll.length === 11 && digitsAll.startsWith("0")) ten = digitsAll.slice(1);
  else if (digitsAll.length === 13 && digitsAll.startsWith("091")) ten = digitsAll.slice(3);
  else if (digitsAll.length === 14 && digitsAll.startsWith("0091")) ten = digitsAll.slice(4);

  if (ten) {
    if (/^(\d)\1{9}$/.test(ten) || ten === "1234567890" || ten === "0123456789") return { flag: raw, why: "Looks like a placeholder number" };
    if (!/^[6-9]/.test(ten)) return { flag: raw, why: "Not a mobile number (Indian mobiles start with 6, 7, 8 or 9)" };
    // Ten digits, or the international "+91" + ten digits, are both already clean.
    if (ten === t || t === `+91${ten}`) return null;
    return { fix: ten, why: "written as the 10-digit mobile number" };
  }
  if (t.startsWith("+") && digitsAll.length >= 8 && digitsAll.length <= 15) {
    const intl = `+${digitsAll}`;
    return intl === t ? null : { fix: intl, why: "foreign number written without spaces" };
  }
  if (digitsAll.length < 10) return { flag: raw, why: "Too few digits" };
  return { flag: raw, why: "Too many digits" };
}

/** The last ten digits — the matching key the leads table keeps. */
export function phoneKey(raw: string | null | undefined): string | null {
  const d = (raw ?? "").replace(/[^0-9]/g, "");
  return d.length >= 10 ? d.slice(-10) : null;
}

// ─────────────────────────── names ───────────────────────────

/** Words kept in capitals however the name was written. */
const KEEP_UPPER = new Set(["HUF", "LLP", "NRI", "AOP", "BOI", "II", "III", "IV", "PAN"]);
const TITLES: Record<string, string> = { MR: "Mr", MRS: "Mrs", MS: "Ms", DR: "Dr", SMT: "Smt", SHRI: "Shri", KUM: "Kum", MISS: "Miss", MASTER: "Master", LATE: "Late", CA: "CA" };

function caseWord(w: string): string {
  if (!w) return w;
  const up = w.toUpperCase();
  const bare = up.replace(/\./g, "");
  if (KEEP_UPPER.has(bare)) return up;
  if (TITLES[bare]) return TITLES[bare] + (w.endsWith(".") ? "." : "");
  // Initials: "A", "A.", "A.K." stay capital.
  if (/^([a-z]\.?)+$/i.test(w) && bare.length <= 3 && (w.includes(".") || bare.length === 1)) return up;
  // Short words with no vowel are initials run together: "NK", "SBI".
  if (bare.length <= 3 && /^[A-Z]+$/.test(bare) && !/[AEIOU]/.test(bare)) return bare;
  // Hyphen / apostrophe parts each get a capital: "D'SOUZA" → "D'Souza".
  return w
    .toLowerCase()
    .split(/([-'’])/)
    .map((p) => (p.length > 0 && !/[-'’]/.test(p) ? p[0].toUpperCase() + p.slice(1) : p))
    .join("");
}

/** Person-name case: "NIMESH C SHAH" / "nimesh c shah" → "Nimesh C Shah". */
export function titleCaseName(name: string): string {
  return squash(name).split(" ").map(caseWord).join(" ");
}

/**
 * `person` false (a company, HUF, trust…) never changes case — only spaces.
 */
export function cleanName(raw: string | null | undefined, person = true): Suggestion {
  if (raw == null) return null;
  const t = raw.trim();
  if (!t) return null;
  let v = squash(t).replace(/[,;]+$/, "").replace(/\s+\./g, ".");
  const whys: string[] = [];
  if (v !== raw) whys.push("extra spaces removed");
  const letters = v.replace(/[^a-z]/gi, "");
  const allUpper = letters.length > 1 && letters === letters.toUpperCase();
  const allLower = letters.length > 0 && letters === letters.toLowerCase();
  if (person && (allUpper || allLower)) {
    const cased = titleCaseName(v);
    if (cased !== v) {
      v = cased;
      whys.unshift(allUpper ? "ALL CAPITALS written normally" : "capital letters added");
    }
  }
  if (/\d/.test(v)) return { flag: raw, why: "A name with numbers in it" };
  if (v === raw) return null;
  return { fix: v, why: whys.join("; ") };
}

// ─────────────────────────── city / state ───────────────────────────

/** Common misspellings of Indian cities seen in registrar and Excel files. */
export const CITY_TYPOS: Record<string, string> = {
  ahmedbad: "Ahmedabad",
  ahemdabad: "Ahmedabad",
  ahmadabad: "Ahmedabad",
  ahmdabad: "Ahmedabad",
  amdavad: "Ahmedabad",
  banglore: "Bangalore",
  bangaluru: "Bengaluru",
  bengalore: "Bangalore",
  hydrabad: "Hyderabad",
  hyderbad: "Hyderabad",
  kolkatta: "Kolkata",
  calcutta: "Kolkata",
  mumabi: "Mumbai",
  mumbia: "Mumbai",
  bombay: "Mumbai",
  chenai: "Chennai",
  madras: "Chennai",
  vadodra: "Vadodara",
  baroda: "Vadodara",
  "new dehli": "New Delhi",
  dehli: "Delhi",
  gurgoan: "Gurugram",
  gurgaon: "Gurugram",
  puna: "Pune",
  poona: "Pune",
  suart: "Surat",
  rajkot: "Rajkot",
  jaipure: "Jaipur",
  nagpure: "Nagpur",
  lucknoww: "Lucknow",
  indor: "Indore",
  bhubneshwar: "Bhubaneswar",
  bhubaneshwar: "Bhubaneswar",
  thiruvananthpuram: "Thiruvananthapuram",
  trivandrum: "Thiruvananthapuram",
  cochin: "Kochi",
  mysore: "Mysuru",
  vizag: "Visakhapatnam",
  "navi mumabi": "Navi Mumbai",
};

export const INDIAN_STATES = [
  "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chhattisgarh", "Goa", "Gujarat", "Haryana",
  "Himachal Pradesh", "Jharkhand", "Karnataka", "Kerala", "Madhya Pradesh", "Maharashtra", "Manipur",
  "Meghalaya", "Mizoram", "Nagaland", "Odisha", "Punjab", "Rajasthan", "Sikkim", "Tamil Nadu", "Telangana",
  "Tripura", "Uttar Pradesh", "Uttarakhand", "West Bengal", "Andaman and Nicobar Islands", "Chandigarh",
  "Dadra and Nagar Haveli and Daman and Diu", "Delhi", "Jammu and Kashmir", "Ladakh", "Lakshadweep", "Puducherry",
] as const;

const stateKey = (s: string) => s.toLowerCase().replace(/&/g, "and").replace(/[^a-z]/g, "");

/** Abbreviations, old names and common misspellings → the state's name. */
const STATE_ALIASES: Record<string, string> = {
  ap: "Andhra Pradesh", andhra: "Andhra Pradesh",
  ar: "Arunachal Pradesh",
  as: "Assam",
  br: "Bihar",
  cg: "Chhattisgarh", ct: "Chhattisgarh", chattisgarh: "Chhattisgarh", chhatisgarh: "Chhattisgarh",
  ga: "Goa",
  gj: "Gujarat", guj: "Gujarat", gujrat: "Gujarat", gujarath: "Gujarat",
  hr: "Haryana", hariyana: "Haryana",
  hp: "Himachal Pradesh",
  jh: "Jharkhand", jharkand: "Jharkhand",
  ka: "Karnataka", karnatak: "Karnataka",
  kl: "Kerala", kerela: "Kerala",
  mp: "Madhya Pradesh",
  mh: "Maharashtra", maharastra: "Maharashtra", maharashtr: "Maharashtra", maharashra: "Maharashtra",
  od: "Odisha", or: "Odisha", orissa: "Odisha",
  pb: "Punjab",
  rj: "Rajasthan", rajastan: "Rajasthan",
  tn: "Tamil Nadu", tamilnad: "Tamil Nadu",
  ts: "Telangana", tg: "Telangana", telengana: "Telangana",
  up: "Uttar Pradesh",
  uk: "Uttarakhand", ut: "Uttarakhand", uttaranchal: "Uttarakhand", uttrakhand: "Uttarakhand",
  wb: "West Bengal",
  dl: "Delhi", newdelhi: "Delhi", nctofdelhi: "Delhi", nctdelhi: "Delhi",
  jk: "Jammu and Kashmir", jammukashmir: "Jammu and Kashmir",
  py: "Puducherry", pondicherry: "Puducherry", pondichery: "Puducherry",
  ch: "Chandigarh",
  dadranagarhaveli: "Dadra and Nagar Haveli and Daman and Diu", damananddiu: "Dadra and Nagar Haveli and Daman and Diu",
  andamannicobar: "Andaman and Nicobar Islands", andamanandnicobar: "Andaman and Nicobar Islands",
};
for (const s of INDIAN_STATES) STATE_ALIASES[stateKey(s)] = s;

export function cleanState(raw: string | null | undefined): Suggestion {
  if (raw == null) return null;
  const t = raw.trim();
  if (!t) return null;
  const real = STATE_ALIASES[stateKey(t)];
  if (real) return real === raw ? null : { fix: real, why: real.toLowerCase() === t.toLowerCase() ? "written normally" : `"${t}" is ${real}` };
  // A city sitting in the state field (or a foreign state) is left alone.
  const v = squash(t);
  return v !== raw ? { fix: v, why: "extra spaces removed" } : null;
}

export function cleanCity(raw: string | null | undefined): Suggestion {
  if (raw == null) return null;
  const t = raw.trim();
  if (!t) return null;
  const v = squash(t).replace(/[.,;]+$/, "");
  const typo = CITY_TYPOS[v.toLowerCase()];
  if (typo) return typo === raw ? null : { fix: typo, why: typo.toLowerCase() === v.toLowerCase() ? "written normally" : `"${v}" is ${typo}` };
  const letters = v.replace(/[^a-z]/gi, "");
  const oneCase = letters.length > 1 && (letters === letters.toUpperCase() || letters === letters.toLowerCase());
  const cased = oneCase ? titleCaseName(v) : v;
  if (cased === raw) return null;
  return { fix: cased, why: oneCase ? "written normally" : "extra spaces removed" };
}
