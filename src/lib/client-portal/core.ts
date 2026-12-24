/**
 * The client login's rules, with no database, so they can be tested alone.
 * Everything that reads or writes is in the sibling files.
 *
 *  - A client signs in with a one-time code sent to the mobile or email the
 *    firm already has on their record. There is no password to forget.
 *  - A session lasts 12 hours at most and ends after 30 idle minutes.
 *  - A family head sees a minor member always, and an adult member only once
 *    that member has said yes from their own login.
 */

export const CODE_TTL_MS = 10 * 60 * 1000;
export const CODE_MAX_ATTEMPTS = 5;
export const CODE_RESEND_SEC = 60;
/** Codes per destination per hour — a resend loop is not a way to text someone 50 times. */
export const CODE_MAX_SENDS_PER_HOUR = 5;

export const SESSION_IDLE_MS = 30 * 60 * 1000;
export const SESSION_MAX_MS = 12 * 60 * 60 * 1000;
/** last_seen_at is written at most once a minute. */
export const SESSION_TOUCH_MS = 60 * 1000;

export const CLIENT_COOKIE = "mfd_client";
/** Which family member the signed-in client is looking at (an investor id). */
export const VIEW_COOKIE = "mfd_client_view";

export type Channel = "sms" | "email";

/** "+91 98765-43210" → "9876543210"; null unless it is an Indian mobile. */
export function normalizeMobile(raw: string): string | null {
  const d = String(raw ?? "").replace(/\D/g, "");
  const ten = d.length > 10 ? d.slice(-10) : d;
  return /^[6-9]\d{9}$/.test(ten) ? ten : null;
}

/** The mobile field as it is typed or pasted: ten digits at most, without a +91 or a leading 0. */
export function typedMobile(raw: string): string {
  const d = String(raw ?? "").replace(/\D/g, "");
  if (d.length > 10 && d.startsWith("91")) return d.slice(2, 12);
  return d.replace(/^0+/, "").slice(0, 10);
}

export function normalizeEmail(raw: string): string | null {
  const e = String(raw ?? "").trim().toLowerCase();
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) && e.length <= 254 ? e : null;
}

/** What the client typed → which channel and the normalised destination. */
export function readContact(raw: string): { channel: Channel; destination: string } | null {
  if (String(raw ?? "").includes("@")) {
    const e = normalizeEmail(raw);
    return e ? { channel: "email", destination: e } : null;
  }
  const m = normalizeMobile(raw);
  return m ? { channel: "sms", destination: m } : null;
}

export function maskDestination(channel: Channel, destination: string): string {
  if (channel === "sms") return `+91 ${destination.slice(0, 2)}••• ••${destination.slice(7)}`;
  const at = destination.lastIndexOf("@");
  return `${destination.slice(0, Math.min(2, at))}•••${destination.slice(at)}`;
}

export type CodeState = {
  sentAt: Date | null;
  windowStart: Date | null;
  sends: number;
};

/** May a (new) code go to this destination now? */
export function canSendCode(s: CodeState | null, now: Date):
  | { ok: true; resetWindow: boolean }
  | { ok: false; reason: "wait" | "too_many"; waitSec: number } {
  if (!s || !s.sentAt) return { ok: true, resetWindow: true };
  const since = (now.getTime() - s.sentAt.getTime()) / 1000;
  if (since < CODE_RESEND_SEC) return { ok: false, reason: "wait", waitSec: Math.ceil(CODE_RESEND_SEC - since) };
  const windowAge = s.windowStart ? now.getTime() - s.windowStart.getTime() : Infinity;
  if (windowAge >= 60 * 60 * 1000) return { ok: true, resetWindow: true };
  if (s.sends >= CODE_MAX_SENDS_PER_HOUR) {
    return { ok: false, reason: "too_many", waitSec: Math.ceil((60 * 60 * 1000 - windowAge) / 1000) };
  }
  return { ok: true, resetWindow: false };
}

export type SessionTimes = { createdAt: Date; lastSeenAt: Date; expiresAt: Date; revokedAt: Date | null };

export function sessionAlive(s: SessionTimes, now: Date): boolean {
  if (s.revokedAt) return false;
  if (now.getTime() >= s.expiresAt.getTime()) return false;
  if (now.getTime() - s.lastSeenAt.getTime() >= SESSION_IDLE_MS) return false;
  return true;
}

/** The cookie holds "<tenant uuid>.<token>". */
export function parseClientCookie(v: string | undefined | null): { tenantId: string; token: string } | null {
  if (!v) return null;
  const m = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([A-Za-z0-9_-]{40,100})$/i.exec(v);
  return m ? { tenantId: m[1].toLowerCase(), token: m[2] } : null;
}

export type FamilyMember = {
  id: string;
  name: string;
  relation: string | null;
  isHead: boolean;
  isMinor: boolean;
  /** This member has said yes to the head seeing them. */
  sharedWithHead: boolean;
};

/**
 * Whose investments the signed-in client may open: themself; if they head the
 * family, every minor member and every adult who has shared with them. A
 * member who is not the head sees only themself.
 */
export function viewableMembers(selfId: string, members: FamilyMember[]): FamilyMember[] {
  const self = members.find((m) => m.id === selfId);
  if (!self) return [];
  if (!self.isHead) return [self];
  return [self, ...members.filter((m) => m.id !== selfId && (m.isMinor || m.sharedWithHead))];
}

/** Goals and links may be changed for oneself, and by the head for a minor. */
export function mayEditFor(selfId: string, target: FamilyMember | undefined, self: FamilyMember | undefined): boolean {
  if (!target || !self) return false;
  if (target.id === selfId) return true;
  return self.isHead && target.isMinor;
}

/**
 * Allocation of one holding across goals may not exceed 100%. `others` is the
 * holding's percentage already given to the client's other goals.
 */
export function allocationLeft(others: number[]): number {
  const used = others.reduce((s, n) => s + (Number.isFinite(n) ? n : 0), 0);
  return Math.max(0, Math.round((100 - used) * 100) / 100);
}

/** "Today" / "Yesterday" / "12 Dec 2026" for an "as on" date. */
export function asOnLabel(iso: string | null, now: Date = new Date()): string | null {
  if (!iso) return null;
  const d = iso.slice(0, 10);
  const ist = (x: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(x);
  const today = ist(now);
  const yest = ist(new Date(now.getTime() - 86_400_000));
  if (d === today) return "today";
  if (d === yest) return "yesterday";
  const [y, m, day] = d.split("-").map(Number);
  if (!y || !m || !day) return null;
  return new Date(Date.UTC(y, m - 1, day)).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

/** Goal kinds a client may add (the goals table's canonical categories). */
export const CLIENT_GOAL_CATEGORIES = ["retirement", "child_education", "child_marriage", "house", "car", "vacation", "emergency_fund", "wealth_creation", "other"] as const;
export const GOAL_CATEGORY_LABEL: Record<string, string> = {
  retirement: "Retirement", child_education: "Child's education", child_marriage: "Child's marriage", house: "House",
  car: "Car", vacation: "Vacation", emergency_fund: "Emergency fund", wealth_creation: "Wealth creation", other: "Other",
  education: "Education", vehicle: "Vehicle", emergency: "Emergency fund", wedding: "Wedding", wealth: "Wealth creation",
};
