/**
 * GET /api/settings/auto-tasks   { on }  — does the CRM create tasks by itself?
 * PUT /api/settings/auto-tasks   { on }  — owner only.
 *
 * lib/tasks/auto.ts. Off for every firm since 2026-12-18.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error-handler";
import { recordAudit } from "@/lib/audit";
import { autoTasksOn, setAutoTasks } from "@/lib/tasks/auto";

export const dynamic = "force-dynamic";

const Body = z.object({ on: z.boolean() });

export async function GET() {
  try {
    const session = await requireSession();
    const on = await withTenant(session.tenantId, (tx) => autoTasksOn(tx, session.tenantId));
    return NextResponse.json({ on, canEdit: session.roles?.includes("owner") === true });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PUT(req: NextRequest) {
  try {
    const session = await requireSession();
    if (!session.roles?.includes("owner")) {
      return NextResponse.json({ error: "Only the firm's owner can change this." }, { status: 403 });
    }
    const parse = Body.safeParse(await req.json().catch(() => ({})));
    if (!parse.success) return NextResponse.json({ error: "Say on or off." }, { status: 400 });
    const on = parse.data.on;
    await withTenant(session.tenantId, async (tx) => {
      const before = await autoTasksOn(tx, session.tenantId);
      await setAutoTasks(tx, session.tenantId, on);
      await recordAudit(tx, {
        tenantId: session.tenantId, actorUserId: session.userId, action: "settings.auto_tasks",
        entityType: "tenant", entityId: session.tenantId, before: { on: before }, after: { on },
      });
    });
    return NextResponse.json({ ok: true, on });
  } catch (err) {
    return handleApiError(err);
  }
}
