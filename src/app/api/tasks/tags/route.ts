/** GET /api/tasks/tags — the firm's task tags in use: the choices of the app's Tags filter. */

import { NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { handleApiError } from "@/lib/api/error-handler";
import { requireSession } from "@/lib/auth/session";
import { requireAny } from "@/lib/auth/rbac";
import { taskTagsInUseSql } from "@/lib/tasks/tags-filter";

export const runtime = "nodejs";

export async function GET() {
  try {
    const session = await requireSession();
    requireAny(session.roles, ["task.view.all", "task.view.assigned"], session.permissions);
    const rows = await withTenant(session.tenantId, (tx) => tx.execute(taskTagsInUseSql(session.tenantId)));
    return NextResponse.json({ tags: (rows.rows as Array<{ tag: string }>).map((r) => r.tag).filter(Boolean) });
  } catch (err) {
    return handleApiError(err);
  }
}
