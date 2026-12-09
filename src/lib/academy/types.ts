/**
 * AINA Academy content shapes. Every lesson has the same anatomy so a learner
 * always knows where to look: what it is → why it matters → a worked example →
 * "what do you do when…" scenarios → the steps → common mistakes → a quiz.
 *
 * Plain strings only. `**bold**` is the one inline mark the renderer knows.
 */

export type QuizQuestion = {
  q: string;
  options: string[];
  /** Index into `options`. Never sent to the browser before the answer is submitted. */
  answer: number;
  /** Shown after submitting — why the right answer is right. */
  why: string;
};

export type Scenario = { situation: string; action: string };

export type Lesson = {
  /** URL segment, unique inside its track. */
  slug: string;
  title: string;
  /** Reading + video, rounded. */
  minutes: number;
  /** One line on the track page: why take this lesson. */
  hook: string;
  what: string;
  why: string[];
  example: { title: string; body: string[] };
  scenarios: Scenario[];
  steps: string[];
  mistakes: { mistake: string; cost: string }[];
  /** The firm's suggestion — one best practice, also the video's closing tip. */
  tip?: string;
  openIn?: { href: string; label: string };
  quiz: QuizQuestion[];
  /** Key terms the lesson uses, explained for a newcomer (content/key-terms.ts). */
  terms?: { term: string; meaning: string }[];
  /** Set once the video is recorded and uploaded to academy/<key>/v<version>.mp4. */
  video?: { version: number; seconds: number };
};

export type Track = {
  key: string;
  title: string;
  /** Who it is for, as shown on the card. */
  audience: string;
  /** Roles that see this track under "For you". Empty = everyone. */
  roles: string[];
  summary: string;
  /** lucide icon name, resolved by the page. */
  icon: "Compass" | "TrendingUp" | "LayoutGrid" | "Settings" | "Handshake" | "Cog" | "Building2" | "Shield" | "ShieldCheck";
  lessons: Lesson[];
  /** Lesson titles still being written — shown, not openable. */
  upcoming?: string[];
};

/** Pass mark for every quiz, in percent. */
export const PASS_PCT = 70;
