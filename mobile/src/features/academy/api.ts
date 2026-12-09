/**
 * AINA Academy — role-based training, the web's /dashboard/academy.
 *
 *  GET  /api/academy/catalog                    tracks (yours marked), lesson content as the
 *                                               web lesson page shows it, your progress and
 *                                               certificates, and where to continue
 *  GET  /api/academy/catalog/video/:lessonKey   { url } — a short-lived link to the lesson video
 *  POST /api/academy/progress                   video heartbeat (counters only grow)
 *  POST /api/academy/quiz                       graded on the server; the app never holds answers
 *  GET  /api/academy/certificate/:trackKey      the PDF, once every quiz in the track is passed
 *
 * The content is served, not copied into the app: a quiz's answers must not
 * reach the phone before the person submits, and lessons change without an
 * app release.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../api/client";
import { downloadAndShare } from "../../lib/download";

export const ACADEMY_KEY = ["academy"] as const;

export interface LessonDto {
  /** `<track>.<slug>` — what progress rows point at. */
  key: string;
  slug: string;
  title: string;
  minutes: number;
  hook: string;
  what: string;
  why: string[];
  example: { title: string; body: string[] };
  scenarios: { situation: string; action: string }[];
  steps: string[];
  mistakes: { mistake: string; cost: string }[];
  openIn: { href: string; label: string } | null;
  terms: { term: string; meaning: string }[];
  video: { version: number; seconds: number } | null;
  quiz: { q: string; options: string[] }[];
}

export type TrackIconName = "Compass" | "TrendingUp" | "LayoutGrid" | "Settings" | "Handshake" | "Cog" | "Building2" | "Shield" | "ShieldCheck";

export interface TrackDto {
  key: string;
  title: string;
  audience: string;
  summary: string;
  icon: TrackIconName;
  forYou: boolean;
  upcoming: string[];
  stats: { total: number; passed: number; started: boolean; done: boolean; nextSlug: string | null };
  lessons: LessonDto[];
}

export interface LessonProgress {
  watchedSeconds: number;
  videoPosition: number;
  videoDone: boolean;
  quizAttempts: number;
  quizBestPct: number | null;
  passed: boolean;
}

export interface Certificate { trackKey: string; code: string; scorePct: number; issuedAt: string }

export interface AcademyCatalog {
  passPct: number;
  resume: { trackKey: string; lessonSlug: string; started: boolean } | null;
  tracks: TrackDto[];
  progress: Record<string, LessonProgress>;
  certificates: Certificate[];
}

export interface QuizResult {
  pct: number;
  passed: boolean;
  passPct: number;
  results: { chosen: number | null; answer: number; correct: boolean; why: string }[];
  certificate: { trackKey: string; code: string; scorePct: number } | null;
}

