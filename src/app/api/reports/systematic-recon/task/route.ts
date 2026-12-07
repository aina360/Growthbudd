import { handleApiError } from "@/lib/api/error-handler";
/**
 * POST /api/reports/systematic-recon/task — make the follow-up task for one
 * reconciliation row (flag systematicRecon): assigned to the client's RM (the
 * viewer when the client has none), due in two days at 10:00 IST, linked to the
 * client, and remembered on the row so a second click opens it instead of
 * making another.
 */
import { NextRequest, NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { tasks } from "@/db/schema";
import { requireSession } from "@/lib/auth/session";
import { requireAny } from "@/lib/auth/rbac";
import { loadTenantLicense } from "@/lib/auth/license";
import { loadViewableInvestor } from "@/lib/investors/access";
import { createNotification } from "@/lib/notifications/create";
import { monthBounds } from "@/lib/reports/systematic-sheet";
import { SYSTEMATIC_RECON_FLAG, saveReconNote } from "@/lib/reports/systematic-recon";

export const dynamic = "force-dynamic";

const Body = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/),
  rowKey: z.string().min(3).max(600),
  investorId: z.string().uuid(),
  kind: z.enum(["SIP", "STP", "SWP"]),
  scheme: z.string().trim().max(300),
  folio: z.string().trim().max(60).nullable(),
  detail: z.string().trim().max(500),
});

const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    requireAny(session.roles, ["task.edit.all", "task.edit.assigned"], session.permissions);
    if ((await loadTenantLicense(session.tenantId)).featureFlags?.[SYSTEMATIC_RECON_FLAG] !== true) {
      return NextResponse.json({ error: "not available" }, { status: 404 });
    }
    const b = Body.parse(await req.json());
    if (!monthBounds(b.month) || !b.rowKey.includes(b.investorId)) return NextResponse.json({ error: "bad row" }, { status: 400 });
    const out = await withTenant(session.tenantId, async (tx) => {
      const inv = await loadViewableInvestor(tx, session, b.investorId);
      if (!inv) return null;
      const existing = (await tx.execute(sql`
        SELECT n.task_id FROM systematic_recon_notes n
          JOIN tasks t ON t.id = n.task_id AND t.deleted_at IS NULL
         WHERE n.tenant_id = ${session.tenantId}::uuid AND n.month = ${`${b.month}-01`}::date AND n.row_key = ${b.rowKey}
    `)).rows[0] as { task_id: string } | undefined;
      if (existing?.task_id) return { taskId: existing.task_id, created: false };

      const assignee = (inv as any).rmId ?? session.userId;
      const label = `${MONTH[Number(b.month.slice(5, 7)) - 1]} ${b.month.slice(0, 4)}`;
      const due = new Date(Date.now() + 2 * 86_400_000);
      const dueAt = new Date(`${due.toISOString().slice(0, 10)}T04:30:00.000Z`); // 10:00 IST
      const [row] = await tx.insert(tasks).values({
        tenantId: session.tenantId,
        subjectType: "investor",
        subjectId: b.investorId,
        relatedInvestorId: b.investorId,
        department: "operations",
        type: "follow_up",
        title: `${b.kind} ${label}: ${b.detail}`.slice(0, 250),
        description: `${b.scheme}${b.folio ? ` · folio ${b.folio}` : ""}\n${b.detail}\nFrom the SIP / STP / SWP reconciliation for ${label}.`,
        priority: "normal",
        status: "open",
        assigneeId: assignee,
        createdById: session.userId,
        dueAt,
        meta: { systematicRecon: { month: b.month, rowKey: b.rowKey } },
      } as any).returning({ id: tasks.id });

      const note = (await tx.execute(sql`
        SELECT action, remark FROM systematic_recon_notes
         WHERE tenant_id = ${session.tenantId}::uuid AND month = ${`${b.month}-01`}::date AND row_key = ${b.rowKey}
      `)).rows[0] as { action: string | null; remark: string | null } | undefined;
      await saveReconNote(tx, session, {
        month: b.month, rowKey: b.rowKey, investorId: b.investorId,
        action: note?.action ?? null, remark: note?.remark ?? null, taskId: row.id,
      });
      if (assignee !== session.userId) {
        await createNotification(tx, {
          tenantId: session.tenantId,
          userId: assignee,
          kind: "task.assigned",
          title: `${b.kind} follow-up — ${(inv as any).name}`,
          body: b.detail,
          linkUrl: `/dashboard/tasks/${row.id}`,
          severity: "info",
          meta: { task_id: row.id, assigned_by: session.userId },
        });
      }
      return { taskId: row.id, created: true };
    });
    if (!out) return NextResponse.json({ error: "client not found" }, { status: 404 });
    return NextResponse.json(out);
  } catch (err: any) {
    return handleApiError(err);
  }
}
