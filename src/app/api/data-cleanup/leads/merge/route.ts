import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { require as requireCap, requireAny } from "@/lib/auth/rbac";
import { handleApiError } from "@/lib/api/error-handler";
import { cleanupScope } from "@/lib/data-cleanup/access";
import { mergeLeads } from "@/lib/data-cleanup/lead-duplicates";

export const dynamic = "force-dynamic";

const Body = z.object({ keepId: z.string().uuid(), mergeIds: z.array(z.string().uuid()).min(1).max(50) });

/** POST /api/data-cleanup/leads/merge — keeps one lead and merges the others into it. */
export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "dashboard.view.owner", session.permissions);
    requireAny(session.roles, ["lead.edit.all", "lead.edit.assigned"], session.permissions);
    const parse = Body.safeParse(await req.json().catch(() => ({})));
    if (!parse.success) return NextResponse.json({ error: "invalid body" }, { status: 400 });
    const result = await withTenant(
      session.tenantId,
      async (tx) => {
        const scope = (await cleanupScope(tx, session)).leads;
        if (!scope) throw Object.assign(new Error("You cannot change leads"), { status: 403 });
        return mergeLeads(tx, { tenantId: session.tenantId, userId: session.userId, keepId: parse.data.keepId, mergeIds: parse.data.mergeIds, scope });
      },
      { userId: session.userId, branchId: session.branchId, roles: session.roles }
    );
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
