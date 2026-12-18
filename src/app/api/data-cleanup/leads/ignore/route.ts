import { NextRequest, NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { require as requireCap } from "@/lib/auth/rbac";
import { handleApiError } from "@/lib/api/error-handler";
import { cleanupScope } from "@/lib/data-cleanup/access";
import { ignoreLeadGroup } from "@/lib/data-cleanup/lead-duplicates";

export const dynamic = "force-dynamic";

const Body = z.object({ ids: z.array(z.string().uuid()).min(2).max(50) });

/** POST /api/data-cleanup/leads/ignore — "Not duplicates": these leads are never suggested together again. */
export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "dashboard.view.owner", session.permissions);
    const parse = Body.safeParse(await req.json().catch(() => ({})));
    if (!parse.success) return NextResponse.json({ error: "invalid body" }, { status: 400 });
    const ids = [...new Set(parse.data.ids)];
    const n = await withTenant(
      session.tenantId,
      async (tx) => {
        const scope = (await cleanupScope(tx, session)).leads;
        if (!scope) throw Object.assign(new Error("You cannot change leads"), { status: 403 });
        const found = await tx.execute(sql`SELECT count(*)::int AS n FROM leads l WHERE ${scope} AND l.id IN (${sql.join(ids.map((x) => sql`${x}::uuid`), sql`, `)})`);
        if ((found.rows[0] as { n: number }).n !== ids.length) throw Object.assign(new Error("A lead was not found"), { status: 404 });
        return ignoreLeadGroup(tx, session.tenantId, ids);
      },
      { userId: session.userId, branchId: session.branchId, roles: session.roles }
    );
    return NextResponse.json({ pairs: n });
  } catch (err) {
    return handleApiError(err);
  }
}