// ── Normalising: the screens read every list without guarding ──
const o = (v: unknown): Record<string, any> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, any>) : {});
const objs = (v: unknown): Record<string, any>[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object") : []);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const s = (v: unknown, d = ""): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : d);
const n = (v: unknown, d = 0): number => { const x = typeof v === "number" ? v : Number(v); return Number.isFinite(x) ? x : d; };

function normalizeLesson(l: Record<string, any>): LessonDto {
  const ex = o(l.example);
  const video = l.video && typeof l.video === "object" ? o(l.video) : null;
  const openIn = l.openIn && typeof l.openIn === "object" && typeof l.openIn.href === "string" ? { href: l.openIn.href, label: s(l.openIn.label, "Open") } : null;
  return {
    ...l,
    key: s(l.key), slug: s(l.slug), title: s(l.title, "Lesson"), minutes: n(l.minutes), hook: s(l.hook), what: s(l.what),
    why: strs(l.why),
    example: { title: s(ex.title), body: strs(ex.body) },
    scenarios: objs(l.scenarios).map((x) => ({ situation: s(x.situation), action: s(x.action) })),
    steps: strs(l.steps),
    mistakes: objs(l.mistakes).map((x) => ({ mistake: s(x.mistake), cost: s(x.cost) })),
    openIn,
    terms: objs(l.terms).map((x) => ({ term: s(x.term), meaning: s(x.meaning) })),
    video: video ? { version: n(video.version), seconds: n(video.seconds) } : null,
    quiz: objs(l.quiz).map((q) => ({ q: s(q.q), options: strs(q.options) })),
  };
}

export function normalizeCatalog(raw: unknown): AcademyCatalog {
  const r = o(raw);
  const resume = r.resume && typeof r.resume === "object" && typeof r.resume.trackKey === "string" && typeof r.resume.lessonSlug === "string"
    ? { trackKey: r.resume.trackKey, lessonSlug: r.resume.lessonSlug, started: r.resume.started === true } : null;
  const progress: Record<string, LessonProgress> = {};
  for (const [k, v] of Object.entries(o(r.progress))) {
    const p = o(v);
    progress[k] = {
      watchedSeconds: n(p.watchedSeconds), videoPosition: n(p.videoPosition), videoDone: p.videoDone === true,
      quizAttempts: n(p.quizAttempts), quizBestPct: p.quizBestPct == null ? null : n(p.quizBestPct), passed: p.passed === true,
    };
  }
  return {
    passPct: n(r.passPct, 70),
    resume,
    tracks: objs(r.tracks).filter((t) => typeof t.key === "string").map((t) => {
      const st = o(t.stats);
      return {
        ...t,
        key: t.key, title: s(t.title, "Track"), audience: s(t.audience), summary: s(t.summary), icon: s(t.icon, "Compass") as TrackIconName,
        forYou: t.forYou === true, upcoming: strs(t.upcoming),
        stats: { total: n(st.total), passed: n(st.passed), started: st.started === true, done: st.done === true, nextSlug: typeof st.nextSlug === "string" ? st.nextSlug : null },
        lessons: objs(t.lessons).map(normalizeLesson),
      };
    }),
    progress,
    certificates: objs(r.certificates).filter((c) => typeof c.trackKey === "string").map((c) => ({ trackKey: c.trackKey, code: s(c.code), scorePct: n(c.scorePct), issuedAt: s(c.issuedAt) })),
  };
}

export function useAcademy() {
  return useQuery({
    queryKey: [...ACADEMY_KEY, "catalog"],
    queryFn: () => api.get<AcademyCatalog>("/api/academy/catalog"),
    select: normalizeCatalog,
    staleTime: 60_000,
  });
}

/** The signed link lasts 3 hours on the server; fetch a fresh one after an hour. */
export function useLessonVideoUrl(lessonKey: string, enabled: boolean) {
  return useQuery({
    queryKey: [...ACADEMY_KEY, "video", lessonKey],
    queryFn: () => api.get<{ url: string; seconds?: number }>(`/api/academy/catalog/video/${encodeURIComponent(lessonKey)}`),
    enabled,
    staleTime: 60 * 60_000,
    gcTime: 60 * 60_000,
  });
}

export function useSubmitQuiz() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (b: { lessonKey: string; answers: Array<number | null> }) => api.post<QuizResult>("/api/academy/quiz", b),
    onSuccess: () => qc.invalidateQueries({ queryKey: [...ACADEMY_KEY, "catalog"] }),
  });
}

/** Video heartbeat — best-effort; a lost beat only means a later one carries the count. */
export function recordWatch(lessonKey: string, watchedSeconds: number, position: number, done: boolean): Promise<void> {
  return api
    .post("/api/academy/progress", { lessonKey, watchedSeconds: Math.max(0, Math.round(watchedSeconds)), position: Math.max(0, Math.round(position)), done })
    .then(() => undefined)
    .catch(() => undefined);
}

export function downloadCertificate(trackKey: string): Promise<void> {
  return downloadAndShare(`/api/academy/certificate/${encodeURIComponent(trackKey)}`, `AINA-Academy-${trackKey}.pdf`);
}

export function findLesson(cat: AcademyCatalog | undefined, trackKey: string, slug: string) {
  const track = cat?.tracks?.find((t) => t.key === trackKey);
  const index = track ? track.lessons.findIndex((l) => l.slug === slug) : -1;
  if (!track || index < 0) return null;
  return { track, lesson: track.lessons[index], index, prev: track.lessons[index - 1] ?? null, next: track.lessons[index + 1] ?? null };
}

/** `**bold**` is the one inline mark lesson text carries (the web's `Rich`). */
export function richParts(text: string): Array<{ text: string; bold: boolean }> {
  return String(text)
    .split(/(\*\*[^*]+\*\*)/g)
    .filter((p) => p !== "")
    .map((p) => (p.startsWith("**") && p.endsWith("**") && p.length > 4 ? { text: p.slice(2, -2), bold: true } : { text: p, bold: false }));
}

/** Total minutes of a track's lessons (the track card's "35 min"). */
export const trackMinutes = (t: TrackDto) => (t.lessons ?? []).reduce((a, l) => a + (Number(l.minutes) || 0), 0);

/**
 * Seconds actually watched between two time updates: forward moves under 2 s
 * count (normal play); a seek, a jump back or a stall does not — the web
 * player's rule, so a scrub to the end is not "watched".
 */
export function watchedDelta(last: number, now: number): number {
  return now > last && now - last < 2 ? now - last : 0;
}
