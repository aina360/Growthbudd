/**
 * POST /api/client/goals — the client adds a goal for themself (or, as family
 * head, for a minor). The RM is told, so the goal gets looked at in the next
 * review. Goal tracking only: no scheme is suggested here.
 */
import { NextRequest, NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { v4 as uuid } from "uuid";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { goals } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { createNotification } from "@/lib/notifications/create";
import { computeGoal, monthsBetween, DEFAULT_EXPECTED_RETURN_PCT, DEFAULT_INFLATION_PCT } from "@/lib/goal-planning/calc";
import { expectedProgressPct } from "@/lib/goal-planning/recompute";
import { clientForApi } from "@/lib/client-portal/guard";
import { CLIENT_GOAL_CATEGORIES } from "@/lib/client-portal/core";

export const dynamic = "force-dynamic";

const Body = z.object({
  name: z.string().trim().min(2).max(80),
  category: z.enum(CLIENT_GOAL_CATEGORIES),
  costToday: z.number().positive().max(1e11),
  targetDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  inflationPct: z.number().min(0).max(20).optional(),
});

export async function POST(req: NextRequest) {
  const g = await clientForApi({ edit: true });
  if ("res" in g) return g.res;
  const { s } = g;
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Please fill in the goal's name, amount and date." }, { status: 400 });
  const body = parsed.data;
  const now = new Date();
  const target = new Date(`${body.targetDate}T00:00:00Z`);
  if (monthsBetween(now, target) < 3) return NextResponse.json({ error: "Pick a date at least three months away." }, { status: 400 });
  if (target.getUTCFullYear() > now.getUTCFullYear() + 60) return NextResponse.json({ error: "Pick a date within 60 years." }, { status: 400 });

  const inflation = body.inflationPct ?? DEFAULT_INFLATION_PCT;
  const calc = computeGoal({
    presentTarget: body.costToday, currentValue: 0, existingMonthlySip: 0,
    monthsLeft: monthsBetween(now, target), expectedReturnPct: DEFAULT_EXPECTED_RETURN_PCT, inflationPct: inflation, stepUpPct: 0,
  });
  const id = uuid();

  await withTenant(s.tenantId, async (tx) => {
    await tx.insert(goals).values({
      id, tenantId: s.tenantId, investorId: s.viewing.id, name: body.name, category: body.category,
      targetAmount: Math.round(calc.futureTarget).toString(), targetMode: "today", presentTargetAmount: body.costToday.toString(),
      inflationPct: inflation.toString(), stepUpPct: "0", targetDate: body.targetDate, startedOn: now.toISOString().slice(0, 10),
      monthlyContribution: "0", expectedReturn: DEFAULT_EXPECTED_RETURN_PCT.toString(), currentValue: "0", progressPct: "0",
      expectedProgressPct: expectedProgressPct(now, now, body.targetDate, now).toFixed(2),
      requiredMonthlySip: calc.requiredMonthlySipTotal.toFixed(2), existingMonthlySip: "0", gapAmount: calc.gapAmount.toFixed(2),
      status: "not_started", remarks: "Added by the client from their login.",
    });
    await recordAudit(tx, {
      tenantId: s.tenantId, actorType: "system", action: "goal.create", entityType: "goal", entityId: id,
      after: { name: body.name, category: body.category, costToday: body.costToday, targetDate: body.targetDate, by: "client_login", investorId: s.viewing.id },
    });
    const rm = (await tx.execute(sql`SELECT rm_id FROM investors WHERE id = ${s.viewing.id}::uuid`)).rows[0] as { rm_id: string | null } | undefined;
    if (rm?.rm_id) {
      await createNotification(tx, {
        tenantId: s.tenantId, userId: rm.rm_id, kind: "goal.client_added", title: "A client added a goal",
        body: `${s.viewing.name} · ${body.name}`, linkUrl: `/dashboard/goals/${id}`, severity: "info",
      });
    }
  });
  return NextResponse.json({ id }, { status: 201 });
}
