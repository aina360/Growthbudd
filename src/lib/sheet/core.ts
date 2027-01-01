/**
 * Sheet view (Leads, Clients, Tasks and Business Entries) — what a cell may hold.
 *
 * Every value in the sheet is a string, "" for blank: a date is YYYY-MM-DD, an
 * amount is plain digits, a choice is its stored value (never its label).
 * `cleanValue` turns what a person typed or pasted from Excel into that form;
 * `checkCell` says what is wrong with it, before anything is sent.
 *
 * The rules here only save a round trip. The PATCH routes stay the authority.
 *
 * Plain module (no DB, no React): the page, the grid and the tests share it.
 */
import { parseTypedTime } from "@/lib/dates/typed-date";
import type { StageTone } from "@/lib/leads/stages";

export type SheetModule = "leads" | "clients" | "tasks" | "entries";
export type SheetKind = "text" | "long" | "phone" | "email" | "pan" | "date" | "time" | "money" | "number" | "choice";

export type SheetOption = {
  value: string;
  label: string;
  /** Dot colour, by the tone the boards use. */
  dot?: StageTone;
  /** On a record already, but not offered to anyone else (a retired value, someone who left). */
  retired?: true;
  /** Offered nowhere in the sheet: why, and where it is done instead. */
  blocked?: string;
  /** Not a choice for this row (see `rowColumn`): left out of its menu. */
  hide?: true;
};

export type SheetColumn = {
  key: string;
  title: string;
  width: number;
  kind: SheetKind;
  options?: SheetOption[];
  /** The options are suggestions; any text is allowed. */
  free?: true;
  /** May not be blank: what to say when it is. */
  needed?: string;
  /** A filled value may be changed but not cleared: what to say. */
  keep?: string;
  /** Locked for every row: why. */
  lock?: string;
  /** Shown as initials + name. */
  person?: true;
  /** A past date here is late (unless the row is closed). */
  due?: true;
  /** The longest text the record takes (120 when not said). */
  max?: number;
  /** Open only while another cell of the row is filled (with one of `in`, when given):
   *  `why` it is locked otherwise, `need` what to say when that cell is newly so and this is blank. */
  openWhen?: { key: string; in?: readonly string[]; why: string; need?: string };
};

export type SheetRow = {
  id: string;
  href: string;
  cells: Record<string, string>;
  /** Locked on this row only: column key → why. "*" locks the whole row. */
  locks?: Record<string, string>;
  /** Choice columns where this row takes only some of the options: column key → values. */
  allow?: Record<string, readonly string[]>;
};

/** A column as one row sees it. */
export function rowColumn(row: { allow?: SheetRow["allow"] }, col: SheetColumn): SheetColumn {
  const allow = row.allow?.[col.key];
  if (!allow || !col.options) return col;
  return { ...col, options: col.options.map((o) => (allow.includes(o.value) ? o : { ...o, hide: true as const, blocked: `${o.label} is not a choice for this one` })) };
}

export const LOST_STAGE = "not_qualified";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n: number) => String(n).padStart(2, "0");

/** Today in India, YYYY-MM-DD. */
export function indiaToday(now: Date = new Date()): string {
  return now.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

/** A stored timestamp's India date, YYYY-MM-DD ("" for none). */
export function indiaDate(v: Date | string | null | undefined): string {
  if (!v) return "";
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? "" : indiaToday(d);
}

export function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function isRealDate(iso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const d = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso;
}

export function showDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : iso;
}

export function showTime(v: string): string {
  const m = /^(\d{2}):(\d{2})$/.exec(v);
  return m ? `${Number(m[1]) % 12 || 12}:${m[2]} ${Number(m[1]) < 12 ? "AM" : "PM"}` : v;
}

export function showMoney(v: string): string {
  return v === "" || Number.isNaN(Number(v)) ? v : `₹${Number(v).toLocaleString("en-IN")}`;
}

/** The option a typed or pasted text means: its stored value, or its label in any case. */
export function findOption(options: readonly SheetOption[] | undefined, text: string): SheetOption | undefined {
  const t = text.trim().toLowerCase();
  if (!t || !options) return undefined;
  return options.find((o) => o.value === text.trim())
    ?? options.find((o) => o.label.toLowerCase() === t && !o.retired)
    ?? options.find((o) => o.label.toLowerCase() === t);
}

/** What a cell shows (and what Copy puts on the clipboard). */
export function showValue(col: SheetColumn, v: string): string {
  if (!v) return "";
  if (col.options) return col.options.find((o) => o.value === v)?.label ?? v;
  if (col.kind === "date") return showDate(v);
  if (col.kind === "money") return showMoney(v);
  if (col.kind === "time") return showTime(v);
  return v;
}

/** Copy gives Excel plain numbers it can add up, and dates and labels it can read. */
export function copyValue(col: SheetColumn, v: string): string {
  return col.kind === "money" ? v : showValue(col, v);
}

const UNITS: Record<string, number> = { k: 1e3, l: 1e5, lac: 1e5, lakh: 1e5, lakhs: 1e5, cr: 1e7, crore: 1e7, crores: 1e7 };

