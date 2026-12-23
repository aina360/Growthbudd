import { handleApiError } from "@/lib/api/error-handler";
/**
 * FinFreedom33's Zoho load (2026-12-23): a PREVIEW (nothing saved, rolled back) or the real load of one
 * module from the read-only copy into Aina. Owner only; the same code runs both. No Zoho call is made.
 *
 * It only QUEUES the job and answers at once: the zoho worker runs it (lib/imports/zoho/ff33/jobs.ts) and
 * keeps its progress, result or error, which the screen reads with GET — so a long run never holds a
 * request open (a 6,500-client preview outlasted the load balancer's timeout and answered 502).
 *   POST { module, dryRun, unmatchedToMe? } → 202 { job, alreadyActive }
 *   GET                                      → { jobs } (every job still active + the latest of each module and kind)
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/auth/session";
import { assertActiveLicense } from "@/lib/auth/license";
import { require as requireCap } from "@/lib/auth/rbac";
import { assertFf33 } from "@/lib/imports/zoho/ff33/access";
import { enqueueLoad, listLoadJobs } from "@/lib/imports/zoho/ff33/jobs";
import { FF33_LOAD_MODULES } from "@/lib/imports/zoho/ff33/run";

export const dynamic = "force-dynamic";

const Body = z.object({ module: z.enum(FF33_LOAD_MODULES), dryRun: z.boolean(), unmatchedToMe: z.boolean().optional() });

export async function GET() {
  try {
    const session = await requireSession();
    await assertFf33(session);
    requireCap(session.roles, "investor.edit.all", session.permissions);
    return NextResponse.json({ jobs: await listLoadJobs(session.tenantId) });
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
    if (!parsed.success) return NextResponse.json({ error: "Unknown module" }, { status: 400 });
    const { module, dryRun, unmatchedToMe } = parsed.data;
    const queued = await enqueueLoad(
      { tenantId: session.tenantId, userId: session.userId, branchId: session.branchId ?? null, roles: session.roles },
      module,
      { dryRun, unmatchedToMe: !!unmatchedToMe },
    );
    return NextResponse.json(queued, { status: 202 });
  } catch (err) {
    return handleApiError(err);
  }
}
