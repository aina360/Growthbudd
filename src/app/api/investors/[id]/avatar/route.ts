import { assertInvestorAccess } from "@/lib/investors/access";
/**
 * GET /api/investors/[id]/avatar
 *
 * Serves the client's photo by redirecting to a short-lived presigned URL
 * (or the local-disk path in dev). Tenant-scoped. 404 when the client has no
 * avatar, so an <img onError> can fall back to initials.
 *
 * The mobile app gets the picture itself: it asks with its login in a header, and a
 * phone that carries that header on to the storage address is refused there.
 */

import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { investors } from "@/db/schema";
import { getObjectBytes, presignedGetUrl } from "@/lib/storage/s3";
import { handleApiError } from "@/lib/api/error-handler";

export const dynamic = "force-dynamic";

const sniffImageType = (b: Uint8Array) =>
  b[0] === 0x89 && b[1] === 0x50 ? "image/png" : b[0] === 0x47 && b[1] === 0x49 ? "image/gif" : b[0] === 0x52 && b[8] === 0x57 ? "image/webp" : "image/jpeg";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await requireSession();
    await assertInvestorAccess(session, (await params).id);
    const avatar = await withTenant(session.tenantId, async (tx) => {
      const [r] = await tx
        .select({ avatarUrl: investors.avatarUrl })
        .from(investors)
        .where(and(eq(investors.id, id), eq(investors.tenantId, session.tenantId)))
        .limit(1);
      return r?.avatarUrl ?? null;
    });
    if (!avatar) return new NextResponse(null, { status: 404 });

    const external = /^https?:\/\//i.test(avatar);
    if (session.mobile && !external) {
      const bytes = await getObjectBytes(avatar).catch(() => null);
      if (!bytes?.length) return new NextResponse(null, { status: 404 });
      return new NextResponse(new Uint8Array(bytes), {
        headers: { "Content-Type": sniffImageType(bytes), "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff" },
      });
    }

    const url = external ? avatar : await presignedGetUrl(avatar, 600, undefined, true);
    const target = url.startsWith("/") ? new URL(url, req.url).toString() : url;
    return NextResponse.redirect(target);
  } catch (err) {
    return handleApiError(err);
  }
}
