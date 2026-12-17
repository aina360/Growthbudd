import { handleApiError } from "@/lib/api/error-handler";
/**
 * Zoho attachments → Aina (We Care, 2026-12-17). Only for a firm with the
 * "Zoho CRM import" flag, and someone who may edit every client.
 *
 *   GET  — the copy's progress.
 *   POST { action: "preview" | "start" | "pause" | "rescan" | "retry", dailyLimit? }
 *        preview finds where every file goes and copies nothing; start copies;
 *        rescan looks for files added in Zoho since; retry re-queues failures.
 * The work happens in the background worker (workers/zoho-attachments.ts).
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { assertActiveLicense } from "@/lib/auth/license";
import { require as requireCap } from "@/lib/auth/rbac";
import { recordAudit, clientMetaFromHeaders } from "@/lib/audit";
import { assertZohoImport } from "@/lib/imports/zoho/access";
import { getZohoConnection } from "@/lib/integrations/zoho/credentials";
import { attachmentStatus, setAttachmentJob } from "@/lib/imports/zoho/attachments/engine";

export const dynamic = "force-dynamic";

const Body = z.object({
  action: z.enum(["preview", "start", "pause", "rescan", "retry"]),
  dailyLimit: z.number().int().min(1000).max(200_000).optional(),
});

export async function GET() {
  try {
    const session = await requireSession();
    await assertZohoImport(session, "contacts");
    requireCap(session.roles, "investor.edit.all", session.permissions);
    return NextResponse.json(await attachmentStatus(session.tenantId));
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    await assertZohoImport(session, "contacts");
    requireCap(session.roles, "investor.edit.all", session.permissions);
    await assertActiveLicense(session.tenantId, session.roles);
    const parsed = Body.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return NextResponse.json({ error: "Unknown action" }, { status: 400 });
    const { action, dailyLimit } = parsed.data;
    if (action !== "pause") {
      const conn = await withTenant(session.tenantId, (tx) => getZohoConnection(tx, session.tenantId));
      if (!conn) return NextResponse.json({ error: "Connect Zoho CRM first (Settings → Integrations → Zoho CRM)." }, { status: 400 });
    }
    await setAttachmentJob(session.tenantId, session.userId, action, dailyLimit);
    await withTenant(session.tenantId, (tx) =>
      recordAudit(tx, {
        tenantId: session.tenantId,
        actorUserId: session.userId,
        action: `zoho.attachments.${action}`,
        entityType: "zoho_attachments",
        entityId: session.tenantId,
        after: { action, dailyLimit: dailyLimit ?? null },
        ...clientMetaFromHeaders(req.headers),
      })
    );
    return NextResponse.json(await attachmentStatus(session.tenantId));
  } catch (err) {
    return handleApiError(err);
  }
}
