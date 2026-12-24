/**
 * NSE's SIP rules per scheme (MASTER_DOWNLOAD, file SIP) — pure, no I/O.
 *
 * NSE rejects a SIP on a date the fund house does not run, below its minimum
 * or off its multiple. The SIP scheme master says all of it beforehand, so the
 * form offers only what NSE takes and the server checks the same rules.
 * Safe to import in the browser.
 */

export type SipRule = {
  /** P physical / D demat; blank = both. */
  mode: string;
  /** Normalised: MONTHLY, WEEKLY, FORTNIGHTLY, QUARTERLY, SEMI-ANNUAL, ANNUAL, DAILY … */
  frequency: string;
  /** Days of the month (1–31); empty when the file gives none we can read. */
  dates: number[];
  /** Days between today and the first instalment. */
  minGap: number | null;
  maxGap: number | null;
  minAmount: number | null;
  maxAmount: number | null;
  multiple: number | null;
  minInstalments: number | null;
  maxInstalments: number | null;
  /** The fund house lets this SIP be paused. */
  pause: boolean | null;
};

const norm = (h: string) => h.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
const num = (v: string | undefined): number | null => {
  const t = String(v ?? "").replace(/,/g, "").trim();
  const n = Number(t);
  return t !== "" && Number.isFinite(n) ? n : null;
};
const positive = (v: string | undefined): number | null => {
  const n = num(v);
  return n != null && n > 0 ? n : null;
};

export function sipFrequency(v: string): string {
  const t = v.toUpperCase().replace(/[^A-Z]/g, "");
  if (/^SEMI|^HALF/.test(t)) return "SEMI-ANNUAL";
  if (/^(ANNUAL|YEAR)/.test(t)) return "ANNUAL";
  if (/^FORT|^BIWEEK/.test(t)) return "FORTNIGHTLY";
  if (/^WEEK/.test(t)) return "WEEKLY";
  if (/^QUART/.test(t)) return "QUARTERLY";
  if (/^MONTH/.test(t)) return "MONTHLY";
  if (/^(DAILY|DAY)/.test(t)) return "DAILY";
  return v.trim().toUpperCase();
}

/** "1,5,10" / "01-28" / "ALL" → days of the month. */
export function sipDates(v: string | undefined): number[] {
  const out = new Set<number>();
  for (const part of String(v ?? "").split(/[,;\s]+/).filter(Boolean)) {
    const range = /^(\d{1,2})-(\d{1,2})$/.exec(part);
    if (range) for (let d = Number(range[1]); d <= Number(range[2]); d++) out.add(d);
    else if (/^\d{1,2}$/.test(part)) out.add(Number(part));
  }
  return [...out].filter((d) => d >= 1 && d <= 31).sort((a, b) => a - b);
}

/** NSE's SIP scheme master → rules by scheme code. Throws when the columns cannot be found. */
export function parseSipMaster(text: string): Map<string, SipRule[]> {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== "");
  const out = new Map<string, SipRule[]>();
  if (!lines.length) return out;
  const h = lines[0].split("|").map(norm);
  const at = (...names: string[]) => names.map((n) => h.indexOf(n)).find((i) => i >= 0) ?? -1;
  const col = {
    code: at("scheme_code", "nse_scheme_code", "sch_code"),
    mode: at("sip_transaction_mode", "transaction_mode"),
    freq: at("sip_frequency", "frequency"),
    dates: at("sip_dates", "sip_date"),
    minGap: at("sip_minimum_gap"),
    maxGap: at("sip_maximum_gap"),
    status: at("sip_status"),
    minAmt: at("sip_minimum_installment_amount", "sip_minimum_instalment_amount"),
    maxAmt: at("sip_maximum_installment_amount", "sip_maximum_instalment_amount"),
    mult: at("sip_multiplier_amount"),
    minN: at("sip_minimum_installment_numbers", "sip_minimum_instalment_numbers"),
    maxN: at("sip_maximum_installment_numbers", "sip_maximum_instalment_numbers"),
    pause: at("pause_flag"),
  };
  if (col.code < 0 || col.freq < 0) throw new Error(`Could not read NSE's SIP scheme master (columns: ${lines[0].slice(0, 200)})`);
  for (const line of lines.slice(1)) {
    const c = line.split("|");
    const g = (i: number) => (i >= 0 ? (c[i] ?? "").trim() : "");
    const code = g(col.code);
    const freq = g(col.freq);
    if (!code || !freq) continue;
    // Status 1 / Y / Active = open; a blank says nothing against it.
    if (/^(0|N|NO|INACTIVE|I)$/i.test(g(col.status))) continue;
    const mode = g(col.mode).toUpperCase();
    const pause = g(col.pause);
    const rule: SipRule = {
      mode: /^P/.test(mode) ? "P" : /^D(?!P)/.test(mode) ? "D" : "",
      frequency: sipFrequency(freq),
      dates: sipDates(g(col.dates)),
      minGap: num(g(col.minGap)),
      maxGap: positive(g(col.maxGap)),
      minAmount: positive(g(col.minAmt)),
      maxAmount: positive(g(col.maxAmt)),
      multiple: positive(g(col.mult)),
      minInstalments: positive(g(col.minN)),
      maxInstalments: positive(g(col.maxN)),
      pause: pause === "" ? null : /^(Y|1)/i.test(pause),
    };
    const list = out.get(code);
    if (list) list.push(rule);
    else out.set(code, [rule]);
  }
  return out;
}

