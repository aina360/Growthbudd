import { handleApiError } from "@/lib/api/error-handler";
/**
 * FinFreedom33's Zoho pull (2026-12-23). Reads Zoho through its API — GET only — into the read-only
 * copy (`zoho_records`). Owner only, firm with the "Zoho CRM import" and "pull through the API" flags.
 *
 *   GET  — progress per module, the day's Zoho call budget.
 *   POST { action: "start" | "pause", modules?, full?, dailyLimit? }
 * The work runs in the background worker (workers/zoho-pull.ts); this only sets the jobs.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { assertActiveLicense } from "@/lib/auth/license";
import { require as requireCap } from "@/lib/auth/rbac";
import { recordAudit, clientMetaFromHeaders } from "@/lib/audit";
import { assertFf33 } from "@/lib/imports/zoho/ff33/access";
import { PULL_JOB_MODULES, pausePull, pullStatus, startPull } from "@/lib/imports/zoho/ff33/engine";

export const dynamic = "force-dynamic";

const Body = z.object({
  action: z.enum(["start", "pause"]),
  modules: z.array(z.enum(PULL_JOB_MODULES)).optional(),
  full: z.boolean().optional(),
  dailyLimit: z.number().int().min(1000).max(200_000).optional(),
});

export async function GET() {
  try {
    const session = await requireSession();
    await assertFf33(session);
    requireCap(session.roles, "investor.edit.all", session.permissions);
    return NextResponse.json(await pullStatus(session.tenantId));
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    await assertFf33(session);
    requireCap(session.roles, "investor.edit.all", session.permissions);
    await assertActiveLicense(session.tenantId, session.roles);
    const parsed = Body.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return NextResponse.json({ error: "Unknown action" }, { status: 400 });
    const { action, modules, full, dailyLimit } = parsed.data;
    const all = modules?.length ? modules : [...PULL_JOB_MODULES];
    if (action === "start") {
      const status = await pullStatus(session.tenantId);
      if (!status.connected) return NextResponse.json({ error: "Connect Zoho CRM first (Settings → Integrations → Zoho CRM)." }, { status: 400 });
      await startPull(session.tenantId, all, { full, dailyLimit });
    } else {
      await pausePull(session.tenantId, modules?.length ? modules : undefined);
    }
    await withTenant(session.tenantId, (tx) =>
      recordAudit(tx, {
        tenantId: session.tenantId, actorUserId: session.userId, action: `zoho_ff33.pull_${action}`, entityType: "zoho_import", entityId: session.tenantId,
        after: { modules: modules ?? "all", full: !!full, dailyLimit: dailyLimit ?? null }, ...clientMetaFromHeaders(req.headers),
      })
    );
    return NextResponse.json(await pullStatus(session.tenantId));
  } catch (err) {
    return handleApiError(err);
  }
}
