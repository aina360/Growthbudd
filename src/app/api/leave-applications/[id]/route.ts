import { handleApiError } from "@/lib/api/error-handler";
/**
 * Single leave application.
 *
 *   PATCH  /api/leave-applications/[id]   — { action: approve | reject | cancel, decisionNotes? }
 *
 * approve/reject: managers only (owner / branch_head). cancel: a pending or an
 * approved leave, by the applicant or a manager (rule in lib/leave/cancel.ts).
 * Decisions and cancellations notify the other side + are audited.
 */

import { NextRequest, NextResponse } from "next/server";
import { v4 as uuid } from "uuid";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { recordAudit, clientMetaFromHeaders } from "@/lib/audit";
import { leaveApplications, notifications, users } from "@/db/schema";
import { leaveCancelCheck } from "@/lib/leave/cancel";
import { indiaToday } from "@/lib/dashboards/system/period";

export const dynamic = "force-dynamic";

const Patch = z.object({
  action: z.enum(["approve", "reject", "cancel"]),
  decisionNotes: z.string().max(2000).optional(),
});

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await requireSession();
    const parse = Patch.safeParse(await req.json().catch(() => ({})));
    if (!parse.success) return NextResponse.json({ error: "invalid body" }, { status: 400 });
    const { action, decisionNotes } = parse.data;
    const clientMeta = clientMetaFromHeaders(req.headers);
    const isManager = session.roles.some((r) => ["owner", "branch_head"].includes(r));
    const isOwner = session.roles.includes("owner");

    const result = await withTenant(session.tenantId, async (tx) => {
      const before = (await tx.select().from(leaveApplications).where(and(eq(leaveApplications.id, id), eq(leaveApplications.tenantId, session.tenantId))).limit(1))[0];
      if (!before) return { notFound: true as const };

      if (action === "approve" || action === "reject") {
        // Segregation of duties: you can't approve/reject your OWN leave. A solo
        // owner is legitimately both maker and checker (mirrors the templates
        // maker-checker), so owners are exempt; a branch_head must route their
        // own request to an owner.
        if (before.employeeUserId === session.userId && !isOwner) {
          return { forbidden: "You can't approve your own leave — an owner must decide it." };
        }
        // Owner/branch_head can always decide; otherwise the applicant's own
        // reporting manager may decide (delegated approval).
        let canDecide = isManager;
        if (!canDecide) {
          const [applicant] = await tx
            .select({ mgr: users.reportingManagerId })
            .from(users)
            .where(and(eq(users.id, before.employeeUserId), eq(users.tenantId, session.tenantId)))
            .limit(1);
          canDecide = !!applicant?.mgr && applicant.mgr === session.userId;
        }
        if (!canDecide) return { forbidden: "Only a manager or the employee's reporting manager can approve or reject leave." };
        if (before.status !== "requested") return { badState: `Cannot ${action} a ${before.status} request.` };
        const next = action === "approve" ? "approved" : "rejected";
        await tx
          .update(leaveApplications)
          .set({ status: next, approverUserId: session.userId, decidedAt: new Date(), decisionNotes: decisionNotes ?? null, updatedAt: new Date() } as any)
          .where(eq(leaveApplications.id, id));
        // Notify the applicant.
        await tx.insert(notifications).values({
          id: uuid(),
          tenantId: session.tenantId,
          userId: before.employeeUserId,
          kind: "leave.decided",
          title: `Leave ${next}`,
          body: `Your ${before.leaveType.replace(/_/g, " ")} leave (${before.fromDate}${before.toDate !== before.fromDate ? `–${before.toDate}` : ""}) was ${next}.${decisionNotes ? ` Note: ${decisionNotes}` : ""}`,
          linkUrl: "/dashboard/leave-applications?mine=1",
          severity: next === "approved" ? "success" : "warning",
          meta: { leave_id: id } as any,
        } as any);
      } else {
        const check = leaveCancelCheck(before, { userId: session.userId, isManager }, indiaToday());
        if (!check.ok) return check.status === 403 ? { forbidden: check.reason } : { badState: check.reason };
        await tx
          .update(leaveApplications)
          .set({ status: "cancelled", updatedAt: new Date() } as any)
          .where(eq(leaveApplications.id, id));

        // Tell the other side: the applicant when someone else cancelled it;
        // when the applicant cancels an APPROVED leave, whoever approved it and
        // their reporting manager, who are still counting on the absence.
        const ownCancel = before.employeeUserId === session.userId;
        const leaveText = `${before.leaveType.replace(/_/g, " ")} leave (${before.fromDate}${before.toDate !== before.fromDate ? `–${before.toDate}` : ""})`;
        let recipients: string[] = ownCancel ? [] : [before.employeeUserId];
        let applicantName = session.name;
        if (ownCancel && before.status === "approved") {
          const [applicant] = await tx
            .select({ name: users.name, mgr: users.reportingManagerId })
            .from(users)
            .where(and(eq(users.id, before.employeeUserId), eq(users.tenantId, session.tenantId)))
            .limit(1);
          applicantName = applicant?.name ?? session.name;
          recipients = [...new Set([before.approverUserId, applicant?.mgr])]
            .filter((u): u is string => !!u && u !== session.userId);
        }
        for (const userId of recipients) {
          await tx.insert(notifications).values({
            id: uuid(),
            tenantId: session.tenantId,
            userId,
            kind: "leave.cancelled",
            title: ownCancel ? `Leave cancelled — ${applicantName}` : "Leave cancelled",
            body: ownCancel
              ? `${applicantName} cancelled their approved ${leaveText}.`
              : `Your ${leaveText} was cancelled by ${session.name}.`,
            linkUrl: `/dashboard/leave-applications?status=cancelled${ownCancel ? "" : "&mine=1"}`,
            severity: "warning",
            meta: { leave_id: id },
          });
        }
      }

      await recordAudit(tx, {
        tenantId: session.tenantId,
        actorUserId: session.userId,
        action: `leave.${action}`,
        entityType: "leave_application",
        entityId: id,
        before: { status: before.status } as any,
        after: { action, decisionNotes } as any,
        ...clientMeta,
      });
      return { ok: true as const };
    });

    if ((result as any).notFound) return NextResponse.json({ error: "not found" }, { status: 404 });
    if ((result as any).forbidden) return NextResponse.json({ error: (result as any).forbidden }, { status: 403 });
    if ((result as any).badState) return NextResponse.json({ error: (result as any).badState }, { status: 400 });
    return NextResponse.json({ ok: true });
  } catch (err: any) {
    return handleApiError(err);
  }
}
