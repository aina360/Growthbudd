import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { require as requireCap } from "@/lib/auth/rbac";
import { handleApiError } from "@/lib/api/error-handler";
import { cleanupScope } from "@/lib/data-cleanup/access";
import { undoBatch } from "@/lib/data-cleanup/scan";

export const dynamic = "force-dynamic";

const Body = z.object({ batchId: z.string().uuid() });

/** POST /api/data-cleanup/undo — puts back one batch of fixes, where nobody has changed the field since. */
export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "dashboard.view.owner", session.permissions);
    const parse = Body.safeParse(await req.json().catch(() => ({})));
    if (!parse.success) return NextResponse.json({ error: "invalid body" }, { status: 400 });
    const result = await withTenant(
      session.tenantId,
      async (tx) => undoBatch(tx, { tenantId: session.tenantId, userId: session.userId, batchId: parse.data.batchId, scope: await cleanupScope(tx, session) }),
      { userId: session.userId, branchId: session.branchId, roles: session.roles }
    );
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
