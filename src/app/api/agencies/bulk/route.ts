/**
 * POST /api/agencies/bulk — delete the agencies ticked on the list.
 * Same contract as the other /bulk routes: { ids, action: "delete" }.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { requireRecordDelete } from "@/lib/auth/record-delete";
import { require as requireCap } from "@/lib/auth/rbac";
import { assertActiveLicense } from "@/lib/auth/license";
import { handleApiError } from "@/lib/api/error-handler";
import { deleteAgencies } from "@/lib/agencies/service";

export const dynamic = "force-dynamic";

const Body = z.object({ ids: z.array(z.string().uuid()).min(1).max(500), action: z.literal("delete") });

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    requireRecordDelete(session);
    requireCap(session.roles, "insurance.write", session.permissions);
    await assertActiveLicense(session.tenantId, session.roles);
    const parsed = Body.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return NextResponse.json({ error: "invalid body" }, { status: 400 });
    const count = await withTenant(
      session.tenantId,
      (tx) => deleteAgencies(tx, session, parsed.data.ids),
      { userId: session.userId },
    );
    return NextResponse.json({ ok: true, count });
  } catch (err) {
    return handleApiError(err);
  }
}
