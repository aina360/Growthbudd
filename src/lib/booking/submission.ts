/**
 * What the public booking page sends, read and checked — pure, so it is tested
 * (tests/booking-slots.test.ts) and the route stays thin. The messages are
 * shown to the visitor as they are.
 */

export type BookingSubmission = {
  /** The chosen start, epoch ms. */
  start: number;
  name: string;
  /** As typed (trimmed) — shown to the person being met. */
  phone: string;
  /** The last ten digits, for matching a client or lead. */
  phoneLast10: string;
  /** Lower-cased. */
  email: string | null;
  topic: string | null;
  /** Where to meet, when the page meets people at their place. */
  address: string | null;
};

export type BookingParse =
  | { kind: "ok"; value: BookingSubmission }
  | { kind: "invalid"; error: string }
  /** The hidden honeypot field was filled in: a bot. Answer as if it worked. */
  | { kind: "trap" };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const line = (v: unknown) => str(v).replace(/\s+/g, " ");

export function parseBookingSubmission(body: unknown): BookingParse {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;

  // A person never sees this field; a form-filling bot fills every field.
  if (str(b.website)) return { kind: "trap" };

  const start = Date.parse(str(b.start));
  if (!Number.isFinite(start)) return { kind: "invalid", error: "Please choose a time." };

  const name = line(b.name);
  if (name.length < 2) return { kind: "invalid", error: "Please enter your name." };
  if (name.length > 120) return { kind: "invalid", error: "Please shorten your name." };

  const phone = line(b.phone);
  const digits = phone.replace(/[^0-9]/g, "");
  if (digits.length < 10 || digits.length > 13 || phone.length > 30) {
    return { kind: "invalid", error: "Please enter a 10-digit mobile number." };
  }

  const email = str(b.email).toLowerCase() || null;
  if (email && (email.length > 254 || !EMAIL_RE.test(email))) {
    return { kind: "invalid", error: "That email address doesn't look right." };
  }

  const topic = line(b.topic).slice(0, 200) || null;
  const address = line(b.address).slice(0, 300) || null;
  return { kind: "ok", value: { start, name, phone, phoneLast10: digits.slice(-10), email, topic, address } };
}
