/**
 * Aina CRM Copilot — reading an instruction ("create a task to call Ramesh
 * tomorrow at 11", "Ramesh ke saath kal 4 baje review meeting fix karo").
 *
 * Pure: no database, no clock except the `now` passed in, so every rule here
 * is tested. The assistant never acts on what this returns — it only fills a
 * proposal card that the user checks, edits and approves (actions.ts).
 */

export type ActionIntent = "task" | "meeting";

const QUESTION_START = /^(how|what|which|why|who|where|when\s+(is|are|was|did)|show|list|display|give\s+me\s+(a\s+)?list|kitne|kitni|kaun|kaunse|kya\s+(hai|he|hain))\b/i;
const ASKS_ME_TO = /^(please\s+|pls\s+|plz\s+)?(can|could|will|would)\s+you\b/i;

const TASK_NOUN = /\b(tasks?|reminders?|to-?dos?|follow[\s-]?ups?)\b/i;
const TASK_VERB = /\b(create|add|make|set|setup|open|raise|log|assign|put|schedule|need)\b/i;
const MEET_NOUN = /\b(meetings?|appointments?|catch[\s-]?up|review\s+meeting|visit)\b/i;
const BOOK_VERB = /\b(schedule|book|fix|arrange|plan|set\s+up|setup)\b/i;
const MEET_VERB = /\b(schedule|book|set|setup|fix|arrange|plan|organi[sz]e|create|add|need)\b/i;
/** Hinglish "do it" endings: bana do, set karo, fix kar do, rakh do, laga do … */
const HINGLISH_DO = /\b(bana|banao|banado|banaiye|banana|daal|daalo|dal\s+do|set\s+kar\w*|laga\w*|de\s+do|kar\s+do|karo|kariye|rakh\w*|fix\s+kar\w*)\b/i;
const REMIND = /\b(remind\s+(me|him|her|them|us)|yaad\s+(dila|kara)\w*)\b/i;
/** "call Ramesh tomorrow", "follow up with Ramesh on Monday" — an order, not a question. */
const STARTS_WITH_CALL = /^(please\s+|pls\s+)?(follow[\s-]?up|call|phone|ring)\s+(with\s+|to\s+)?[a-z]/i;

/** Is this an instruction to create a task or schedule a meeting? */
export function detectActionIntent(raw: string): ActionIntent | null {
  const q = raw.trim();
  if (!q) return null;
  if (QUESTION_START.test(q) && !ASKS_ME_TO.test(q)) return null;
  // "how many tasks…?", "are there meetings…?" — a question unless it asks us to do it.
  if (/\?\s*$/.test(q) && !ASKS_ME_TO.test(q) && !HINGLISH_DO.test(q)) return null;
  if (MEET_NOUN.test(q) && (MEET_VERB.test(q) || HINGLISH_DO.test(q))) return "meeting";
  if (TASK_NOUN.test(q) && (TASK_VERB.test(q) || HINGLISH_DO.test(q))) return "task";
  // "schedule a goal review with Priya" — a review is a meeting when it is booked.
  if (/\breviews?\b/i.test(q) && (BOOK_VERB.test(q) || HINGLISH_DO.test(q))) return "meeting";
  // "schedule a call with Ramesh at 4" — a call is the RM's task.
  if (/\bcall\b/i.test(q) && BOOK_VERB.test(q)) return "task";
  if (REMIND.test(q)) return "task";
  if (STARTS_WITH_CALL.test(q)) return "task";
  // "Ramesh ko kal call karna hai" / "call karne ka task".
  if (/\bcall\s+(karna|karne|karo|kar\s+lena)\b/i.test(q)) return "task";
  return null;
}

