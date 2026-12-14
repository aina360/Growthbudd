/**
 * The two Evaluation calculators as PDF blocks (for POST /api/calculators/pdf,
 * which draws the firm's letterhead) and as a plain-text summary for "Copy".
 * Built from the worked-out result, never read back from the screen, so the
 * PDF always says what the numbers say. Pure: no React, no network.
 */

import type { PdfBlock, ReportLabels } from "@/lib/calculators/calc-pdf";
import {
  type GoalToEffortInputs, goalToEffort,
} from "./goal-to-effort";
import { type CostOfHourInputs, costOfHour, ROLE_OF, BANDS } from "./cost-of-hour";
import { count, rupeeShort, rupees, rupeeWords } from "./format";
import {
  type Answers, type DiagnosticQuestion, BAND_HEADLINE, BAND_LABEL, BAND_LINE, BAND_TAGLINE, OPTION_LETTERS, PARAMS, QUESTIONS,
  questionsOf, scoreDiagnostic,
} from "./diagnostic";
import { QUESTIONS_L2 } from "./diagnostic-level2";

export type PdfPayload = {
  calcName: string;
  inputs: { label: string; value: string; group?: string }[];
  blocks: PdfBlock[];
  /** Words that differ from a calculator illustration (the diagnostic). */
  labels?: ReportLabels;
};

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** "62 RMs (24 fewer)" style text for one lever / case. */
function rmsText(n: number) {
  return `${count(n)} ${plural(n, "RM", "RMs")}`;
}

// ── Goal to effort ───────────────────────────────────────────────────────────

export function goalToEffortPayload(i: GoalToEffortInputs): PdfPayload | null {
  const r = goalToEffort(i);
  if (!r.ok) return null;
  const { plan, hire } = r;

  const inputs: PdfPayload["inputs"] = [
    { group: "General", label: "Years to reach the goal", value: String(i.years) },
    { group: "General", label: "Working weeks in a year", value: String(i.weeksPerYear) },
    { group: "SIP goal", label: "SIP book today (a month)", value: `${rupeeShort(i.currentSip)} (${rupeeWords(i.currentSip)})` },
    { group: "SIP goal", label: "SIP book you want (a month)", value: `${rupeeShort(i.targetSip)} (${rupeeWords(i.targetSip)})` },
    { group: "SIP goal", label: "Average new SIP amount", value: rupees(i.sipTicket) },
    { group: "SIP goal", label: "Meetings to get one SIP client", value: String(i.meetingsPerSipClient) },
    { group: "SIP goal", label: "SIPs that stop each year", value: `${i.sipStopPct}%` },
    { group: "AUM goal", label: "AUM today", value: `${rupeeShort(i.currentAum)} (${rupeeWords(i.currentAum)})` },
    { group: "AUM goal", label: "AUM you want", value: `${rupeeShort(i.targetAum)} (${rupeeWords(i.targetAum)})` },
    { group: "AUM goal", label: "Market growth a year", value: `${i.marketPct}%` },
    { group: "AUM goal", label: "Redemptions a year", value: `${i.redemptionPct}%` },
    { group: "AUM goal", label: "Average lumpsum amount", value: rupeeShort(i.lumpsumTicket) },
    { group: "AUM goal", label: "Meetings to close one lumpsum deal", value: String(i.meetingsPerDeal) },
    { group: "Your team", label: "Meetings one RM does in a week", value: String(i.meetingsPerRmWeek) },
    { group: "Your team", label: "Share that is sales meetings", value: `${i.productivityPct}%` },
    { group: "Your team", label: "RMs you have today", value: String(i.rmsToday) },
  ];

  const blocks: PdfBlock[] = [
    { type: "section", text: "The answer" },
    { type: "stat", label: "Client meetings a week", value: count(plan.meetingsPerWeek) },
    { type: "stat", label: "RMs needed", value: count(plan.rmsNeeded) },
    {
      type: "insight",
      text: hire > 0
        ? `You have ${count(i.rmsToday)} today. Hire ${count(hire)} more to keep this pace.`
        : `You have ${count(i.rmsToday)} today. That is enough for this goal.`,
    },

    { type: "section", text: "What the goal needs" },
    {
      type: "table",
      head: ["", "SIP goal", "AUM goal"],
      rows: [
        ["To add", `${rupeeShort(plan.sipToAdd)} of new monthly SIPs`, `${rupeeShort(plan.aumToRaise)} raised`],
        ["Clients or deals", `${count(plan.newSipClients)} new SIP clients`, `${count(plan.lumpsumDeals)} lumpsum deals`],
        ["Meetings", count(plan.sipMeetings), count(plan.aumMeetings)],
      ],
    },

    { type: "section", text: "Same goal, three situations" },
    {
      type: "table",
      head: ["Case", "RMs needed", "Meetings a week"],
      rows: r.scenarios.map((s) => [s.label, count(s.rmsNeeded), count(s.meetingsPerWeek)]),
    },
    { type: "insight", text: "Tough case: 1 more meeting to close, amounts 15% smaller, market 3% lower a year, 3% more clients leaving. Good case: 1 less meeting, amounts 30% bigger, market 2% higher a year." },

    { type: "section", text: "What cuts the effort" },
    {
      type: "table",
      head: ["Change", "RMs needed", "Meetings a week"],
      rows: r.levers.map((l) => [
        l.label,
        l.rmsSaved > 0 ? `${count(l.rmsNeeded)} (${count(l.rmsSaved)} fewer)` : count(l.rmsNeeded),
        l.meetingsSaved > 0.05 ? `${count(l.meetingsPerWeek)} (${count(l.meetingsSaved)} fewer)` : count(l.meetingsPerWeek),
      ]),
    },

    { type: "section", text: "Year by year at a steady pace" },
    {
      type: "table",
      head: ["Year", "Meetings done", "New SIP clients", "AUM raised"],
      rows: r.years.map((y) => [`Year ${y.year}`, count(y.meetings), count(y.newSipClients), rupeeShort(y.aumRaised)]),
    },
    { type: "insight", text: "This is the same pace every year, added up as you go. It is a way to check if you are on track, not a forecast. The result is only as good as the numbers you entered." },
  ];

  return { calcName: "Goal to effort", inputs, blocks };
}

