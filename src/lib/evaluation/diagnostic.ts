/**
 * Evaluation → Diagnostic → Level 1: "Is your practice automatic, partial, or
 * still running on memory?" Twenty real scenarios from an MFD / RIA practice,
 * in three parts (client management, task management, business data).
 *
 * Pure data and maths: no React, no network. The screen, the PDF and the tests
 * all read this one file, so the wording and the scoring cannot drift apart.
 *
 * Scoring, written down here so it can be argued with: every option is worth 1 to 4
 * points (4 = a system does it, 1 = it depends on someone's memory). The options
 * are listed from worst to best in almost every question; a few have their own
 * points. "% automated" counts the points above the minimum, so all-worst answers
 * read 0% and all-best read 100%: (points - questions) / (3 x questions). The
 * sample result the firm sent (28/28, 25/28, 22/24 points, 92%) follows this.
 * Nothing is read from or saved to the CRM's data: answers stay in the browser.
 */

export type ParamKey = "cms" | "tms" | "bdes";

export type Param = {
  key: ParamKey;
  /** "01" on the title page. */
  no: string;
  name: string;
  /** The short names of the systems this part is about. */
  tags: string;
};

export const PARAMS: Param[] = [
  { key: "cms", no: "01", name: "Client Management System", tags: "LMS · CMS · RMS" },
  { key: "tms", no: "02", name: "Task Management System", tags: "DST · DBT · DJT · DPT · WPT" },
  { key: "bdes", no: "03", name: "Business Data Evaluation System", tags: "DWM" },
];

export type OptionPoints = [number, number, number, number];

export type DiagnosticQuestion = {
  /** 1 to 20, the order shown. */
  n: number;
  param: ParamKey;
  title: string;
  prompt: string;
  /** Four options, A to D. */
  options: [string, string, string, string];
  /** Points for A, B, C, D. */
  points: OptionPoints;
};

export const UP: OptionPoints = [1, 2, 3, 4];

type Draft = Omit<DiagnosticQuestion, "n" | "points"> & { points?: OptionPoints };

/** Number the drafts 1, 2, 3 … and give each its points (default 1 to 4, worst to best). Level 1 and Level 2 both use it. */
export function makeQuestions(drafts: Draft[]): DiagnosticQuestion[] {
  return drafts.map((d, i) => ({
    n: i + 1,
    param: d.param,
    title: d.title,
    prompt: d.prompt,
    options: d.options,
    points: d.points ?? UP,
  }));
}