/** Typed or pasted text → the stored form. Text it cannot read is kept as typed, for `checkCell` to flag. */
export function cleanValue(col: SheetColumn, raw: string): string {
  const v = (raw ?? "").trim();
  if (!v) return "";
  if (col.options) {
    const hit = findOption(col.options, v);
    if (hit) return hit.value;
    if (!col.free) return v;
  }
  switch (col.kind) {
    case "phone": {
      if (/[a-z]/i.test(v)) return v;
      const digits = v.replace(/\D/g, "");
      if (digits.length === 12 && digits.startsWith("91")) return digits.slice(2);
      if (digits.length === 11 && digits.startsWith("0")) return digits.slice(1);
      return (v.startsWith("+") ? "+" : "") + digits || v;
    }
    case "email":
      return v.toLowerCase();
    case "pan":
      return v.toUpperCase().replace(/\s/g, "");
    case "time":
      return parseTypedTime(v) ?? v;
    case "money": {
      const n = v.replace(/₹|rs\.?|inr|,|\s/gi, "").replace(/\/-$/, "");
      const m = /^(\d+(?:\.\d+)?)(k|l|lac|lakhs?|cr|crores?)$/i.exec(n);
      if (m) return String(Math.round(Number(m[1]) * UNITS[m[2].toLowerCase()]));
      return n.replace(/\.0+$/, "");
    }
    case "date": {
      const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/.exec(v);
      if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
      const m = /^(\d{1,2})[/\-. ](\d{1,2}|[A-Za-z]{3,9})[/\-., ]+(\d{4}|\d{2})$/.exec(v);
      if (!m) return v;
      const month = /^\d+$/.test(m[2])
        ? Number(m[2])
        : MONTHS.findIndex((x) => x.toLowerCase() === m[2].slice(0, 3).toLowerCase()) + 1;
      const out = `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${pad(month)}-${pad(Number(m[1]))}`;
      return isRealDate(out) ? out : v;
    }
    case "long":
      return v.replace(/\r\n?/g, "\n");
    default:
      return v.replace(/\s+/g, " ");
  }
}

/**
 * What is wrong with a cell, or "". `was` is the value on file: a cell nobody
 * changed is never flagged for what an import left in it.
 */
export function checkCell(col: SheetColumn, value: string, was: string, row: Record<string, string>, wasRow: Record<string, string>): string {
  // A lead newly marked Lost needs its reason, as on the board.
  if (col.key === "lostReason" && row.stage === LOST_STAGE && wasRow.stage !== LOST_STAGE && !value) return "Give a reason for Lost";
  const w = col.openWhen;
  if (w?.need && !value && w.in?.includes(row[w.key] ?? "") && row[w.key] !== wasRow[w.key]) return w.need;
  if (value === was) return "";
  if (!value) return col.needed ?? (was ? col.keep ?? "" : "");
  if (col.options && !col.free) {
    const o = col.options.find((x) => x.value === value);
    if (!o) return `"${value}" is not in the ${col.title.toLowerCase()} list`;
    if (o.blocked) return o.blocked;
    if (o.retired) return `${o.label} can no longer be chosen`;
    return "";
  }
  switch (col.kind) {
    case "phone":
      if (value.startsWith("+")) return /^\+\d{8,15}$/.test(value) ? "" : "Check the country code and number";
      return /^[6-9]\d{9}$/.test(value) ? "" : "Mobile needs 10 digits";
    case "email":
      return /^[^\s@,;]+@[^\s@,;]+\.[^\s@.,;]{2,}$/.test(value) ? "" : "This is not a full email address";
    case "pan":
      return /^[A-Z]{5}\d{4}[A-Z]$/.test(value) ? "" : "PAN looks like ABCDE1234F";
    case "date":
      return isRealDate(value) ? "" : "Not a date. Try 25 Dec 2026";
    case "time":
      return /^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? "" : "Not a time. Try 4:30 PM";
    case "money":
      return /^\d{1,13}(\.\d{1,2})?$/.test(value) ? "" : "Numbers only";
    default:
      if (col.key === "name" && value.length < 2) return "Name is too short";
      if (value.length > (col.max ?? (col.kind === "long" ? 5000 : 120))) return "This is too long";
      return "";
  }
}

/**
 * Text from Excel or Google Sheets → rows of cells. A cell holding a line
 * break or a tab arrives in quotes, with its own quotes doubled.
 */
export function parseClipboard(text: string): string[][] {
  const s = text.replace(/\r\n?/g, "\n").replace(/\n$/, "");
  const out: string[][] = [[]];
  let cell = "";
  let i = 0;
  while (i < s.length) {
    if (cell === "" && s[i] === '"' && (i === 0 || s[i - 1] === "\t" || s[i - 1] === "\n")) {
      // Quoted only if a closing quote ends the cell; otherwise a plain leading quote.
      let j = i + 1;
      let buf = "";
      let closed = false;
      while (j < s.length) {
        if (s[j] === '"' && s[j + 1] === '"') { buf += '"'; j += 2; continue; }
        if (s[j] === '"') { closed = j + 1 === s.length || s[j + 1] === "\t" || s[j + 1] === "\n"; break; }
        buf += s[j++];
      }
      if (closed) { cell = buf; i = j + 1; if (i >= s.length) break; }
      else { cell = '"'; i++; continue; }
    }
    if (s[i] === "\t") { out[out.length - 1].push(cell); cell = ""; i++; }
    else if (s[i] === "\n") { out[out.length - 1].push(cell); cell = ""; out.push([]); i++; }
    else if (i < s.length) cell += s[i++];
  }
  out[out.length - 1].push(cell);
  return out;
}

export function toClipboard(rows: string[][]): string {
  return rows.map((r) => r.map((c) => (/[\t\n"]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join("\t")).join("\n");
}

/**
 * Has someone changed these fields since the sheet was opened? `expected` is
 * what the sheet showed, `now` is what is on file. Returns the changed ones with
 * their current value, or null.
 */
export function sheetConflicts(now: Record<string, string>, expected: Record<string, string> | undefined): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(expected ?? {})) if (k in now && now[k] !== v) out[k] = now[k];
  return Object.keys(out).length ? out : null;
}