export function goalToEffortSummary(i: GoalToEffortInputs): string | null {
  const r = goalToEffort(i);
  if (!r.ok) return null;
  const { plan, hire } = r;
  return [
    `Goal to effort: ${i.years} years`,
    `Client meetings a week: ${count(plan.meetingsPerWeek)}`,
    `RMs needed: ${count(plan.rmsNeeded)} (you have ${count(i.rmsToday)}${hire > 0 ? `, hire ${count(hire)} more` : ", enough for this goal"})`,
    `New monthly SIPs to add: ${rupeeShort(plan.sipToAdd)} (${count(plan.newSipClients)} new SIP clients)`,
    `AUM to raise: ${rupeeShort(plan.aumToRaise)} (${count(plan.lumpsumDeals)} lumpsum deals)`,
    ...r.scenarios.map((s) => `${s.label}: ${rmsText(s.rmsNeeded)}, ${count(s.meetingsPerWeek)} meetings a week`),
  ].join("\n");
}

// ── Cost of your hour ────────────────────────────────────────────────────────

export function costOfHourPayload(i: CostOfHourInputs): PdfPayload {
  const c = costOfHour(i);
  const inc = c.income;

  const inputs: PdfPayload["inputs"] = [
    { group: "Your book", label: "Assets under management", value: `${rupeeShort(i.aum)} (${rupeeWords(i.aum)})` },
    { group: "Your book", label: "SIP book (a month)", value: `${rupeeShort(i.sipBookPerMonth)} (${rupeeWords(i.sipBookPerMonth)})` },
    { group: "Your book", label: "Average trail earned", value: `${i.trailPct}% a year` },
    { group: "Your book", label: "Hours you plan to work in a month", value: String(i.hoursPerMonth) },
  ];

  const blocks: PdfBlock[] = [
    { type: "section", text: "Your income and your hour" },
    { type: "stat", label: "Yearly income", value: rupeeShort(inc.yearly) },
    { type: "stat", label: "Monthly income", value: rupeeShort(inc.monthly) },
    { type: "stat", label: "One hour is worth", value: rupees(inc.hourValue) },
    {
      type: "insight",
      text: `Your current AUM earns ${rupeeShort(inc.fromAum)} a year. This year's new SIPs add about ${rupeeShort(inc.fromNewSips)} (${Math.round(inc.sipShare * 100)}% of income) as they build up.`,
    },
  ];

  if (c.score !== null && c.band) {
    blocks.push(
      { type: "section", text: "Leverage score" },
      { type: "stat", label: "Score out of 100", value: `${c.score} (${ROLE_OF[c.band]})` },
      { type: "stat", label: "Par for your book", value: String(c.par) },
      {
        type: "insight",
        text: `${BANDS.map((b) => `${b.from}-${b.to} ${b.label}`).join(", ")}. ${scoreSentence(c.score, c.par, c.band)}`,
      },
    );
  }

  blocks.push({ type: "section", text: "Where your hours go" });
  for (const g of c.groups) {
    blocks.push({
      type: "table",
      head: [`${g.title} (${g.hours} hrs)`, "Hours a month", "What it costs"],
      rows: g.rows.map((r) => [r.label, String(r.hours), rupees(r.cost)]),
    });
  }
  blocks.push({
    type: "insight",
    text: c.lowHours > 0
      ? `${c.lowHours} hours a month go on work that pays little once the hour is over. At ${rupees(inc.hourValue)} an hour that is ${rupees(c.lowCost)} a month. Hand over what you can.`
      : "None of your hours are on low-value work. Keep it that way.",
  });

  return { calcName: "Cost of your hour", inputs, blocks };
}

