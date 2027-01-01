/**
 * An existing client's opportunities — another product they want.
 *
 *   GET  /api/investors/[id]/opportunities   open first, then recently closed
 *   POST /api/investors/[id]/opportunities   start one
 *        { product, expectedValue?, investmentMode?, source?, notes?, ownerId?, coOwnerId?, sourceLeadId?, followUpOn? }
 *        ownerId: who it is assigned to — must be in GET's `assignees`
 *        (lib/opportunities/assignees.ts); they get the follow-up and a notification.
 *        followUpOn (YYYY-MM-DD): when the owner's first follow-up task falls due.
 *        later { revisitOn, reason, money? }: the client wants it, but not yet —
 *        started parked (lib/opportunities/later.ts) instead of a follow-up.
 *        201 { opportunity, created: true } — or 200 { created: false } with
 *        the open one when the client already has it for this product.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { sql } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error-handler";
import { loadViewableInvestor } from "@/lib/investors/access";
import { canWorkOpportunities, requireWorkOpportunities } from "@/lib/opportunities/access";
import { createOpportunity, listOpportunities } from "@/lib/opportunities/journey";
import { isOpportunityProduct, OPPORTUNITY_SOURCES } from "@/lib/opportunities/products";
import { LaterBody, parkOpportunity } from "@/lib/opportunities/later";
import { assertAssignable, notifyOpportunityOwner, opportunityAssignees } from "@/lib/opportunities/assignees";
import { lineProblem, opportunityLine, ownOpportunitySql } from "@/lib/insurance/staff-line";

export const dynamic = "force-dynamic";

const uuid = z.string().uuid();

/** A follow-up date: YYYY-MM-DD, today (India) or later. */
const followUpDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a follow-up date")
  .refine((d) => d >= new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10), "The follow-up date can't be in the past");

const Body = z.object({
  product: z.string().refine(isOpportunityProduct, "Unknown product"),
  expectedValue: z.coerce.number().positive().max(1e12).nullish(),
  investmentMode: z.enum(["sip", "lumpsum"]).nullish(),
  source: z.enum(OPPORTUNITY_SOURCES).optional(),
  notes: z.string().max(2000).nullish(),
  ownerId: uuid.nullish(),
  coOwnerId: uuid.nullish(),
  sourceLeadId: uuid.nullish(),
  followUpOn: followUpDay.nullish(),
  later: LaterBody.nullish(),
});

const ctx = (session: Awaited<ReturnType<typeof requireSession>>) => ({
  userId: session.userId, branchId: session.branchId ?? undefined, roles: session.roles,
});

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSession();
    const { id } = await params;
    if (!uuid.safeParse(id).success) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const canWork = canWorkOpportunities(session);
    const { items, staff, assignees } = await withTenant(session.tenantId, async (tx) => {
      if (!(await loadViewableInvestor(tx, session, id))) throw Object.assign(new Error("Not found"), { status: 404 });
      const items = await listOpportunities(tx, session.tenantId, { investorId: id, own: ownOpportunitySql(session, "client_opportunities") });
      // Who can own or co-own one — only for someone who can start one.
      const staff = canWork
        ? ((await tx.execute(sql`
            SELECT id, name, roles FROM users
             WHERE tenant_id = ${session.tenantId}::uuid AND status = 'active'
               AND roles && ARRAY['rm', 'branch_head', 'insurance_team', 'back_office', 'ops', 'owner']::text[]
             ORDER BY name LIMIT 300`)).rows as Array<{ id: string; name: string; roles: string[] }>)
            .map((u) => ({ id: u.id, name: u.name.replace(/\s*\([^)]*\)\s*$/, ""), insurance: (u.roles ?? []).includes("insurance_team") }))
        : [];
      // Who it can be assigned to: may see this client, in the viewer's branch if they are locked to one.
      const assignees = canWork ? await opportunityAssignees(tx, session, id) : [];
      return { items, staff, assignees };
    }, ctx(session));
    return NextResponse.json({ items, staff, assignees, me: session.userId, canWork });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSession();
    requireWorkOpportunities(session);
    const { id } = await params;
    if (!uuid.safeParse(id).success) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const parsed = Body.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid request" }, { status: 400 });
    }
    const notMine = lineProblem(session, opportunityLine(parsed.data.product, null));
    if (notMine) return NextResponse.json({ error: notMine }, { status: 403 });
    const result = await withTenant(session.tenantId, async (tx) => {
      if (!(await loadViewableInvestor(tx, session, id))) throw Object.assign(new Error("Not found"), { status: 404 });
      if (parsed.data.ownerId) await assertAssignable(tx, session, id, parsed.data.ownerId);
      if (parsed.data.coOwnerId) {
        const ok = (await tx.execute(
          sql`SELECT 1 FROM users WHERE id = ${parsed.data.coOwnerId}::uuid AND tenant_id = ${session.tenantId}::uuid AND status = 'active'`,
        )).rows.length;
        if (!ok) throw Object.assign(new Error("The chosen co-owner is not an active user in this firm."), { status: 400 });
      }
      const { later, ...input } = parsed.data;
      const actor = { tenantId: session.tenantId, userId: session.userId };
      const r = await createOpportunity(tx, actor, { investorId: id, ...input });
      if (r.created && later) await parkOpportunity(tx, actor, r.opportunity, later);
      if (r.created && r.opportunity.ownerId) await notifyOpportunityOwner(tx, session, r.opportunity.id, r.opportunity.ownerId);
      const [view] = await listOpportunities(tx, session.tenantId, { ids: [r.opportunity.id] });
      return { opportunity: view, created: r.created };
    }, ctx(session));
    return NextResponse.json(result, { status: result.created ? 201 : 200 });
  } catch (err) {
    return handleApiError(err);
  }
}
