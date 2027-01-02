/**
 * The evening meetings message (We Care, 2027-01-02): today's completed
 * meetings, tomorrow's, and who has none tomorrow. The words their n8n flow
 * made from Zoho. Pure.
 */
import { byRm, esc, isTeamsWebhook, line, NO_RM, plain, teamsCard, type Named } from "./core";

export type DayMeetings = {
  day: string;
  /** Completed today, and planned for tomorrow: "title with client", under the meeting's RM. */
  done: Named[];
  planned: Named[];
  /** RMs with clients and no meeting tomorrow. */
  free: string[];
};

type Row = { text: string; bold?: boolean };
type Section = { title: string; rows: Row[] };

const TITLE = "📌 Summary";
const totals = (m: DayMeetings): Array<[string, number]> => [
  ["Today Completed", m.done.length], ["Tomorrow Planned", m.planned.length], ["Zero Planned", m.free.length],
];

const people = (list: Named[], none: string): Row[] =>
  list.length
    ? byRm(list).flatMap((g) => [{ text: g.rm === NO_RM ? g.rm : `👤 ${g.rm}`, bold: true }, ...g.names.map((n, i) => ({ text: `${i + 1}. ${n}` }))])
    : [{ text: none }];

function sections(m: DayMeetings): Section[] {
  return [
    { title: "✅ Today's Completed Meetings", rows: people(m.done, "No meetings marked Completed for today.") },
    { title: "🗓️ Tomorrow's Meetings", rows: people(m.planned, "No meetings planned for tomorrow.") },
    ...(m.free.length ? [{ title: "🔴 Zero planned meetings:", rows: m.free.map((n, i) => ({ text: `${i + 1}. ${n}` })) }] : []),
  ];
}

export function meetingsText(m: DayMeetings): string {
  return [
    `${TITLE}: ${totals(m).map(([k, n]) => `${k}: ${n}`).join(" | ")}`,
    ...sections(m).flatMap((s) => ["", s.title, ...s.rows.map((r) => r.text)]),
  ].join("\n");
}

export function meetingsBody(url: string, m: DayMeetings): Record<string, unknown> {
  if (!isTeamsWebhook(url)) {
    const html = [
      `<b>${TITLE}</b>: ${totals(m).map(([k, n]) => `${k}: <b>${n}</b>`).join(" | ")}`,
      ...sections(m).flatMap((s) => ["", `<b>${esc(s.title)}</b>`, ...s.rows.map((r) => (r.bold ? `<b>${esc(r.text)}</b>` : esc(r.text)))]),
    ].join("<br>");
    return { date: m.day, title: "Meetings", text: meetingsText(m), html, completed: byRm(m.done), tomorrow: byRm(m.planned), noneTomorrow: m.free };
  }
  return teamsCard([
    line(`**${TITLE}**: ${totals(m).map(([k, n]) => `${k}: **${n}**`).join(" | ")}`),
    ...sections(m).flatMap((s) => [
      line(s.title, { weight: "Bolder", spacing: "Medium" }),
      // The dot is escaped so a card does not read the numbers as a list of its own.
      ...s.rows.map((r) => line(plain(r.text).replace(/^(\d+)\. /, "$1\\. "), r.bold ? { weight: "Bolder" } : {})),
    ]),
  ]);
}
