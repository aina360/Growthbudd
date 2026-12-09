/**
 * GET /api/academy/video/:lessonKey[?captions=1] — a short-lived link to a
 * lesson's recorded video (or its captions). AINA's own training media, the
 * same for every firm, served to any signed-in user.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error-handler";
import { captionsKey, getLessonByKey, videoKey } from "@/lib/academy/catalog";
import { presignedGetUrl } from "@/lib/storage/s3";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: Promise<{ lessonKey: string }> }) {
  try {
    await requireSession();
    const lessonKey = decodeURIComponent((await params).lessonKey);
    const found = getLessonByKey(lessonKey);
    const video = found?.lesson.video;
    if (!found || !video) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const key = req.nextUrl.searchParams.get("captions") ? captionsKey(lessonKey, video.version) : videoKey(lessonKey, video.version);
    const url = await presignedGetUrl(key, 3 * 3600);
    return NextResponse.redirect(new URL(url, req.nextUrl.origin), { status: 302, headers: { "cache-control": "private, max-age=600" } });
  } catch (err) {
    return handleApiError(err);
  }
}
