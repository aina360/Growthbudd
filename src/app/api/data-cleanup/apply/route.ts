import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { require as requireCap } from "@/lib/auth/rbac";
import { handleApiError } from "@/lib/api/error-handler";
import { cleanupScope } from "@/lib/data-cleanup/access";
import { applyCleanup } from "@/lib/data-cleanup/scan";

export const dynamic = "force-dynamic";

const Body = z.object({
  items: z
    .array(
      z.object({
        subjectType: z.enum(["investor", "lead"]),
        id: z.string().uuid(),
        field: z.enum(["name", "email", "alt_email", "phone", "alt_phone", "whatsapp_phone", "city", "state"]),
      })
    )
    .min(1)
    .max(5000),
});

/** POST /api/data-cleanup/apply — applies the chosen fixes (each re-checked first). */
export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "dashboard.view.owner", session.permissions);
    const parse = Body.safeParse(await req.json().catch(() => ({})));
    if (!parse.success) return NextResponse.json({ error: "Choose at least one fix" }, { status: 400 });
    const result = await withTenant(
      session.tenantId,
      async (tx) => applyCleanup(tx, { tenantId: session.tenantId, userId: session.userId, scope: await cleanupScope(tx, session), items: parse.data.items }),
      { userId: session.userId, branchId: session.branchId, roles: session.roles }
    );
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
