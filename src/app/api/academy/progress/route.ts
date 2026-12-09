/**
 * POST /api/academy/progress — video watch heartbeat for an AINA Academy lesson.
 * Self-service: always the caller's own progress (session.userId), so no
 * capability applies — listed in scripts/check-require-cap.mjs.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error-handler";
import { getLessonByKey } from "@/lib/academy/catalog";
import { recordWatch } from "@/lib/academy/progress";

export const dynamic = "force-dynamic";

const Body = z.object({
  lessonKey: z.string().max(120),
  watchedSeconds: z.number().int().min(0).max(6 * 3600),
  position: z.number().int().min(0).max(6 * 3600),
  done: z.boolean().optional(),
});

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    const parse = Body.safeParse(await req.json().catch(() => ({})));
    if (!parse.success) return NextResponse.json({ error: "Bad request" }, { status: 400 });
    const b = parse.data;
    if (!getLessonByKey(b.lessonKey)) return NextResponse.json({ error: "Lesson not found" }, { status: 404 });
    await withTenant(session.tenantId, (tx) =>
      recordWatch(tx, session.tenantId, session.userId, b.lessonKey, { watchedSeconds: b.watchedSeconds, position: b.position, done: !!b.done })
    );
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
