/**
 * POST /api/academy/quiz — submit a lesson's quiz. Graded here (the browser
 * never sees the answers before submitting); passing the last lesson of a
 * track issues its certificate. Self-service: always the caller's own record,
 * so no capability applies — listed in scripts/check-require-cap.mjs.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error-handler";
import { getLessonByKey, gradeQuiz } from "@/lib/academy/catalog";
import { recordQuiz } from "@/lib/academy/progress";
import { PASS_PCT } from "@/lib/academy/types";

export const dynamic = "force-dynamic";

const Body = z.object({
  lessonKey: z.string().max(120),
  answers: z.array(z.number().int().min(0).max(9).nullable()).max(20),
});

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    const parse = Body.safeParse(await req.json().catch(() => ({})));
    if (!parse.success) return NextResponse.json({ error: "Bad request" }, { status: 400 });
    const found = getLessonByKey(parse.data.lessonKey);
    if (!found) return NextResponse.json({ error: "Lesson not found" }, { status: 404 });
    const { pct, results } = gradeQuiz(found.lesson.quiz, parse.data.answers);
    const outcome = await withTenant(session.tenantId, (tx) =>
      recordQuiz(tx, session.tenantId, session.userId, found.track, parse.data.lessonKey, pct)
    );
    return NextResponse.json({ pct, passed: pct >= PASS_PCT, passPct: PASS_PCT, results, certificate: outcome.certificate });
  } catch (err) {
    return handleApiError(err);
  }
}
