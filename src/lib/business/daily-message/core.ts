/**
 * The day's mutual fund business, person by person, posted to the firm's
 * Microsoft Teams each evening (We Care Freedom Wealth, 2026-12-31: the message
 * their n8n flow made from Zoho CRM). Pure: the words, the time and the shape
 * sent are decided here; tested in tests/daily-business-message.test.ts.
 *
 * The morning birthday list (2027-01-01) and the evening meetings (meetings.ts, 2027-01-02)
 * go the same way: each its own address, time and switch.
 */

import { indiaDay } from "@/lib/tasks/daily-report/core";

/** The messages a firm can have posted each day. Each has its own firm flag, saved address and time. */
export const DAILY_MESSAGES = {
  business: { flag: "dailyBusinessMessage", provider: "daily_business_message", sendAt: "18:30" },
  birthday: { flag: "dailyBirthdayMessage", provider: "daily_birthday_message", sendAt: "09:00" },
  meetings: { flag: "dailyMeetingsMessage", provider: "daily_meetings_message", sendAt: "21:00" },
} as const;
export type DailyKind = keyof typeof DAILY_MESSAGES;
export const DAILY_KINDS = Object.keys(DAILY_MESSAGES) as DailyKind[];
/** A send that fails is tried again on the next ticks, this many times in a day. */
export const MAX_TRIES = 3;

export type BusinessRow = { name: string; lumpsum: number; sip: number };
export type DayBusiness = { day: string; rows: BusinessRow[]; lumpsum: number; sip: number };

export type DailyMessageConfig = {
  url: string;
  /** India time, "HH:MM". */
  sendAt: string;
  /** The last India day that was sent (or skipped, when it was set up after that day's time). */
  doneFor?: string | null;
  /** Tries that failed: on which day, how many, and why the last one did. */
  failed?: { day: string; tries: number; error: string } | null;
};

const rupees = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;
const slashDay = (day: string) => day.split("-").reverse().join("/");

/** Everyone listed, the biggest day first; people with nothing follow by name. */
export function dayBusiness(day: string, rows: BusinessRow[]): DayBusiness {
  const sorted = [...rows].sort((a, b) => b.lumpsum + b.sip - (a.lumpsum + a.sip) || a.name.localeCompare(b.name));
  const sum = (k: "lumpsum" | "sip") => rows.reduce((t, r) => t + r[k], 0);
  return { day, rows: sorted, lumpsum: sum("lumpsum"), sip: sum("sip") };
}

export const messageTitle = (b: DayBusiness) => `📊 MF Transactions Summary (${slashDay(b.day)})`;
const personLine = (r: BusinessRow) => `${r.name}: ${rupees(r.lumpsum)} // ${rupees(r.sip)}`;

export function messageText(b: DayBusiness): string {
  return [
    messageTitle(b), "", ...b.rows.map(personLine), "",
    `🧾 Total Lumpsum: ${rupees(b.lumpsum)}`, `🧾 Total SIP: ${rupees(b.sip)}`,
  ].join("\n");
}

export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function messageHtml(b: DayBusiness): string {
  return [
    `<b>${esc(messageTitle(b))}</b>`, "", ...b.rows.map((r) => esc(personLine(r))), "",
    `🧾 <b>Total Lumpsum:</b> ${rupees(b.lumpsum)}`, `🧾 <b>Total SIP:</b> ${rupees(b.sip)}`,
  ].join("<br>");
}

/** A Teams "Workflows" webhook takes a card; anything else (n8n) gets the message as fields. */
export function isTeamsWebhook(url: string): boolean {
  try {
    return /(^|\.)(logic\.azure\.com|powerplatform\.com|powerautomate\.com|webhook\.office\.com)$/i.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

/** Only an https address without a sign-in in it; private addresses are refused when it is called. */
export function isWebhookUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && !u.username && !u.password && !u.hash;
  } catch {
    return false;
  }
}

