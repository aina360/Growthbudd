/**
 * Field validators. A classified value that fails its format check is treated as
 * not-found (value→null, confidence→0) rather than auto-filled — "never guess".
 */

const EMAIL = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const PAN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/;
const PIN = /^[1-9][0-9]{5}$/;

export const isEmail = (v: string) => EMAIL.test(v.trim());
export const isPan = (v: string) => PAN.test(v.trim().toUpperCase());
export const isGstin = (v: string) => GSTIN.test(v.trim().toUpperCase());
export const isPin = (v: string) => PIN.test(v.trim());

/** Indian mobile (10 digits, 6-9 lead) after stripping +91/0 and separators. */
export function isPhone(v: string): boolean {
  const d = v.replace(/[^\d]/g, "").replace(/^(91|0)/, "");
  return /^[6-9][0-9]{9}$/.test(d) || /^1[89]00[0-9]{6,7}$/.test(v.replace(/[^\d]/g, ""));
}

/** A clean ISO date that actually exists on the calendar. */
export function isIsoDate(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const [y, m, d] = v.split("-").map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** A policy/receipt number free of OCR junk — alnum with / and - only. */
export function isCleanRef(v: string): boolean {
  const t = v.trim();
  return t.length >= 4 && t.length <= 40 && /^[A-Za-z0-9][A-Za-z0-9\/\-]*$/.test(t);
}

/**
 * A policy number as insurers print it: letters, digits and the separators they
 * really use — "/", "-", ".", "_" and single spaces (e.g. "2805 2003 1234 5600 000",
 * "P/11/2024/001234"). Stray OCR symbols still fail. Returns the cleaned value
 * (spaces collapsed) or null.
 */
export function cleanPolicyNumber(v: unknown): string | null {
  if (v == null) return null;
  const t = String(v).replace(/\s+/g, " ").trim();
  if (t.length < 4 || t.length > 50) return null;
  if (!/^[A-Za-z0-9][A-Za-z0-9\/\-._ ]*[A-Za-z0-9]$/.test(t)) return null;
  if (!/\d/.test(t)) return null; // a policy number always carries a digit
  return t;
}

/**
 * Parse a money string ("₹1,25,000.00", "Rs. 5,00,000/-", "10 Lakh", "1.5 Crore")
 * to rupees, or null. Only the FIRST figure is read: joining every digit in the
 * string turned "5,00,000 / 10 years" into fifty lakh and "5 Lakh" into 5.
 */
export function toMoney(v: unknown): number | null {
  if (v == null) return null;
  if (typeof v === "number") return Number.isFinite(v) && v >= 0 ? v : null;
  const s = String(v).replace(/(\d)\s*,\s*(?=\d)/g, "$1,");
  const m = s.match(/(\d[\d,]*(?:\.\d+)?)\s*(?:\/-)?\s*(lakhs?|lacs?|crores?|cr\b)?/i);
  if (!m) return null;
  const n = parseFloat(m[1].replace(/,/g, ""));
  if (!Number.isFinite(n) || n < 0) return null;
  const unit = (m[2] ?? "").toLowerCase();
  return /^la[kc]/.test(unit) ? Math.round(n * 1_00_000) : /^cr/.test(unit) ? Math.round(n * 1_00_00_000) : n;
}

/** "N/A", "-", "Not Applicable" are how a document says nothing — never a value. */
export function isBlankValue(v: unknown): boolean {
  return /^\s*(?:n\.?\s*\/?\s*a\.?|nil|none|null|not (?:applicable|available|mentioned|found)|[-–—.*]+)?\s*$/i.test(String(v ?? ""));
}

/** A term in whole years: "30", "30 Years", "12 months". "Whole life" or "up to age 75" is not a number of years. */
export function toYears(v: unknown): number | null {
  if (v == null) return null;
  const s = String(v).trim().toLowerCase();
  if (/\bage\b|whole/.test(s)) return null;
  const m = s.match(/\d+(?:\.\d+)?/);
  if (!m) return null;
  const n = /month/.test(s) && !/year|yr/.test(s) ? Number(m[0]) / 12 : Number(m[0]);
  return Number.isInteger(n) && n >= 1 && n <= 100 ? n : null;
}

/** An insurer's own mailbox is never the customer's (or the agent's) email. */
export const isServiceEmail = (v: string) =>
  /^(?:support|care|customer[._-]?(?:care|service|support|first)|customerservice|info|no[._-]?reply|donotreply|grievance|help(?:desk)?|service|services|contact(?:us)?|complaints?|claims?|feedback|wecare)\b[^@]*@/i.test(v.trim());

/** 1800 / 1860 numbers are a company's helpline. */
export const isTollFree = (v: string) => /^1[89](?:00|60)/.test(v.replace(/[^\d]/g, ""));

/**
 * Map the printed premium mode onto our enum. "Half-yearly" and "Semi-annual"
 * are semi_annual — they both CONTAIN "yearly" / "annual", which used to send
 * them to annual (and a half-yearly premium was then read as a whole year's).
 */
export function toFreq(s: string | null): "single" | "annual" | "semi_annual" | "quarterly" | "monthly" | null {
  if (!s) return null;
  const n = s.toLowerCase().replace(/[_\-]+/g, " ").replace(/\s+/g, " ").trim();
  if (/single|one ?time|lump ?sum|\bsp\b/.test(n)) return "single";
  if (/half|semi|6 ?month|six ?month|bi ?annual|\bhy\b/.test(n)) return "semi_annual";
  if (/quarter|3 ?month|three ?month|\bqtr?\b/.test(n)) return "quarterly";
  if (/month|\bmly\b/.test(n)) return "monthly";
  if (/annual|year|12 ?month|per annum|\bp ?a\b|yly/.test(n)) return "annual";
  return null;
}

/** Best-effort normalise a date to ISO yyyy-mm-dd (handles dd/mm/yyyy + dd Mon yyyy). */
export function toIso(v: unknown): string | null {
  if (!v) return null;
  const s = String(v).trim();
  if (isIsoDate(s)) return s;
  let m = s.match(/^([0-3]?\d)[\/\-.]([01]?\d)[\/\-.]((?:19|20)\d{2})$/);
  if (m) {
    const iso = `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
    return isIsoDate(iso) ? iso : null;
  }
  // dd/mm/yy — a two-digit year is this century (a policy document never carries a 19xx date in yy form).
  m = s.match(/^([0-3]?\d)[\/\-.]([01]?\d)[\/\-.](\d{2})$/);
  if (m) {
    const iso = `20${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
    return isIsoDate(iso) ? iso : null;
  }
  const MON: Record<string, string> = { jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06", jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12" };
  const year = (y: string) => (y.length === 2 ? `20${y}` : y);
  // 05 Mar 2024 · 5-March-2024 · 05-Mar-24 · 5th March, 2024
  m = s.match(/^([0-3]?\d)(?:st|nd|rd|th)?[\s\-\/.]+([A-Za-z]{3})[a-z]*\.?[\s\-\/.,]*((?:19|20)?\d{2})$/);
  if (m && MON[m[2].toLowerCase()]) {
    const iso = `${year(m[3])}-${MON[m[2].toLowerCase()]}-${m[1].padStart(2, "0")}`;
    return isIsoDate(iso) ? iso : null;
  }
  // March 5, 2024 · Mar 05 2024
  m = s.match(/^([A-Za-z]{3})[a-z]*\.?[\s\-\/.]+([0-3]?\d)(?:st|nd|rd|th)?[\s,\-\/.]+((?:19|20)\d{2})$/);
  if (m && MON[m[1].toLowerCase()]) {
    const iso = `${m[3]}-${MON[m[1].toLowerCase()]}-${m[2].padStart(2, "0")}`;
    return isIsoDate(iso) ? iso : null;
  }
  return null;
}
