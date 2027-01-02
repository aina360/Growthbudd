/**
 * How the CRM writes a mobile number: an Indian one as its ten digits, the way
 * the registrars and every older record have it, and any other as "+" and its
 * full number ("+971501234567"). So digits without a "+" are always Indian,
 * and nothing may drop the "+" and then count ten digits: a Singapore number is
 * ten digits WITH its 65.
 */
import { countryOf, dialOf, INDIA } from "./countries";

const digitsOf = (v: string | null | undefined) => String(v ?? "").replace(/[^0-9]/g, "");
/** Countries whose numbers keep their leading 0 after the dial code. */
const KEEPS_ZERO = new Set(["39", "225", "241", "242"]);

/** The international digits when the number is written as one ("+…" or "00…"), else null. */
function written(raw: string | null | undefined): string | null {
  const t = String(raw ?? "").trim();
  const d = digitsOf(t);
  if (t.startsWith("+")) return d;
  return d.startsWith("00") && d.length > 10 ? d.slice(2) : null;
}

/** The number with its country code and no "+", as wa.me and the SMS gateway want it. "" when there is none. */
export function intlDigits(raw: string | null | undefined): string {
  const intl = written(raw);
  if (intl) return intl;
  const d = digitsOf(raw);
  if (d.length === 10) return INDIA + d;
  return d.length === 11 && d.startsWith("0") ? INDIA + d.slice(1) : d;
}

export type PhoneParts = { dial: string; national: string };

/** A stored number as its country and the rest. One that fits no country stays as it is written, under India. */
export function parsePhone(raw: string | null | undefined): PhoneParts {
  const t = String(raw ?? "").trim();
  // Masked ("98******10"), two numbers, a note: shown as written.
  if (/[^0-9\s().+\-/]/.test(t)) return { dial: INDIA, national: t };
  const intl = written(t);
  if (intl) {
    const dial = dialOf(intl);
    return dial ? { dial, national: intl.slice(dial.length) } : { dial: INDIA, national: t };
  }
  const d = digitsOf(t);
  if (d.length === 12 && d.startsWith(INDIA)) return { dial: INDIA, national: d.slice(2) };
  if (d.length === 11 && d.startsWith("0")) return { dial: INDIA, national: d.slice(1) };
  return { dial: INDIA, national: d.length <= 10 ? d : t };
}

/** What the field types, as digits that fit the country: no trunk 0, nothing past its length. */
export function nationalDigits(dial: string, typed: string): string {
  let d = digitsOf(typed);
  const c = countryOf(dial);
  if (d.length > c.max && d.startsWith(dial)) d = d.slice(dial.length);
  if (!KEEPS_ZERO.has(dial)) d = d.replace(/^0+/, "");
  return d.slice(0, c.max);
}

export function joinPhone(dial: string, national: string): string {
  if (!national) return "";
  return dial === INDIA ? national : `+${dial}${national}`;
}

/** What is wrong with a mobile number, in words for the person typing it; null when it is right or empty. */
export function phoneProblem(raw: string | null | undefined): string | null {
  if (!String(raw ?? "").trim()) return null;
  const { dial, national } = parsePhone(raw);
  const c = countryOf(dial);
  const right = /^[0-9]+$/.test(national) && national.length >= c.min && national.length <= c.max;
  if (dial === INDIA) {
    if (!right) return "Enter a 10-digit mobile number";
    return /^[6-9]/.test(national) ? null : "An Indian mobile number starts with 6, 7, 8 or 9";
  }
  if (right) return null;
  return `A mobile number in ${c.name} has ${c.min === c.max ? c.min : `${c.min} to ${c.max}`} digits after +${dial}`;
}
