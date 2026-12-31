import { handleApiError } from "@/lib/api/error-handler";
/**
 * Overdue client reviews — a backlog of hundreds is noise, not a to-do list.
 *
 *   GET  → { overdue, newThisWeek, oldest } for the viewer's book
 *          (owner: firm · branch head: their branch)
 *   POST { weeks: 4 | 8 | 12 } → every overdue review gets a fresh date,
 *          spread evenly over the next N weeks (largest AUM first, weekends
 *          moved to Monday, 10:00 India time). Nothing is closed or skipped —
 *          the reviews still happen, on a plan. One audit row.
 *
 * "Overdue" is the command centre's rule (lib/command-center/queue.ts): an
 * active, not-deleted client whose next_review_at has passed.
 */

import { NextRequest, NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { recordAudit } from "@/lib/audit";
import { reviewCountedSql } from "@/lib/investors/review-clients";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- raw SQL rows
type Row = Record<string, any>;

export const dynamic = "force-dynamic";

function bookOf(session: { roles: string[]; branchId?: string | null }) {
  if (session.roles.includes("owner")) return { kind: "firm" as const };
  if (session.roles.includes("branch_head") && session.branchId) return { kind: "branch" as const, branchId: session.branchId };
  return null;
}

const overdueWhere = (tenantId: string, book: NonNullable<ReturnType<typeof bookOf>>) => sql`
  tenant_id = ${tenantId}::uuid AND status = 'active' AND deleted_at IS NULL
  AND next_review_at IS NOT NULL AND next_review_at < now() AND ${reviewCountedSql("investors")}
  ${book.kind === "branch" ? sql`AND branch_id = ${book.branchId}::uuid` : sql``}`;

export async function GET() {
  try {
    const session = await requireSession();
    const book = bookOf(session);
    if (!book) return NextResponse.json({ error: "Owners and branch heads only" }, { status: 403 });
    const row = await withTenant(session.tenantId, async (tx) => ((await tx.execute(sql`
      SELECT count(*)::int AS overdue,
             count(*) FILTER (WHERE next_review_at >= now() - interval '7 days')::int AS new_this_week,
             min(next_review_at) AS oldest
      FROM investors WHERE ${overdueWhere(session.tenantId, book)}`)).rows[0] as Row | undefined));
    return NextResponse.json({ scope: book.kind, overdue: Number(row?.overdue) || 0, newThisWeek: Number(row?.new_this_week) || 0, oldest: row?.oldest ?? null });
  } catch (err) {
    return handleApiError(err);
  }
}

const Body = z.object({ weeks: z.union([z.literal(4), z.literal(8), z.literal(12)]) });

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    const book = bookOf(session);
    if (!book) return NextResponse.json({ error: "Owners and branch heads only" }, { status: 403 });
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "weeks must be 4, 8 or 12" }, { status: 400 });
    const days = parsed.data.weeks * 7;

    const moved = await withTenant(session.tenantId, async (tx) => {
      const r = await tx.execute(sql`
        WITH o AS (
          SELECT id, row_number() OVER (ORDER BY aum DESC NULLS LAST, next_review_at ASC) AS rn, count(*) OVER () AS n
          FROM investors WHERE ${overdueWhere(session.tenantId, book)}
        ), d AS (
          SELECT id, ((now() AT TIME ZONE 'Asia/Kolkata')::date + 1 + (((rn - 1) * ${days}) / n)::int) AS day FROM o
        )
        UPDATE investors i
        SET next_review_at = ((d.day + CASE extract(isodow FROM d.day) WHEN 6 THEN 2 WHEN 7 THEN 1 ELSE 0 END)::timestamp + interval '10 hours') AT TIME ZONE 'Asia/Kolkata',
            updated_at = now()
        FROM d WHERE i.id = d.id AND i.tenant_id = ${session.tenantId}::uuid
        RETURNING i.id`);
      const n = r.rows.length;
      if (n) {
        await recordAudit(tx, {
          tenantId: session.tenantId,
          actorUserId: session.userId,
          action: "investor.reviews_rescheduled",
          entityType: "investor",
          entityId: session.tenantId,
          after: { count: n, weeks: parsed.data.weeks, scope: book.kind },
        });
      }
      return n;
    });
    return NextResponse.json({ ok: true, rescheduled: moved, weeks: parsed.data.weeks });
  } catch (err) {
    return handleApiError(err);
  }
}