// ── Dates and times, in India time ────────────────────────────────────────

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const WEEKDAYS: Array<[RegExp, number]> = [
  [/\b(sun(day)?|ravivar|itwar)\b/i, 0],
  [/\b(mon(day)?|somvar|somwar)\b/i, 1],
  [/\b(tue(s(day)?)?|mangalvar|mangalwar)\b/i, 2],
  [/\b(wed(nesday)?|budhvar|budhwar)\b/i, 3],
  [/\b(thu(rs(day)?)?|guruvar|guruwar)\b/i, 4],
  [/\b(fri(day)?|shukravar|shukrawar)\b/i, 5],
  [/\b(sat(urday)?|shanivar|shaniwar)\b/i, 6],
];

/** Today's date in India as yyyy-mm-dd. */
export function istToday(now: Date = new Date()): string {
  return now.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

function addDays(ymd: string, n: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function weekdayOf(ymd: string): number {
  return new Date(`${ymd}T00:00:00Z`).getUTCDay();
}
const pad = (n: number) => String(n).padStart(2, "0");

export type When = { date: string | null; time: string | null };

/**
 * The day and time an instruction names, in India time. `date` is yyyy-mm-dd,
 * `time` HH:mm; either is null when the text does not say. "kal" is read as
 * tomorrow — an instruction is about the future.
 */
export function parseWhen(raw: string, now: Date = new Date()): When {
  let q = ` ${raw.toLowerCase()} `;
  const today = istToday(now);
  let date: string | null = null;

  const take = (re: RegExp) => {
    const m = q.match(re);
    if (m) q = q.replace(m[0], " ");
    return m;
  };

  let m: RegExpMatchArray | null;
  if ((m = take(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(?:\s+(\d{4}))?\b/))) {
    date = explicitDate(Number(m[1]), MONTHS.indexOf(m[2]) + 1, m[3] ? Number(m[3]) : null, today);
  } else if ((m = take(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?\b/))) {
    date = explicitDate(Number(m[2]), MONTHS.indexOf(m[1]) + 1, m[3] ? Number(m[3]) : null, today);
  } else if ((m = take(/\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\b/))) {
    const y = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : null;
    date = explicitDate(Number(m[1]), Number(m[2]), y, today);
  } else if (take(/\b(day\s+after\s+tomorrow|parso|parson|parsoon)\b/)) {
    date = addDays(today, 2);
  } else if (take(/\b(tomorrow|tmrw|tmr|kal)\b/)) {
    date = addDays(today, 1);
  } else if (take(/\b(today|tonight|aaj|abhi)\b/)) {
    date = today;
  } else if ((m = take(/\bin\s+(\d{1,2})\s+days?\b/) ?? take(/\b(\d{1,2})\s+din\s+(me|mein|main|baad)\b/))) {
    date = addDays(today, Number(m[1]));
  } else if (take(/\b(next\s+week|agle\s+hafte|agle\s+week)\b/)) {
    const wd = weekdayOf(today);
    date = addDays(today, ((8 - wd) % 7) || 7); // next Monday
  } else {
    for (const [re, wd] of WEEKDAYS) {
      if (take(re)) {
        const diff = (wd - weekdayOf(today) + 7) % 7;
        date = addDays(today, diff || 7);
        break;
      }
    }
  }

  // Time — only when it is clearly a time: am/pm, a colon, "baje", or "at N".
  let time: string | null = null;
  const part = /\b(subah|morning)\b/.test(q) ? "am" : /\b(dopahar|afternoon|shaam|sham|evening|raat|night)\b/.test(q) ? "pm" : null;
  if ((m = q.match(/\b(\d{1,2})[:.](\d{2})\s*(am|pm|a\.m\.|p\.m\.)?/))) {
    time = clock(Number(m[1]), Number(m[2]), m[3]?.[0] === "p" ? "pm" : m[3]?.[0] === "a" ? "am" : part);
  } else if ((m = q.match(/\b(\d{1,2})\s*(am|pm|a\.m\.|p\.m\.)/))) {
    time = clock(Number(m[1]), 0, m[2][0] === "p" ? "pm" : "am");
  } else if ((m = q.match(/\b(\d{1,2})\s*(?:baje|bje)\b/)) ?? (m = q.match(/\bat\s+(\d{1,2})\b(?!\s*(?:days?|din|clients?|%))/))) {
    time = clock(Number(m[1]), 0, part);
  } else if (part) {
    time = /\b(subah|morning)\b/.test(q) ? "10:00" : /\b(dopahar|afternoon)\b/.test(q) ? "14:00" : "17:00";
  }
  return { date, time };
}

/** A bare hour: 8–11 is the morning, 12 noon, 1–7 the afternoon (office hours). */
function clock(h: number, min: number, part: "am" | "pm" | null): string | null {
  if (h > 23 || min > 59) return null;
  let hour = h;
  if (part === "pm" && h < 12) hour = h + 12;
  else if (part === "am" && h === 12) hour = 0;
  else if (!part && h >= 1 && h <= 7) hour = h + 12;
  return `${pad(hour)}:${pad(min)}`;
}

function explicitDate(d: number, mo: number, y: number | null, today: string): string | null {
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const year = y ?? Number(today.slice(0, 4));
  let ymd = `${year}-${pad(mo)}-${pad(d)}`;
  if (new Date(`${ymd}T00:00:00Z`).getUTCDate() !== d) return null; // 31 Feb
  if (!y && ymd < today) ymd = `${year + 1}-${pad(mo)}-${pad(d)}`;
  return ymd;
}

/** yyyy-mm-dd + HH:mm in India time → the local value the form fields use. */
export function localDateTime(w: When, fallback: { addDays: number; time: string }, now: Date = new Date()): string {
  const date = w.date ?? addDays(istToday(now), fallback.addDays);
  return `${date}T${w.time ?? fallback.time}`;
}

/** "yyyy-mm-ddTHH:mm" in India time → an ISO instant. */
export function istToIso(local: string): string {
  return new Date(`${local.length === 16 ? local + ":00" : local}+05:30`).toISOString();
}

// ── The rest of a task or meeting ─────────────────────────────────────────

export function parsePriority(q: string): "normal" | "high" | "urgent" {
  if (/\b(urgent|asap|turant|immediately|jaldi\s+se)\b/i.test(q)) return "urgent";
  if (/\b(high\s+priority|important|zaroori|jaruri)\b/i.test(q)) return "high";
  return "normal";
}

const MONTH_WORD = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?";
const WHEN_WORDS = new RegExp(
  [
    `\\b(?:on\\s+)?\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH_WORD}(?:\\s+\\d{4})?`,
    `\\b(?:on\\s+)?${MONTH_WORD}\\s+\\d{1,2}(?:st|nd|rd|th)?`,
    "\\b(?:on\\s+)?\\d{1,2}[/-]\\d{1,2}(?:[/-]\\d{2,4})?",
    "\\b(?:today|tomorrow|tonight|day after tomorrow|next week|kal|aaj|parso)\\b",
    "\\b(?:at\\s+)?\\d{1,2}(?::\\d{2})?\\s*(?:am|pm|baje)\\b",
    "\\bat\\s+\\d{1,2}(?::\\d{2})?\\b",
    "\\b(?:on\\s+|next\\s+)?(?:mon|tues|wednes|thurs|fri|satur|sun)day\\b",
    "\\bin\\s+\\d+\\s+days?\\b",
  ].join("|"),
  "gi",
);

/**
 * What the user asked to be done, in their words: "remind me to send the CAS
 * statement to Geeta on 20 Dec, assign to Rajesh" → "Send the CAS statement".
 * The day, the client's name and the assignment are on the card already.
 */
export function actionPhrase(q: string, clientName: string | null): string | null {
  const m = q.match(/\b(?:remind\s+me\s+to|remind\s+me\s+about|task\s+to|reminder\s+to|to-?do\s*:?\s*|follow[\s-]?up\s+(?:on|about))\s+(.+)$/i);
  if (!m) return null;
  let phrase = m[1].split(/[,;]|\s+(?:and\s+)?assign(?:ed)?\b/i)[0].replace(WHEN_WORDS, " ");
  if (clientName) {
    for (const w of clientName.split(/[^A-Za-z]+/).filter((x) => x.length >= 2)) phrase = phrase.replace(new RegExp(`\\b${w}\\b`, "gi"), " ");
  }
  phrase = phrase.replace(/\s+/g, " ").trim();
  for (let i = 0; i < 3; i++) phrase = phrase.replace(/\s+(?:to|for|with|of|from|on|at|by|ko|ka|ki|ke|se)$/i, "").trim();
  phrase = phrase.replace(/[.!?]+$/, "").trim();
  if (phrase.length < 3) return null;
  return (phrase[0].toUpperCase() + phrase.slice(1)).slice(0, 200);
}

/** A short task title from what the instruction is about. */
export function taskTitle(q: string, clientName: string | null): string {
  const s = q.toLowerCase();
  const who = clientName ? ` — ${clientName}` : "";
  if (/\bkyc\b/.test(s)) return `KYC follow-up${who}`;
  if (/\bnomin(ee|ation)\b/.test(s)) return `Nominee update${who}`;
  if (/\b(renewal|premium)\b/.test(s)) return `Renewal follow-up${who}`;
  if (/\bsip\b/.test(s)) return `SIP follow-up${who}`;
  if (/\b(birthday|janamdin)\b/.test(s)) return `Birthday wishes${who}`;
  const phrase = actionPhrase(q, clientName);
  if (phrase && !/^(call|phone|ring|follow[\s-]?up)\b/i.test(phrase)) return `${phrase}${who}`.slice(0, 300);
  if (/\b(document|documents|docs|kagaz)\b/.test(s)) return `Collect documents${who}`;
  if (/\b(call|phone|ring|baat)\b/.test(s)) return clientName ? `Call ${clientName}` : "Call";
  return clientName ? `Follow up with ${clientName}` : "Follow up";
}

export function meetingType(q: string): string {
  const s = q.toLowerCase();
  if (/\bgoal/.test(s)) return "goal_review";
  if (/\bfamily\b/.test(s)) return "family_review";
  if (/\b(new\s+investment|lumpsum|lump\s+sum|invest)\b/.test(s)) return "new_investment_discussion";
  if (/\bcomplaint\b/.test(s)) return "complaint_discussion";
  if (/\b(review|portfolio)\b/.test(s)) return "portfolio_review";
  if (/\bvisit\b/.test(s)) return "follow_up_visit";
  if (/\bcall\b/.test(s)) return "follow_up_call";
  return "portfolio_review";
}

export function meetingMode(q: string): "office" | "client_place" | "online" | "phone" {
  const s = q.toLowerCase();
  if (/\b(online|zoom|google\s+meet|gmeet|teams|video)\b/.test(s)) return "online";
  if (/\b(phone|call)\b/.test(s)) return "phone";
  if (/\b(his|her|their|client'?s?)\s+(place|home|house|office)\b|\b(ghar|visit)\b/.test(s)) return "client_place";
  return "office";
}

export function meetingDuration(q: string): number {
  const s = q.toLowerCase();
  let m = s.match(/\b(\d{1,3})\s*(min|mins|minutes)\b/);
  if (m) return Math.min(Math.max(Number(m[1]), 10), 480);
  m = s.match(/\b(\d(?:\.\d)?)\s*(hours?|hrs?|ghante?)\b/);
  if (m) return Math.min(Math.round(Number(m[1]) * 60), 480);
  if (/\b(an?\s+hour|ek\s+ghanta)\b/.test(s)) return 60;
  return 30;
}

// ── Who it is for ─────────────────────────────────────────────────────────

/** Words that are never part of a client's name in an instruction. */
const STOP = new Set(
  (
    "a an the to for with and or of on in at by from about my our me us him her them his their this that these those " +
    "please pls plz can could will would you kindly " +
    "create add make set setup open raise log assign put schedule book fix arrange plan organise organize need needs " +
    "task tasks reminder reminders todo follow followup up meeting meetings review appointment appointments visit call calls phone ring " +
    "today tomorrow tonight day after next week month morning afternoon evening night am pm baje bje " +
    "monday tuesday wednesday thursday friday saturday sunday mon tue tues wed thu thurs fri sat sun " +
    "jan feb mar apr may jun jul aug sep oct nov dec january february march april june july august september october november december " +
    "client clients investor investors customer customers lead leads rm team " +
    "kyc sip sips nominee nomination document documents docs renewal premium portfolio goal family online office zoom video " +
    "urgent important high priority asap about regarding re " +
    "send share email mail whatsapp message sms statement statements cas report update check ask discuss collect renew confirm pay payment link form details birthday wishes " +
    "ko ka ki ke se me mein main ne hai he hain tha karo karna karne kar do de bana banao banado banaiye banana daal daalo dal " +
    "laga lagao lagado rakh rakho rakhdo set fix kal aaj parso subah dopahar shaam sham raat din baad ghar wala wali wale saath sath " +
    "mr mrs ms miss shri smt dr sir madam ji saheb sahab bhai ben"
  ).split(" "),
);

/** The words of an instruction that may be part of a person's name. */
export function nameWords(q: string, exclude: string[] = []): string[] {
  const ex = new Set(exclude.map((w) => w.toLowerCase()));
  return [
    ...new Set(
      q
        .toLowerCase()
        .replace(/['’]s\b/g, "")
        .split(/[^a-z]+/)
        .filter((w) => w.length >= 3 && !STOP.has(w) && !ex.has(w)),
    ),
  ];
}

/** "assign to Priya", "Priya ko assign karo", "for Priya to do" — the teammate's name words. */
export function assigneePhrase(q: string): string | null {
  const m =
    q.match(/\bassign(?:ed)?\s+(?:it\s+)?to\s+([a-z][a-z .]{1,40}?)(?=\s+(?:for|to|on|at|by|tomorrow|today|kal|aaj)\b|[,.]|$)/i) ??
    q.match(/\b([a-z][a-z.]{1,20}(?:\s+[a-z][a-z.]{1,20})?)\s+ko\s+(?:assign|de\s+do|dedo|sounp|soump)/i);
  return m ? m[1].trim() : null;
}

/** Bulk: "for all dormant clients", "top 10 clients", "sab KYC pending clients". */
export type BulkFilter = {
  dormant?: boolean;
  kycPending?: boolean;
  noNominee?: boolean;
  segment?: string;
  top?: number;
};

export function bulkFilter(q: string): BulkFilter | null {
  const s = q.toLowerCase();
  if (!/\b(clients?|investors?|customers?)\b/.test(s)) return null;
  const f: BulkFilter = {};
  const top = s.match(/\btop\s+(\d{1,2})\b/);
  if (top) f.top = Math.min(Number(top[1]), 50);
  if (/\b(dormant|inactive)\b/.test(s)) f.dormant = true;
  if (/\bkyc[\s-]*(pending|incomplete)|pending\s+kyc|kyc\s+not\s+(done|verified)\b/.test(s)) f.kycPending = true;
  if (/\b(no|without|missing)\s+nominees?\b|\bnominee\s+(missing|nahi|not)\b/.test(s)) f.noNominee = true;
  const seg = s.match(/\b(hni|affluent|retail|nri|corporate)\b/);
  if (seg) f.segment = ({ hni: "HNI", affluent: "Affluent", retail: "Retail", nri: "NRI", corporate: "Corporate" } as Record<string, string>)[seg[1]];
  const many = /\b(all|every|each|sab|sabhi|saare|sare|har)\b/.test(s) || f.top != null;
  const filtered = f.dormant || f.kycPending || f.noNominee || f.segment;
  if (!filtered && f.top == null) return null;
  if (!many && !filtered) return null;
  return f;
}
