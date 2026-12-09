/**
 * GET /api/academy/certificate/:trackKey — the caller's own AINA Academy
 * certificate for a track, as a PDF. 404 until the track is complete.
 */

import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { academyCertificates, tenants, users } from "@/db/schema";
import { requireSession } from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error-handler";
import { getTrack } from "@/lib/academy/catalog";
import { renderCertificate } from "@/lib/academy/certificate";

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ trackKey: string }> }) {
  try {
    const session = await requireSession();
    const { trackKey } = await params;
    const track = getTrack(trackKey);
    if (!track) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const data = await withTenant(session.tenantId, async (tx) => {
      const [cert] = await tx
        .select()
        .from(academyCertificates)
        .where(and(eq(academyCertificates.tenantId, session.tenantId), eq(academyCertificates.userId, session.userId), eq(academyCertificates.trackKey, trackKey)));
      if (!cert) return null;
      const [firm] = await tx.select({ name: tenants.displayName, arn: tenants.arn }).from(tenants).where(eq(tenants.id, session.tenantId));
      const [me] = await tx.select({ name: users.name }).from(users).where(eq(users.id, session.userId));
      return { cert, firm, me };
    });
    if (!data) return NextResponse.json({ error: "Finish every lesson in this track to get its certificate." }, { status: 404 });
    const bytes = await renderCertificate({
      firmName: data.firm?.name ?? "",
      firmArn: data.firm?.arn,
      personName: data.me?.name ?? session.name,
      trackTitle: track.title,
      lessons: track.lessons.length,
      scorePct: data.cert.scorePct,
      issuedAt: data.cert.issuedAt,
      code: data.cert.code,
    });
    return new NextResponse(Buffer.from(bytes), {
      headers: {
        "content-type": "application/pdf",
        "content-disposition": `attachment; filename="AINA-Academy-${track.key}.pdf"`,
        "cache-control": "private, no-store",
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
