/**
 * PATCH /api/client/goals/[id] — link the client's folios and SIPs to a goal,
 * each with the % of it that counts towards the goal (Goal GPS). One holding
 * may be split across goals, never past 100% in all. The goal is recomputed
 * at once, the same way the nightly job does it.
 */
import { NextRequest, NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { recordAudit } from "@/lib/audit";
import { recomputeOneGoal } from "@/lib/goal-planning/recompute";
import { loadGoalLinkTargets } from "@/lib/client-portal/data";
import { clientForApi } from "@/lib/client-portal/guard";

export const dynamic = "force-dynamic";

const Link = z.object({ id: z.string().uuid(), pct: z.number().min(0).max(100) });
const Body = z.object({ folios: z.array(Link).max(200), sips: z.array(Link).max(200) });

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await clientForApi({ edit: true });
  if ("res" in g) return g.res;
  const { s } = g;
  const { id } = await params;
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Invalid links." }, { status: 400 });

  const out = await withTenant(s.tenantId, async (tx) => {
    const goal = (await tx.execute(sql`
      SELECT id, linked_folios, linked_sips FROM goals
       WHERE id = ${id}::uuid AND investor_id = ${s.viewing.id}::uuid AND status <> 'abandoned' LIMIT 1`)).rows[0] as { id: string; linked_folios: unknown; linked_sips: unknown } | undefined;
    if (!goal) return { status: 404, error: "Goal not found." };
    const targets = await loadGoalLinkTargets(tx, s.viewing.id, id);
    const byKey = new Map(targets.map((t) => [`${t.kind}:${t.id}`, t]));
    const folios: Array<{ folioId: string; allocationPct: number }> = [];
    const sips: Array<{ sipId: string; allocationPct: number }> = [];
    for (const [kind, list] of [["folio", parsed.data.folios], ["sip", parsed.data.sips]] as const) {
      for (const l of list) {
        if (l.pct <= 0) continue;
        const t = byKey.get(`${kind}:${l.id}`);
        if (!t) return { status: 400, error: "One of those investments is not yours." };
        const pct = Math.round(l.pct * 100) / 100;
        if (pct > t.free + 0.001) return { status: 400, error: `${t.label}: only ${t.free}% is free; the rest is linked to your other goals.` };
        if (kind === "folio") folios.push({ folioId: l.id, allocationPct: pct });
        else sips.push({ sipId: l.id, allocationPct: pct });
      }
    }
    await tx.execute(sql`
      UPDATE goals
         SET linked_folios = ${JSON.stringify(folios.map((f) => f.folioId))}::jsonb,
             folio_allocations = ${JSON.stringify(folios)}::jsonb,
             linked_sips = ${JSON.stringify(sips.map((x) => x.sipId))}::jsonb,
             sip_allocations = ${JSON.stringify(sips)}::jsonb,
             updated_at = now()
       WHERE id = ${id}::uuid`);
    await recomputeOneGoal(tx, id);
    await recordAudit(tx, {
      tenantId: s.tenantId, actorType: "system", action: "goal.links_update", entityType: "goal", entityId: id,
      before: { linkedFolios: goal.linked_folios, linkedSips: goal.linked_sips },
      after: { folios, sips, by: "client_login", investorId: s.investorId },
    });
    return { status: 200 };
  });
  if (out.status !== 200) return NextResponse.json({ error: out.error }, { status: out.status });
  return NextResponse.json({ ok: true });
}
