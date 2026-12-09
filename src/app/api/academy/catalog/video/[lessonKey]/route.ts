/**
 * GET /api/academy/catalog/video/:lessonKey — the same short-lived link as
 * GET /api/academy/video/:lessonKey, answered as JSON ({ url }) instead of a
 * redirect, for the mobile app's native player.
 *
 * A native player cannot follow the redirect safely: it carries the app's
 * Bearer header onto the storage host (which rejects a second credential) or
 * drops every header on the way. Read-only; AINA's own training media, the same
 * for every firm, served to any signed-in user — the web route's rule.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error-handler";
import { getLessonByKey, videoKey } from "@/lib/academy/catalog";
import { presignedGetUrl } from "@/lib/storage/s3";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: Promise<{ lessonKey: string }> }) {
  try {
    await requireSession();
    const lessonKey = decodeURIComponent((await params).lessonKey);
    const found = getLessonByKey(lessonKey);
    const video = found?.lesson.video;
    if (!found || !video) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const url = await presignedGetUrl(videoKey(lessonKey, video.version), 3 * 3600);
    return NextResponse.json({ url: new URL(url, req.nextUrl.origin).toString(), seconds: video.seconds }, { headers: { "cache-control": "private, no-store" } });
  } catch (err) {
    return handleApiError(err);
  }
}