/** One plain sentence about the score, used on screen and in the PDF. */
export function scoreSentence(score: number, par: number, band: "trapped" | "stretched" | "leveraged"): string {
  const gap = score - par;
  const vs = gap === 0 ? "You are exactly at par." : gap > 0 ? `You are ${gap} above it.` : `You are ${-gap} below it.`;
  const lead =
    band === "leveraged" ? "You run a business, not a job. Most of your month goes on work that keeps paying."
      : band === "stretched" ? "You do a bit of everything. Move some hours from desk work to growth and client time."
        : "Most of your hours go on work that does not grow the book. Hand some of it over, or drop it.";
  return `${lead} Par for a book this size is ${par}. ${vs}`;
}

export function costOfHourSummary(i: CostOfHourInputs): string {
  const c = costOfHour(i);
  const lines = [
    "Cost of your hour",
    `Yearly income: ${rupeeShort(c.income.yearly)}`,
    `Monthly income: ${rupeeShort(c.income.monthly)}`,
    `One hour is worth: ${rupees(c.income.hourValue)}`,
  ];
  if (c.score !== null && c.band) lines.push(`Leverage score: ${c.score} out of 100 (${ROLE_OF[c.band]}), par for your book ${c.par}`);
  return lines.join("\n");
}


// ── Diagnostic, Level 1 and Level 2 ──────────────────────────────────────────────────────

const DIAGNOSTIC_LABELS: ReportLabels = {
  tag: "DIAGNOSTIC",
  notesTitle: "About this diagnostic",
  notes:
    "This is a self-check built from the answers you gave. It is not an audit and it is not advice. " +
    "Each answer is worth 1 to 4 points: 4 when a system does the work, 1 when it depends on someone remembering. " +
    "The % automated counts the points above the minimum. 75% and above reads as fully automated, 40% to 74% as partly automated, below 40% as running on memory.",
  footer: "Self-assessment for internal use. It describes how the practice works today and is not a guarantee of any result.",
};

const BLANK_NOTES = "Tick one option for every scenario. Answer honestly, not aspirationally.";

export type DiagnosticLevel = 1 | 2;

/** The questions of a level: Level 1 is the 20 most telling, Level 2 the full 60. */
export const questionsFor = (level: DiagnosticLevel): DiagnosticQuestion[] => (level === 2 ? QUESTIONS_L2 : QUESTIONS);

const levelName = (level: DiagnosticLevel) => `Diagnostic Level ${level}`;

/** The scenarios as question blocks, grouped by part. `answers` null = the blank copy. */
function questionBlocks(level: DiagnosticLevel, answers: Answers | null): PdfBlock[] {
  const qs = questionsFor(level);
  const out: PdfBlock[] = [];
  for (const param of PARAMS) {
    out.push({ type: "section", text: `${param.no}  ${param.name}` });
    for (const q of questionsOf(param.key, qs)) {
      out.push({
        type: "question",
        n: q.n,
        total: qs.length,
        group: param.name,
        title: q.title,
        prompt: q.prompt,
        options: [...q.options],
        chosen: answers ? answers[q.n - 1] : null,
      });
    }
  }
  return out;
}