const DRAFTS: Draft[] = [
  // ── 01 Client Management System ───────────────────────────────────────────
  {
    param: "cms",
    title: "The “Call Me Later” Blackhole",
    prompt: "You have a great first meeting with a prospect. At the end, they say, “This looks good, but let's connect after Diwali / next quarter.” What actually happens?",
    options: [
      "I rely on my memory to call them in 3 months (and often forget).",
      "I write it in my diary, but the page gets lost.",
      "I set a Google Calendar reminder, but ignore it when it pops up during a busy day.",
      "The prospect enters my LMS automated drip sequence and flags me exactly when to call them back.",
    ],
  },
  {
    param: "cms",
    title: "The “Where is the Data?” Panic",
    prompt: "A client's CA calls you urgently asking for the client's family KYC status, exact nominee mappings, and risk profile sheet. How long does it take your team to compile this?",
    options: [
      "Hours. We have to dig through WhatsApp, physical files, and 3 different portal logins.",
      "I have to call the client and ask them for half the documents again.",
      "It takes about 30 minutes to pull it from various Excel sheets.",
      "2 Minutes. Everything is mapped perfectly in our digital Client Information Form (CIF) inside the CMS.",
    ],
  },
  {
    param: "cms",
    title: "The First 30 Days",
    prompt: "A client just gave you a 1 Crore cheque. What is their experience with your firm over the next 30 days?",
    options: [
      "Complete silence until they get their CAS statement or call me asking “Hua kya?”",
      "I send them a WhatsApp thumbs-up when the units are allotted.",
      "My back-office sends a standard transaction confirmation email.",
      "They receive a structured Welcome Kit, a goal-mapping document, and a 30-day alignment call.",
    ],
  },
  {
    param: "cms",
    title: "The Reactive vs. Proactive Advisor",
    prompt: "Look at your calendar for the next two weeks. How are your client meetings scheduled?",
    options: [
      "100% Reactive: Clients are calling me because the market crashed or they need money.",
      "I only meet my top 10 AUM clients; the rest I ignore unless they complain.",
      "I try to meet everyone, but I have no fixed schedule.",
      "100% Proactive: My Annual Review Calendar (ARC) dictates exactly who I am meeting this week with a pre-planned agenda.",
    ],
  },
  {
    param: "cms",
    title: "The Market Crash Panic",
    prompt: "The Nifty drops 5% in three days due to global news. What does the communication look like in your office?",
    options: [
      "My phone rings non-stop. I spend 8 hours repeating the exact same “stay calm” speech to 30 different clients.",
      "I hide, don't pick up calls, and hope the market recovers next week.",
      "I forward a generic AMC article to my WhatsApp broadcast list.",
      "Absolute calm. Our CMS automatically triggers a pre-approved “market volatility” sequence, and clients trust the process.",
    ],
  },
  {
    param: "cms",
    title: "The Family Data Scavenger Hunt",
    prompt: "A client messages you: “Please start a 25k SIP for my wife and 10k for my minor daughter. Can we do it today?” What happens next?",
    options: [
      "I panic because I don't have their PAN/Aadhar handy, so I ask the client to WhatsApp them to me (again).",
      "I spend 45 minutes searching through old emails, Google Drive, and physical files to find their KYC details.",
      "I ask my operations executive to handle it, and it takes them half the day to compile the family tree.",
      "Done in 5 minutes. The CMS has a “Family Grouping” structure where every dependent's KYC and mandate is perfectly linked.",
    ],
  },
  {
    param: "cms",
    title: "The “Equal Treatment” Trap",
    prompt: "20% of your clients likely generate 80% of your revenue. Honestly, how is your service model structured?",
    options: [
      "Everyone gets the exact same service. A 5,000/month SIP client gets the same time as a 5 Crore AUM client.",
      "I try to give more time to my HNI clients, but the small clients complain louder and eat up my day.",
      "I just memorize who my top clients are and pick up their phone calls faster.",
      "Our CMS categorizes clients (A/B/C/D) and dictates strict Service Level Agreements — A-category clients get a VIP, automated experience.",
    ],
  },

  // ── 02 Task Management System ─────────────────────────────────────────────
  {
    param: "tms",
    title: "The “Bedtime Anxiety”",
    prompt: "It's 11:30 PM, you're lying in bed, and you suddenly remember a top client asked for a capital gains report that morning. What is your typical reaction?",
    options: [
      "Panic, wake up, and message my RM on WhatsApp so I don't forget.",
      "Write it down on a notepad next to my bed.",
      "Mentally repeat it to myself hoping I remember it at 9:00 AM tomorrow.",
      "I sleep peacefully because it was already logged into our system with a deadline.",
    ],
    // Hoping to remember is pure memory (1). A notepad is better (3); a midnight message at least reaches a person (2).
    points: [2, 3, 1, 4],
  },
  {
    param: "tms",
    title: "The WhatsApp Blackhole",
    prompt: "You're driving or in a deep client meeting. Another client sends a WhatsApp message requesting a nominee update. What usually happens to that request?",
    options: [
      "It gets buried under 50 other WhatsApp messages and I completely forget about it.",
      "I quickly forward it to my back-office staff with a “Pls do this” message.",
      "I leave it unread so the green dot reminds me to handle it later.",
      "It is immediately routed into a central “Task Godown” with an assigned owner.",
    ],
    // A forwarded message at least reaches a person; an unread dot is still only memory.
    points: [1, 3, 2, 4],
  },
  {
    param: "tms",
    title: "The “Highest Paid Clerk” Reality",
    prompt: "You sit down at your desk at 9:30 AM with a goal to call 5 HNI prospects today. What usually happens by 1:00 PM?",
    options: [
      "I get interrupted by my team 10 times to resolve basic operations and compliance issues, and the calls never happen.",
      "I get pulled into resolving a rejected transaction because my operations executive doesn't know what to do.",
      "I abandon the calls because I realize I need to manually prepare MIS reports for an afternoon client meeting.",
      "I make all 5 calls uninterrupted because my team is executing their daily tasks via task tracker without needing me.",
    ],
  },
  {
    param: "tms",
    title: "The Key Person Dependency",
    prompt: "If you drop your phone in a lake and take an unplanned 4-day vacation with zero connectivity, what happens to your MFD practice?",
    options: [
      "Complete chaos. The office stops breathing.",
      "Routine tasks happen, but big transactions or complex queries stall until I return.",
      "My team handles 100% of operations flawlessly without me.",
      "I would never do that; my clients refuse to speak to anyone except me.",
    ],
    // D is the heaviest dependency of all, so it scores just above chaos, not as the best answer.
    points: [1, 3, 4, 2],
  },
  {
    param: "tms",
    title: "The “Hua Kya?” Syndrome",
    prompt: "You asked your operations executive to resolve a rejected SIP mandate three days ago. How do you find out if the task is actually completed?",
    options: [
      "I have to physically ask them “Hua kya?” (Is it done yet?).",
      "I search through our office WhatsApp group to find an update.",
      "The client calls me complaining that the mandate is still pending.",
      "I check my digital dashboard which tracks turnaround time (TAT) automatically.",
    ],
    // Hearing it from an angry client is the worst way to find out.
    points: [2, 3, 1, 4],
  },
  {
    param: "tms",
    title: "The Priority Clash",
    prompt: "A client urgently needs a 20 Lakh redemption for a medical emergency, but your RM is currently busy filling out 15 routine KYC forms. What happens?",
    options: [
      "The RM finishes the KYC forms first because they started them already, delaying the redemption.",
      "The RM panics, stops the KYC work, and scrambles to do the redemption, losing track of where they left off.",
      "I have to step in and manually execute the redemption myself.",
      "The redemption is instantly routed via the “SOS/Emergency” channel in the task tracker, overriding all routine tasks.",
    ],
  },
  {
    param: "tms",
    title: "The “Who is to Blame?” Game",
    prompt: "A client's STP registration gets rejected due to a signature mismatch, and the client finds out a month later. What happens internally?",
    options: [
      "Everyone points fingers. Nobody remembers who processed the form.",
      "I take the blame to protect the team, but internally I am furious.",
      "We argue about it, but nothing changes.",
      "We check the task log, instantly see who executed the task and when, identify the process gap, and update the SOP.",
    ],
  },

  // ── 03 Business Data Evaluation System ────────────────────────────────────
  {
    param: "bdes",
    title: "The Pulse Check",
    prompt: "How do you know if yesterday was a truly productive day for your business?",
    options: [
      "Based on how tired I felt when I left the office.",
      "If no clients called to complain or yell at us.",
      "If we logged a big lumpsum transaction or a large SIP.",
      "By looking at a hard data report published by my team every evening.",
    ],
  },
  {
    param: "bdes",
    title: "The Sick-Day Blind Spot",
    prompt: "A key relationship manager calls in sick at 5:30 PM. How do you find out exactly what business metrics or meetings occurred on their desk today?",
    options: [
      "I have to wait until they return and ask them face-to-face.",
      "I scroll through our corporate WhatsApp groups trying to piece it together.",
      "I look through their personal diary or notepad on their desk.",
      "I open our automated Daily Progress Tracker (DPT) dashboard.",
    ],
  },
  {
    param: "bdes",
    title: "The Weekly Review Tone",
    prompt: "When you conduct weekly team reviews, what does the conversation mostly consist of?",
    options: [
      "Blame games regarding why certain operations tasks got delayed.",
      "Vague statements like “We are following up with that client, sir.”",
      "A chaotic run-through of random pending items from a notebook.",
      "An objective, stage-by-stage check of the pipeline.",
    ],
  },
  {
    param: "bdes",
    title: "The “Hero RM” Trap",
    prompt: "When a Relationship Manager achieves an extraordinary breakthrough (e.g. closing a massive HNI client with a unique approach), what happens to that success strategy?",
    options: [
      "We celebrate with incentives, but the exact strategy stays inside that RM's head — if they leave, it leaves with them.",
      "The successful RM keeps the secret recipe to themselves to maintain their personal edge.",
      "We tell other team members to just verbally “copy what they did,” but nobody actually executes it.",
      "It is documented weekly under “Breakthroughs” in our WPT and instantly converted into a standard office blueprint.",
    ],
  },
  {
    param: "bdes",
    title: "The Plan vs. Actual Gap",
    prompt: "How do you compare your team's actual performance against the initial monthly plan/targets set at the beginning of the year?",
    options: [
      "We don't set formal targets; we just try to do our best.",
      "We compare this month's revenue to last month's revenue only.",
      "We talk about goals verbally, but don't track the actual variance.",
      "Our MIS features side-by-side “Plan vs. Actual” columns for every single vertical.",
    ],
  },
  {
    param: "bdes",
    title: "The SIP Health Check",
    prompt: "How do you track the volume of your “Live SIPs” versus missed or rejected SIP mandates each month?",
    options: [
      "We assume all registered SIPs go through successfully.",
      "We only notice when an individual client complains about an un-debited account.",
      "We check the absolute total AUM and hope it keeps moving up.",
      "We run a dedicated monthly SIP Reconciliation block (Live, Step-Up, Ceased).",
    ],
  },
];

