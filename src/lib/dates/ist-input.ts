/**
 * Date-time pickers on India time (2026-12-18).
 *
 * <DateTimeField> speaks `yyyy-mm-ddTHH:mm`. The CRM's task and service-request dates are India
 * moments, so these helpers turn that string into the exact instant (and back) on the India clock,
 * whatever zone the browser is in. Pure — safe in the browser and on the server.
 *
 * A DUE date picked without a time is stored at midnight UTC (lib/tasks/due.ts); `dueToInput` shows
 * such a value as 10:00 that day (the working hour), and the forms send a due date again only
 * when the person changed it, so opening and saving a task never rewrites its date.
 */

const IST_MS = 5.5 * 3_600_000;
const DAY_MS = 86_400_000;
const pad = (n: number) => String(n).padStart(2, "0");

/** The time a date picked without one reads as — the same working hour reminders count from. */
export const DEFAULT_PICK_TIME = "10:00";

const INPUT = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?$/;

/** An instant → `yyyy-mm-ddTHH:mm` on the India clock. "" for nothing / not a date. */
export function toIstInput(v: string | Date | null | undefined): string {
  if (!v) return "";
  const d = v instanceof Date ? v : new Date(v);
  if (Number.isNaN(d.getTime())) return "";
  return new Date(d.getTime() + IST_MS).toISOString().slice(0, 16);
}

/** `yyyy-mm-ddTHH:mm` (India time) → ISO instant. A bare day is 10:00 that day. "" / junk → null. */
export function fromIstInput(s: string | null | undefined): string | null {
  const m = INPUT.exec((s ?? "").trim());
  if (!m) return null;
  const [, y, mo, d, hh, mm] = m;
  const [h, mi] = hh ? [hh, mm] : DEFAULT_PICK_TIME.split(":");
  const t = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi)) - IST_MS;
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

/** A due instant as the picker shows it: a date-only one (midnight UTC) reads 10:00 that day. */
export function dueToInput(v: string | Date | null | undefined): string {
  if (!v) return "";
  const d = v instanceof Date ? v : new Date(v);
  if (Number.isNaN(d.getTime())) return "";
  if (d.getTime() % DAY_MS === 0) return `${d.toISOString().slice(0, 10)}T${DEFAULT_PICK_TIME}`;
  return toIstInput(d);
}

/** Today's India day, `yyyy-mm-dd`. */
export function istToday(now: Date = new Date()): string {
  return new Date(now.getTime() + IST_MS).toISOString().slice(0, 10);
}

/** Now on the India clock, to the quarter hour (the picker's steps), `yyyy-mm-ddTHH:mm`. */
export function istNowInput(now: Date = new Date()): string {
  const ist = new Date(now.getTime() + IST_MS);
  const q = Math.floor(ist.getUTCMinutes() / 15) * 15;
  return `${ist.toISOString().slice(0, 11)}${pad(ist.getUTCHours())}:${pad(q)}`;
}

/** Now on the India clock, to the minute, `yyyy-mm-ddTHH:mm`. */
export function istMinuteInput(now: Date = new Date()): string {
  return toIstInput(now);
}

/** A picker value moved by minutes (into the next day when it must be). Unreadable → unchanged. */
export function addMinutesInput(s: string, minutes: number): string {
  const iso = INPUT.test(s.trim()) ? fromIstInput(s) : null;
  return iso ? toIstInput(new Date(Date.parse(iso) + minutes * 60_000)) : s;
}

/** `daysOut` days from today (India), at `time`, as a picker value. */
export function istDayInput(daysOut: number, time: string = DEFAULT_PICK_TIME, now: Date = new Date()): string {
  const d = new Date(now.getTime() + IST_MS + daysOut * DAY_MS);
  return `${d.toISOString().slice(0, 10)}T${time}`;
}

/** A picker value moved by whole days, keeping its time of day. Unreadable → unchanged. */
export function addDaysInput(s: string, days: number): string {
  const m = INPUT.exec(s.trim());
  if (!m) return s;
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) + days * DAY_MS;
  return `${new Date(t).toISOString().slice(0, 10)}T${m[4] ? `${m[4]}:${m[5]}` : DEFAULT_PICK_TIME}`;
}

/** An instant as "18 Dec 2026, 11:00 am" on the India clock; "—" for nothing. */
export function formatIstDateTime(v: string | Date | null | undefined): string {
  if (!v) return "—";
  const d = v instanceof Date ? v : new Date(v);
  if (Number.isNaN(d.getTime())) return "—";
  const parts = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true,
  }).formatToParts(d);
  const get = (t: string) => parts.find((x) => x.type === t)?.value ?? "";
  return `${get("day")} ${get("month")} ${get("year")}, ${get("hour")}:${get("minute")} ${get("dayPeriod").toLowerCase()}`;
}