// A name must not turn into formatting in a card's text.
export const plain = (s: string) => s.replace(/([\\*_[\]~`#])/g, "\\$1");

export const line = (text: string, more: Record<string, unknown> = {}) => ({ type: "TextBlock", text, wrap: true, spacing: "None", ...more });

export function teamsCard(body: unknown[]): Record<string, unknown> {
  return {
    type: "message",
    attachments: [{
      contentType: "application/vnd.microsoft.card.adaptive",
      contentUrl: null,
      content: {
        $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
        type: "AdaptiveCard",
        version: "1.2",
        body,
      },
    }],
  };
}

export function webhookBody(url: string, b: DayBusiness): Record<string, unknown> {
  if (!isTeamsWebhook(url)) {
    return {
      date: b.day, title: messageTitle(b), text: messageText(b), html: messageHtml(b),
      rows: b.rows, totalLumpsum: b.lumpsum, totalSip: b.sip,
    };
  }
  return teamsCard([
    line(messageTitle(b), { weight: "Bolder" }),
    ...b.rows.map((r, i) => line(plain(personLine(r)), i ? {} : { spacing: "Medium" })),
    line(`🧾 **Total Lumpsum:** ${rupees(b.lumpsum)}`, { spacing: "Medium" }),
    line(`🧾 **Total SIP:** ${rupees(b.sip)}`),
  ]);
}

// ── The birthday list: every client, under their RM's name (We Care, 2027-01-02) ──

export type Named = { name: string; rm: string | null };

const BIRTHDAY_TITLE = "🎉 Today's Birthday List 🎉";
const NO_BIRTHDAYS = "No birthdays today.";
export const NO_RM = "No RM";
const numbered = (names: string[]) => names.map((n, i) => `${i + 1}. ${n}`);

/** One group per RM by name, what has no RM last. */
export function byRm(list: Named[]): Array<{ rm: string; names: string[] }> {
  const groups = new Map<string, string[]>();
  for (const b of list) {
    const rm = b.rm?.trim() || NO_RM;
    groups.set(rm, [...(groups.get(rm) ?? []), b.name]);
  }
  return [...groups].map(([rm, names]) => ({ rm, names }))
    .sort((a, b) => Number(a.rm === NO_RM) - Number(b.rm === NO_RM) || a.rm.localeCompare(b.rm));
}

export function birthdayText(list: Named[]): string {
  if (!list.length) return NO_BIRTHDAYS;
  return [BIRTHDAY_TITLE, ...byRm(list).flatMap((g) => ["", g.rm, ...numbered(g.names)])].join("\n");
}

export function birthdayBody(url: string, day: string, list: Named[]): Record<string, unknown> {
  const groups = byRm(list);
  if (!isTeamsWebhook(url)) {
    const html = list.length
      ? ["🎉 <b>Today's Birthday List</b> 🎉", ...groups.flatMap((g) => ["", `<b>${esc(g.rm)}</b>`, ...numbered(g.names).map(esc)])].join("<br>")
      : NO_BIRTHDAYS;
    return { date: day, title: BIRTHDAY_TITLE, text: birthdayText(list), html, groups, count: list.length };
  }
  if (!list.length) return teamsCard([line(NO_BIRTHDAYS)]);
  // The dot is escaped so a card does not read the numbers as a list of its own.
  return teamsCard([
    line(BIRTHDAY_TITLE, { weight: "Bolder" }),
    ...groups.flatMap((g) => [
      line(plain(g.rm), { weight: "Bolder", spacing: "Medium" }),
      ...g.names.map((n, i) => line(`${i + 1}\\. ${plain(n)}`)),
    ]),
  ]);
}

export const isClock = (v: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v);

/** "HH:MM" in India. */
export function indiaClock(at: Date = new Date()): string {
  return new Date(at.getTime() + 5.5 * 3_600_000).toISOString().slice(11, 16);
}

/** Is today's message due: its time has come, it has not gone, and it has not failed too often. */
export function isDue(c: DailyMessageConfig, now: Date = new Date()): boolean {
  const today = indiaDay(now);
  if (!c.url || c.doneFor === today || indiaClock(now) < c.sendAt) return false;
  return c.failed?.day !== today || c.failed.tries < MAX_TRIES;
}