export const QUESTIONS: DiagnosticQuestion[] = makeQuestions(DRAFTS);

export const TOTAL_QUESTIONS = QUESTIONS.length;

export const OPTION_LETTERS = ["A", "B", "C", "D"] as const;

/** The questions of one part. Every function below takes the question list too, Level 1's by default. */
export const questionsOf = (param: ParamKey, qs: DiagnosticQuestion[] = QUESTIONS) => qs.filter((q) => q.param === param);

/** "1 of 7" position of a question inside its own part. */
export function positionInParam(q: DiagnosticQuestion, qs: DiagnosticQuestion[] = QUESTIONS): { at: number; of: number } {
  const same = questionsOf(q.param, qs);
  return { at: same.findIndex((x) => x.n === q.n) + 1, of: same.length };
}

// ── Scoring ──────────────────────────────────────────────────────────────────

export type Band = "automatic" | "partial" | "memory";

/** The tag shown beside a score. */
export const BAND_LABEL: Record<Band, string> = {
  automatic: "Fully automated",
  partial: "Partly automated",
  memory: "Running on memory",
};

/** The result's headline, in plain words. */
export const BAND_HEADLINE: Record<Band, string> = {
  automatic: "The system is doing the remembering.",
  partial: "Part system, part memory.",
  memory: "You are the system right now.",
};