/** The rules for this holding mode (P physical, else demat). */
export function rulesFor(rules: SipRule[] | null | undefined, physical: boolean): SipRule[] {
  const want = physical ? "P" : "D";
  return (rules ?? []).filter((r) => !r.mode || r.mode === want);
}

const BY_DATE = new Set(["MONTHLY", "QUARTERLY", "SEMI-ANNUAL", "ANNUAL"]);
const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;

/** "1, 5, 10 … 28", or "any day" when NSE gives none. */
export function datesText(dates: number[]): string {
  if (!dates.length) return "any day";
  if (dates.length > 24) return `${dates[0]} to ${dates[dates.length - 1]} of the month`;
  return dates.join(", ");
}

/**
 * What NSE's list says against this SIP. Nothing known about the scheme means
 * nothing to say — NSE stays the judge.
 */
export function sipRuleErrors(
  rules: SipRule[] | null | undefined,
  x: { frequency: string; startDate: string; amount: number; installments: number; physical: boolean }
): string[] {
  const mine = rulesFor(rules, x.physical);
  if (!mine.length) return [];
  const same = mine.filter((r) => r.frequency === x.frequency);
  if (!same.length) {
    const has = [...new Set(mine.map((r) => r.frequency.toLowerCase()))].join(", ");
    return [`This scheme has no ${x.frequency.toLowerCase()} SIP on NSE. It has: ${has}.`];
  }
  // A scheme can list the same frequency more than once (another minimum); one that fits is enough.
  let best: string[] | null = null;
  for (const r of same) {
    const e: string[] = [];
    const day = Number(x.startDate.slice(8, 10));
    if (BY_DATE.has(x.frequency) && r.dates.length && !r.dates.includes(day)) e.push(`This scheme's SIP runs on: ${datesText(r.dates)}.`);
    if (r.minAmount != null && x.amount < r.minAmount) e.push(`The minimum SIP in this scheme is ${inr(r.minAmount)}.`);
    if (r.maxAmount != null && x.amount > r.maxAmount) e.push(`The maximum SIP in this scheme is ${inr(r.maxAmount)}.`);
    if (r.multiple != null && r.multiple > 1 && Math.abs(x.amount / r.multiple - Math.round(x.amount / r.multiple)) > 1e-9) e.push(`The SIP amount must be in multiples of ${inr(r.multiple)}.`);
    if (r.minInstalments != null && x.installments < r.minInstalments) e.push(`This scheme needs at least ${r.minInstalments} instalments.`);
    if (r.maxInstalments != null && x.installments > r.maxInstalments) e.push(`This scheme takes at most ${r.maxInstalments} instalments.`);
    if (!e.length) return [];
    if (!best || e.length < best.length) best = e;
  }
  return best ?? [];
}

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/**
 * The earliest first instalment NSE takes: two working days (kept as three
 * days, five across a weekend) after an approved mandate; 5 days while an
 * e-mandate is with the bank, 20 while a paper one is. With the first
 * instalment paid today the next must be a week away.
 */
export function earliestSipStart(today: string, m: { status: string; type: string | null } | null, firstOrderToday: boolean): string {
  let gap = 3;
  const dow = new Date(`${today}T00:00:00Z`).getUTCDay();
  if (dow >= 4) gap = 5; // Thu–Sat: the weekend is in between
  if (m && m.status !== "approved") gap = m.type === "X" ? 20 : 5;
  if (firstOrderToday) gap = Math.max(gap, 7);
  return addDays(today, gap);
}

/** The first date on or after `from` the scheme's SIP runs on. */
export function nextSipDate(from: string, dates: number[]): string {
  if (!dates.length) return from;
  for (let i = 0; i < 62; i++) {
    const iso = addDays(from, i);
    if (dates.includes(Number(iso.slice(8, 10)))) return iso;
  }
  return from;
}
