import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error-handler";
import { can } from "@/lib/auth/rbac";
import { investorScopeSql } from "@/lib/investors/access";
import { leadScopeSql } from "@/lib/leads/access";

/**
 * Minimal contact index for matching on the handset. Unknown calls stay local.
 * The clients and leads are exactly the app's lists (investorScopeSql /
 * leadScopeSql), so a firm's shared book or a ticked access matches too.
 */
export async function GET() {
  try {
    const s = await requireSession();
    const sees = (a: "investor" | "lead") => can(s.roles, `${a}.view.all`, s.permissions) || can(s.roles, `${a}.view.assigned`, s.permissions);
    if (!sees("investor") && !sees("lead")) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    const contacts = await withTenant(s.tenantId, async tx => {
      const clientScope = sees("investor") ? await investorScopeSql(tx, s, "investors") : sql`FALSE`;
      const leadScope = sees("lead") ? leadScopeSql(s, "leads") : sql`FALSE`;
      const result = await tx.execute(sql`
        SELECT id, name, phone, 'investor' AS "subjectType" FROM investors
        WHERE tenant_id = ${s.tenantId}::uuid AND phone IS NOT NULL AND deleted_at IS NULL
          -- A client merged into another keeps the phone; only the survivor may match a call.
          AND merged_into_id IS NULL AND ${clientScope}
        UNION ALL
        SELECT id, name, phone, 'lead' AS "subjectType" FROM leads
        WHERE tenant_id = ${s.tenantId}::uuid AND phone IS NOT NULL AND converted_investor_id IS NULL
          AND lost_reason IS DISTINCT FROM '__deleted__' AND ${leadScope}
      `);
      return result.rows;
    }, { userId: s.userId, branchId: s.branchId, roles: s.roles });
    return NextResponse.json({ contacts });
  } catch (e) { return handleApiError(e); }
}