/** Two sentences under the headline. */
export const BAND_LINE: Record<Band, string> = {
  automatic: "Across most scenarios, a system, not a person, catches the follow-up, flags the task or brings up the number. That is what lets the practice grow past you.",
  partial: "Some follow-ups, tasks and numbers are caught by a system. Others still wait for a person to remember. Those are the ones that slip on a busy day.",
  memory: "Most follow-ups, tasks and numbers depend on someone remembering them. It works while you are there and breaks when you are not.",
};

/** One line under the score. */
export const BAND_TAGLINE: Record<Band, string> = {
  automatic: "The system runs the practice. You run the relationships.",
  partial: "Part of the practice runs itself. The rest still needs you to remember.",
  memory: "People are carrying what a system should carry.",
};

/** 75 and above is automatic, 40 to 74 partial, below 40 running on memory. */
export const BAND_CUTS = { automatic: 75, partial: 40 } as const;

export function bandOf(pct: number): Band {
  if (pct >= BAND_CUTS.automatic) return "automatic";
  if (pct >= BAND_CUTS.partial) return "partial";
  return "memory";
}

/** One answer per question, as the option index 0 to 3, or null if not answered yet. */
export type Answers = (number | null)[];

export const blankAnswers = (qs: DiagnosticQuestion[] = QUESTIONS): Answers => qs.map(() => null);

