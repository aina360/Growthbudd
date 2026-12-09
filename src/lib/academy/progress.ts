/**
 * Reading and writing a person's Academy progress. Always called inside
 * withTenant, always for the SESSION user — nobody writes another's progress.
 */

import { randomBytes } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { academyCertificates, academyProgress } from "@/db/schema";
import { lessonKey, TRACKS } from "./catalog";
import { PASS_PCT, type Track } from "./types";

type Tx = any;

export type LessonProgress = {
  watchedSeconds: number;
  videoPosition: number;
  videoDone: boolean;
  quizAttempts: number;
  quizBestPct: number | null;
  passed: boolean;
};

export type Certificate = { trackKey: string; code: string; scorePct: number; issuedAt: Date };

export async function loadMyProgress(tx: Tx, tenantId: string, userId: string) {
  const rows = await tx
    .select()
    .from(academyProgress)
    .where(and(eq(academyProgress.tenantId, tenantId), eq(academyProgress.userId, userId)));
  const certs = await tx
    .select()
    .from(academyCertificates)
    .where(and(eq(academyCertificates.tenantId, tenantId), eq(academyCertificates.userId, userId)));
  const byLesson = new Map<string, LessonProgress>();
  for (const r of rows) {
    byLesson.set(r.lessonKey, {
      watchedSeconds: r.watchedSeconds,
      videoPosition: r.videoPosition,
      videoDone: !!r.videoDoneAt,
      quizAttempts: r.quizAttempts,
      quizBestPct: r.quizBestPct,
      passed: !!r.passedAt,
    });
  }
  const certificates = new Map<string, Certificate>(
    certs.map((c: any) => [c.trackKey, { trackKey: c.trackKey, code: c.code, scorePct: c.scorePct, issuedAt: c.issuedAt }])
  );
  return { byLesson, certificates };
}

export function trackStats(track: Track, byLesson: Map<string, LessonProgress>) {
  const total = track.lessons.length;
  const passed = track.lessons.filter((l) => byLesson.get(lessonKey(track, l))?.passed).length;
  const started = track.lessons.some((l) => byLesson.has(lessonKey(track, l)));
  const next = track.lessons.find((l) => !byLesson.get(lessonKey(track, l))?.passed) ?? null;
  return { total, passed, started, next, done: total > 0 && passed === total };
}

/** Video heartbeat: counters only ever grow. */
export async function recordWatch(
  tx: Tx,
  tenantId: string,
  userId: string,
  key: string,
  input: { watchedSeconds: number; position: number; done: boolean }
) {
  await tx
    .insert(academyProgress)
    .values({
      tenantId,
      userId,
      lessonKey: key,
      watchedSeconds: input.watchedSeconds,
      videoPosition: input.position,
      videoDoneAt: input.done ? new Date() : null,
    })
    .onConflictDoUpdate({
      target: [academyProgress.tenantId, academyProgress.userId, academyProgress.lessonKey],
      set: {
        watchedSeconds: sql`GREATEST(${academyProgress.watchedSeconds}, ${input.watchedSeconds})`,
        videoPosition: input.position,
        videoDoneAt: input.done ? sql`COALESCE(${academyProgress.videoDoneAt}, now())` : sql`${academyProgress.videoDoneAt}`,
        updatedAt: sql`now()`,
      },
    });
}

/** Record a graded attempt; issue the track certificate when this pass completes it. */
export async function recordQuiz(tx: Tx, tenantId: string, userId: string, track: Track, key: string, pct: number) {
  const passed = pct >= PASS_PCT;
  await tx
    .insert(academyProgress)
    .values({ tenantId, userId, lessonKey: key, quizAttempts: 1, quizBestPct: pct, passedAt: passed ? new Date() : null })
    .onConflictDoUpdate({
      target: [academyProgress.tenantId, academyProgress.userId, academyProgress.lessonKey],
      set: {
        quizAttempts: sql`${academyProgress.quizAttempts} + 1`,
        quizBestPct: sql`GREATEST(COALESCE(${academyProgress.quizBestPct}, 0), ${pct})`,
        passedAt: passed ? sql`COALESCE(${academyProgress.passedAt}, now())` : sql`${academyProgress.passedAt}`,
        updatedAt: sql`now()`,
      },
    });
  if (!passed) return { passed, certificate: null as Certificate | null };

  const { byLesson, certificates } = await loadMyProgress(tx, tenantId, userId);
  const stats = trackStats(track, byLesson);
  if (!stats.done || certificates.has(track.key)) return { passed, certificate: null };

  const scores = track.lessons.map((l) => byLesson.get(lessonKey(track, l))?.quizBestPct ?? 0);
  const scorePct = Math.round(scores.reduce((a, b) => a + b, 0) / scores.length);
  const code = `AA-${randomBytes(4).toString("hex").toUpperCase()}`;
  await tx
    .insert(academyCertificates)
    .values({ tenantId, userId, trackKey: track.key, code, scorePct })
    .onConflictDoNothing();
  return { passed, certificate: { trackKey: track.key, code, scorePct, issuedAt: new Date() } };
}

/** Firm-wide progress for the team report: one row per (user, track). */
export async function loadTeamProgress(tx: Tx, tenantId: string) {
  const rows = (await tx.execute(sql`
    SELECT u.id::text AS user_id, u.name, u.roles, u.branch_id::text AS branch_id,
           p.lesson_key, p.passed_at, p.quiz_best_pct, p.updated_at
      FROM users u
      LEFT JOIN academy_progress p ON p.user_id = u.id AND p.tenant_id = u.tenant_id
     WHERE u.tenant_id = ${tenantId}::uuid AND u.status = 'active' AND u.deleted_at IS NULL AND NOT ('investor' = ANY(COALESCE(u.roles, '{}')))
     ORDER BY u.name`)).rows as Array<{
    user_id: string; name: string; roles: string[] | null; branch_id: string | null;
    lesson_key: string | null; passed_at: Date | null; quiz_best_pct: number | null; updated_at: Date | null;
  }>;
  const certs = await tx.select().from(academyCertificates).where(eq(academyCertificates.tenantId, tenantId));
  const people = new Map<string, { userId: string; name: string; roles: string[]; branchId: string | null; passed: Set<string>; lastActive: Date | null }>();
  for (const r of rows) {
    let p = people.get(r.user_id);
    if (!p) {
      p = { userId: r.user_id, name: r.name, roles: r.roles ?? [], branchId: r.branch_id, passed: new Set(), lastActive: null };
      people.set(r.user_id, p);
    }
    if (r.lesson_key && r.passed_at) p.passed.add(r.lesson_key);
    if (r.updated_at && (!p.lastActive || new Date(r.updated_at) > p.lastActive)) p.lastActive = new Date(r.updated_at);
  }
  const certSet = new Set(certs.map((c: any) => `${c.userId}:${c.trackKey}`));
  return { people: [...people.values()], hasCert: (userId: string, trackKey: string) => certSet.has(`${userId}:${trackKey}`) };
}

export { TRACKS };