/** An empty copy to print or hand out: name and firm lines, then every scenario unticked. */
export function diagnosticBlankPayload(level: DiagnosticLevel = 1): PdfPayload {
  return {
    calcName: levelName(level),
    inputs: [],
    labels: { ...DIAGNOSTIC_LABELS, title: `${levelName(level)} - Blank`, subtitle: "Is your practice automatic, partial, or running on memory?" },
    blocks: [
      { type: "insight", text: "Name: ______________________________      Practice / firm: ______________________________" },
      { type: "insight", text: BLANK_NOTES },
      ...questionBlocks(level, null),
    ],
  };
}

/** The filled copy: the result first, then every scenario with the chosen option ticked. */
export function diagnosticFilledPayload(answers: Answers, who: { name: string; firm: string }, level: DiagnosticLevel = 1): PdfPayload | null {
  const r = scoreDiagnostic(answers, questionsFor(level));
  if (!r.complete) return null;

  const inputs: PdfPayload["inputs"] = [
    ...(who.name.trim() ? [{ group: "Taken by", label: "Name", value: who.name.trim() }] : []),
    ...(who.firm.trim() ? [{ group: "Taken by", label: "Practice / firm", value: who.firm.trim() }] : []),
  ];

  const blocks: PdfBlock[] = [
    { type: "stat", label: "Overall", value: `${r.pct}%  ${BAND_LABEL[r.band]}` },
    {
      type: "table",
      head: ["System", "% automated", "Points"],
      rows: [
        ...r.byParam.map((p) => [p.param.name, `${p.pct}%`, `${p.points} / ${p.max}`]),
        ["All three", `${r.pct}%`, `${r.points} / ${r.max}`],
      ],
    },
    { type: "insight", text: `${BAND_HEADLINE[r.band]} ${BAND_LINE[r.band]} ${BAND_TAGLINE[r.band]}` },
  ];

  if (r.weakByParam.length) {
    for (const g of r.weakByParam) {
      blocks.push({
        type: "insight",
        text: `Leans on memory in ${g.param.name} (${g.param.tags.replace(/ · /g, ", ")}): ${g.spots.map((w) => `Q${w.q.n} ${w.q.title}`).join("; ")}.`,
      });
    }
  } else {
    blocks.push({ type: "insight", text: "No scenario was answered A or B. Nothing here depends only on memory." });
  }

  blocks.push(...questionBlocks(level, answers));

  return {
    calcName: levelName(level),
    inputs,
    blocks,
    labels: { ...DIAGNOSTIC_LABELS, title: `${levelName(level)} - Result`, subtitle: who.name.trim() ? `Taken by ${who.name.trim()}` : "Is your practice automatic, partial, or running on memory?" },
  };
}

export function diagnosticSummary(answers: Answers, who: { name: string; firm: string }, level: DiagnosticLevel = 1): string | null {
  const r = scoreDiagnostic(answers, questionsFor(level));
  if (!r.complete) return null;
  const head = [who.name.trim(), who.firm.trim()].filter(Boolean).join(", ");
  return [
    `${levelName(level)}${head ? `: ${head}` : ""}`,
    `Overall: ${r.pct}% automated (${BAND_LABEL[r.band]}), ${r.points} / ${r.max} points`,
    ...r.byParam.map((p) => `${p.param.name}: ${p.pct}% automated (${BAND_LABEL[p.band]}), ${p.points} / ${p.max} points`),
    r.weakSpots.length
      ? `Still depends on people: ${r.weakSpots.map((w) => `Q${w.q.n} (${OPTION_LETTERS[w.chosen]})`).join(", ")}`
      : "Nothing depends only on memory.",
  ].join("\n");
}

/** The answers as plain lines, for a quick look in tests. */
export const answerLine = (answers: Answers, level: DiagnosticLevel = 1) =>
  questionsFor(level).map((q) => `Q${q.n}${answers[q.n - 1] === null ? "-" : OPTION_LETTERS[answers[q.n - 1] as number]}`).join(" ");