/** Keep only a well-formed list (from storage): right length, each a 0 to 3 or null. */
export function cleanAnswers(raw: unknown, qs: DiagnosticQuestion[] = QUESTIONS): Answers {
  const out = blankAnswers(qs);
  if (!Array.isArray(raw)) return out;
  for (let i = 0; i < out.length; i++) {
    const v = raw[i];
    out[i] = typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 3 ? v : null;
  }
  return out;
}

export const answeredCount = (a: Answers) => a.filter((v) => v !== null).length;

export type ParamScore = {
  param: Param;
  /** Points scored, 1 to 4 a question. */
  points: number;
  /** The most the part can give: 4 a question. */
  max: number;
  /** "% automated", 0 to 100, whole number. */
  pct: number;
  band: Band;
  answered: number;
  total: number;
};

export type WeakSpot = { q: DiagnosticQuestion; chosen: number; param: Param };

export type DiagnosticResult = {
  points: number;
  max: number;
  pct: number;
  band: Band;
  answered: number;
  total: number;
  complete: boolean;
  byParam: ParamScore[];
  /** Questions answered A or B (1 or 2 points): where the work still depends on people. */
  weakSpots: WeakSpot[];
  /** The same, grouped by part, parts with none left out. */
  weakByParam: { param: Param; spots: WeakSpot[] }[];
};

export function scoreDiagnostic(answers: Answers, qs: DiagnosticQuestion[] = QUESTIONS): DiagnosticResult {
  const a = cleanAnswers(answers, qs);
  // Points above the minimum of 1 a question, over the 3 a question can add. Unanswered adds nothing.
  const pctOf = (above: number, total: number) => (total > 0 ? Math.round((above / (3 * total)) * 100) : 0);

  let aboveAll = 0;
  const byParam: ParamScore[] = PARAMS.map((param) => {
    const own = questionsOf(param.key, qs);
    let points = 0;
    let above = 0;
    let answered = 0;
    for (const q of own) {
      const v = a[q.n - 1];
      if (v === null) continue;
      answered++;
      points += q.points[v];
      above += q.points[v] - 1;
    }
    aboveAll += above;
    const p = pctOf(above, own.length);
    return { param, points, max: own.length * 4, pct: p, band: bandOf(p), answered, total: own.length };
  });

  const points = byParam.reduce((s, p) => s + p.points, 0);
  const max = byParam.reduce((s, p) => s + p.max, 0);
  const answered = byParam.reduce((s, p) => s + p.answered, 0);
  const overall = pctOf(aboveAll, qs.length);

  const weakSpots: WeakSpot[] = qs.flatMap((q) => {
    const v = a[q.n - 1];
    return v !== null && q.points[v] <= 2 ? [{ q, chosen: v, param: PARAMS.find((p) => p.key === q.param)! }] : [];
  });
  const weakByParam = PARAMS.map((param) => ({ param, spots: weakSpots.filter((w) => w.q.param === param.key) })).filter((g) => g.spots.length > 0);

  return {
    points, max, pct: overall, band: bandOf(overall),
    answered, total: qs.length, complete: answered === qs.length,
    byParam, weakSpots, weakByParam,
  };
}
