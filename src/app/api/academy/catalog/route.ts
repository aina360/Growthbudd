/**
 * GET /api/academy/catalog — AINA Academy for the mobile app: every track
 * (the caller's own marked `forYou`), each lesson's content as the web lesson
 * page shows it, and the caller's own progress and certificates.
 *
 * Read-only. Content comes from lib/academy/catalog (the same objects the web
 * pages render); quizzes go out through `publicQuiz`, so — as on the web — the
 * answers and explanations never leave the server before a submission
 * (POST /api/academy/quiz grades it). Progress is loadMyProgress for
 * session.userId inside withTenant; track figures are trackStats, and
 * "Continue" is the web Academy page's own pick.
 */

import { NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error-handler";
import { isForRoles, lessonKey, publicQuiz, TRACKS } from "@/lib/academy/catalog";
import { loadMyProgress, trackStats } from "@/lib/academy/progress";
import { PASS_PCT } from "@/lib/academy/types";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const session = await requireSession();
    const { byLesson, certificates } = await withTenant(session.tenantId, (tx) => loadMyProgress(tx, session.tenantId, session.userId));

    const stats = new Map(TRACKS.map((t) => [t.key, trackStats(t, byLesson)]));
    const forYou = TRACKS.filter((t) => isForRoles(t, session.roles));
    const others = TRACKS.filter((t) => !forYou.includes(t));
    // Continue: the first track you started and have not finished, else the first one for you (web Academy page).
    const resume =
      forYou.concat(others).find((t) => { const s = stats.get(t.key)!; return s.started && !s.done && s.next; }) ??
      forYou.find((t) => { const s = stats.get(t.key)!; return !s.done && s.next; });

    return NextResponse.json({
      passPct: PASS_PCT,
      resume: resume ? { trackKey: resume.key, lessonSlug: stats.get(resume.key)!.next!.slug, started: stats.get(resume.key)!.started } : null,
      tracks: forYou.concat(others).map((t) => {
        const s = stats.get(t.key)!;
        return {
          key: t.key,
          title: t.title,
          audience: t.audience,
          summary: t.summary,
          icon: t.icon,
          forYou: forYou.includes(t),
          upcoming: t.upcoming ?? [],
          stats: { total: s.total, passed: s.passed, started: s.started, done: s.done, nextSlug: s.next?.slug ?? null },
          lessons: t.lessons.map((l) => ({
            key: lessonKey(t, l),
            slug: l.slug,
            title: l.title,
            minutes: l.minutes,
            hook: l.hook,
            what: l.what,
            why: l.why,
            example: l.example,
            scenarios: l.scenarios,
            steps: l.steps,
            mistakes: l.mistakes,
            openIn: l.openIn ?? null,
            terms: l.terms ?? [],
            video: l.video ?? null,
            quiz: publicQuiz(l.quiz),
          })),
        };
      }),
      progress: Object.fromEntries(byLesson),
      certificates: [...certificates.values()].map((c) => ({ trackKey: c.trackKey, code: c.code, scorePct: c.scorePct, issuedAt: new Date(c.issuedAt).toISOString() })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
