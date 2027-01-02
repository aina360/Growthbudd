/**
 * What the CRM does by itself. PUT is the owner's only.
 *   GET  { on, nextReview, businessEntry }
 *   PUT  { on } — create tasks by itself (lib/tasks/auto.ts; off for every firm since 2026-12-18)
 *        { nextReview } — book the next review when one is completed (lib/review-meetings/auto-next.ts)
 *        { businessEntry } — a Financial task makes its Business entry (lib/business/auto-entry.ts)
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error-handler";
import { recordAudit } from "@/lib/audit";
import { autoBusinessEntryOn, setAutoBusinessEntry } from "@/lib/business/auto-entry";
import { autoNextReviewOn, setAutoNextReview } from "@/lib/review-meetings/auto-next";
import { autoTasksOn, setAutoTasks } from "@/lib/tasks/auto";

export const dynamic = "force-dynamic";

const Body = z.union([
  z.object({ on: z.boolean() }).strict(),
  z.object({ nextReview: z.boolean() }).strict(),
  z.object({ businessEntry: z.boolean() }).strict(),
]);

const SWITCHES = {
  on: { read: autoTasksOn, write: setAutoTasks, action: "settings.auto_tasks" },
  nextReview: { read: autoNextReviewOn, write: setAutoNextReview, action: "settings.auto_next_review" },
  businessEntry: { read: autoBusinessEntryOn, write: setAutoBusinessEntry, action: "settings.auto_business_entry" },
};

export async function GET() {
  try {
    const session = await requireSession();
    const state = await withTenant(session.tenantId, async (tx) => ({
      on: await autoTasksOn(tx, session.tenantId),
      nextReview: await autoNextReviewOn(tx, session.tenantId),
      businessEntry: await autoBusinessEntryOn(tx, session.tenantId),
    }));
    return NextResponse.json({ ...state, canEdit: session.roles?.includes("owner") === true });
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
    const body = parse.data;
    await withTenant(session.tenantId, async (tx) => {
      const [key, next] = Object.entries(body)[0] as [keyof typeof SWITCHES, boolean];
      const { read, write, action } = SWITCHES[key];
      const before = await read(tx, session.tenantId);
      await write(tx, session.tenantId, next);
      await recordAudit(tx, {
        tenantId: session.tenantId, actorUserId: session.userId, action,
        entityType: "tenant", entityId: session.tenantId, before: { on: before }, after: { on: next },
      });
    });
    return NextResponse.json({ ok: true, ...body });
  } catch (err) {
    return handleApiError(err);
  }
}
