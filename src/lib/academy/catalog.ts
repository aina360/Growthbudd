/**
 * The AINA Academy catalog — every track, in the order the home page shows
 * them. Content is AINA's and identical for every firm; only progress is
 * stored per firm (academy_progress / academy_certificates).
 *
 * A lesson's stable key is `<track>.<slug>`: progress rows point at it, so
 * never rename a slug once it has shipped.
 */

import type { Lesson, QuizQuestion, Track } from "./types";
import { START_HERE } from "./content/start-here";
import { RUN_YOUR_BUSINESS } from "./content/run-your-business";
import { SALES_RM } from "./content/sales-rm";
import { OPERATIONS } from "./content/operations";
import { KEY_TERMS } from "./content/key-terms";

const soon = (t: Omit<Track, "lessons"> & { upcoming: string[] }): Track => ({ ...t, lessons: [] });

export const TRACKS: Track[] = [
  START_HERE,
  RUN_YOUR_BUSINESS,
  soon({
    key: "every-module", title: "Every module, and why it exists", audience: "Everyone", roles: [], icon: "LayoutGrid",
    summary: "One lesson per part of the CRM: what it is for, the problem it solves and who uses it.",
    upcoming: ["Home", "Work", "Clients", "Planning tools", "Business", "Insights", "Automation", "Compliance", "Team", "Data & Admin", "Practice"],
  }),
  soon({
    key: "owner-admin", title: "Owner / Admin: set up and control the CRM", audience: "Owners and admins", roles: ["owner"], icon: "Settings",
    summary: "Firm profile, team and permissions, RTA feeds, templates and consent, automations, targets, payroll and privacy.",
    upcoming: ["Firm profile, logo, ARN and email introduction", "Team, roles and permissions", "Data visibility by role", "RTA mailback setup and imports", "Scheme master and AMC empanelments", "Message templates and consent", "Automations", "Dashboards: create, share, set defaults", "Targets and incentives", "Payroll setup", "Privacy, retention and 2FA (DPDP)", "Audit log and billing"],
  }),
  SALES_RM,
  OPERATIONS,
  soon({
    key: "branch-head", title: "Branch Head", audience: "Branch heads", roles: ["branch_head"], icon: "Building2",
    summary: "Run a branch from one screen: its book, its people, its targets and its exceptions.",
    upcoming: ["The Branch Head dashboard", "Team review and one-on-ones", "Approvals and escalations", "Branch targets and phasing", "Branch reports"],
  }),
  soon({
    key: "insurance", title: "Insurance team", audience: "Insurance team", roles: ["insurance_team"], icon: "Shield",
    summary: "Policies, renewals, claims and commission — and finding the clients who are under-insured.",
    upcoming: ["Policies and the policy register", "Renewals", "Claims: the Claims dashboard and documents", "Commission", "Protection-Gap Radar"],
  }),
  soon({
    key: "compliance", title: "Compliance", audience: "Compliance officers", roles: ["compliance"], icon: "ShieldCheck",
    summary: "Staying audit-ready every day: DDQ, nominations, complaints, privacy, breaches and registrations.",
    upcoming: ["DDQ readiness", "Documents and the nomination tracker", "Complaints: register and website form", "Privacy requests (DPDP)", "Data breaches", "Consent and messaging rules", "Audit log", "Legal registrations and sub-distributors"],
  }),
];

export const lessonKey = (track: Track, lesson: Lesson) => `${track.key}.${lesson.slug}`;

// Every lesson opens with the key terms it uses.
for (const t of TRACKS) for (const l of t.lessons) l.terms ??= KEY_TERMS[lessonKey(t, l)]?.words;

export function getTrack(key: string): Track | undefined {
  return TRACKS.find((t) => t.key === key);
}

export function getLesson(trackKey: string, slug: string): { track: Track; lesson: Lesson; index: number } | undefined {
  const track = getTrack(trackKey);
  const index = track?.lessons.findIndex((l) => l.slug === slug) ?? -1;
  if (!track || index < 0) return undefined;
  return { track, lesson: track.lessons[index], index };
}

export function getLessonByKey(key: string) {
  const dot = key.indexOf(".");
  if (dot < 0) return undefined;
  return getLesson(key.slice(0, dot), key.slice(dot + 1));
}

/** Tracks with at least one lesson to take. */
export const openTracks = () => TRACKS.filter((t) => t.lessons.length > 0);

/** A track is "for you" when it names one of your roles, or names none (everyone). */
export function isForRoles(track: Track, roles: string[]): boolean {
  return track.roles.length === 0 || track.roles.some((r) => roles.includes(r));
}

/** The quiz as the browser may see it: no answers, no explanations. */
export type PublicQuestion = { q: string; options: string[] };
export const publicQuiz = (quiz: QuizQuestion[]): PublicQuestion[] => quiz.map(({ q, options }) => ({ q, options }));

export type GradedQuestion = { chosen: number | null; answer: number; correct: boolean; why: string };

/** Grade a submission. Missing answers count as wrong. */
export function gradeQuiz(quiz: QuizQuestion[], answers: Array<number | null>): { pct: number; results: GradedQuestion[] } {
  const results = quiz.map((question, i) => {
    const chosen = Number.isInteger(answers[i]) ? (answers[i] as number) : null;
    return { chosen, answer: question.answer, correct: chosen === question.answer, why: question.why };
  });
  const right = results.filter((r) => r.correct).length;
  return { pct: quiz.length ? Math.round((right / quiz.length) * 100) : 0, results };
}

/** Storage key for a lesson's recorded video and captions. */
export const videoKey = (key: string, version: number) => `academy/${key}/v${version}.mp4`;
export const captionsKey = (key: string, version: number) => `academy/${key}/v${version}.vtt`;

/** Every lesson key in the catalog (tests: keys must be unique). */
export const ALL_LESSON_KEYS = TRACKS.flatMap((t) => t.lessons.map((l) => lessonKey(t, l)));
