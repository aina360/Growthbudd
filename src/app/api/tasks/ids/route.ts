import { handleApiError } from "@/lib/api/error-handler";
/**
 * GET /api/tasks/ids — every task id matching the CURRENT filters (not just the
 * visible page). Powers the list's "Select all N across all pages" option.
 * The conditions are the Tasks export's, which mirror the list (tabs, view,
 * Filters panel, Advanced filter and the viewer's access), so a bulk change
 * never reaches a task the list was not showing. Capped so a runaway selection
 * can't blow past the bulk endpoint's limit.
 */

import { NextRequest, NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { requireAny } from "@/lib/auth/rbac";
import { tasksExport } from "@/lib/export/modules/work";

export const dynamic = "force-dynamic";

const MAX_IDS = 500; // matches the bulk endpoint's per-call ceiling

export async function GET(req: NextRequest) {
  try {
    const session = await requireSession();
    requireAny(session.roles, ["task.view.all", "task.view.assigned"], session.permissions);

    const ids = await withTenant(session.tenantId, async (tx) => {
      const conds = await tasksExport.where(tx, session, req.nextUrl.searchParams);
      const r = await tx.execute(sql`
        SELECT tasks.id FROM ${tasksExport.from}
         WHERE ${sql.join(conds, sql` AND `)}
         ORDER BY ${tasksExport.orderBy}
         LIMIT ${MAX_IDS + 1}
      `);
      return (r.rows as Array<{ id: string }>).map((x) => String(x.id));
    });

    return NextResponse.json({ ids: ids.slice(0, MAX_IDS), capped: ids.length > MAX_IDS, limit: MAX_IDS });
  } catch (err) {
    return handleApiError(err);
  }
}
