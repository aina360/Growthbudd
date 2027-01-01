import { assertInvestorAccess, seesInsuranceClients } from "@/lib/investors/access";
import { stageFlavour } from "@/lib/blueprints/lead_to_client";
import { handleApiError } from "@/lib/api/error-handler";
/**
 * Investor blueprint endpoint.
 *
 *   GET /api/investors/[id]/blueprint
 *
 * Three render paths, in priority order:
 *
 *   1. Source lead exists (investor was converted from a lead) →
 *      return that lead's real blueprint instance. The bar shows the
 *      lead's actual position through the client-phase stages
 *      (Operations / Portal / Active).
 *
 *   2. Direct-import investor → return a SYNTHETIC stage view built
 *      live from the seeded `blueprint_stages` table. The lead-phase
 *      stages (1-10) carry status="skipped" so the UI greys them out;
 *      the client-phase stages (11-30) show the journey from Won Lead
 *      → Active Client with the investor pinned to "Active Client".
 *      Reading from the DB instead of hardcoding means we always
 *      reflect the *current* blueprint catalog (no stale stage names
 *      after a re-seed).
 *
 *   3. No blueprint seeded yet (rare — only on a fresh tenant) →
 *      404. The UI hides the bar.
 */

import { NextRequest, NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { ensureCatalogSeeded } from "@/lib/blueprints/poly-engine";
import { requireSession } from "@/lib/auth/session";
import { requireAny, can } from "@/lib/auth/rbac";
import { getStage } from "@/lib/blueprints/engine";
import type { Tx } from "@/db/client";
import { WCFW_STAGE_NAMES, wcfwIndex, wcfwPhase, type LeadFlow } from "@/lib/blueprints/wcfw-flow";
import { leadFlowOf } from "@/lib/blueprints/wcfw-flow-server";

export const dynamic = "force-dynamic";

/** Final stage in the client phase that direct-import investors are pinned to. */
const TERMINAL_KEY = "add_in_review_sheet";
/** Order cut-off — stages with order ≤ this are lead-phase. */
const LEAD_PHASE_LAST = 10;

/**
 * Synthetic stage view for a direct-import investor, built live from the
 * seeded blueprint_stages table.
 *
 * Returns the full graph (all 30 stages of the current SOP) with:
 *   - lead-phase stages (order ≤ LEAD_PHASE_LAST) → status "skipped"
 *   - client-phase stages → "done" up to TERMINAL_KEY, "current" at it,
 *     "upcoming" after (in practice nothing — it's the last stage).
 */
async function syntheticClientStageView(tx: Tx, flow: LeadFlow) {
  const r = await tx.execute(sql`
    SELECT stage_key, stage_name, description, stage_order, owner_role, sla_days
    FROM blueprint_stages bs
    WHERE bs.blueprint_id IN (
      SELECT id FROM blueprint_definitions WHERE module_name = 'leads' AND is_active = true LIMIT 1
    )
    ORDER BY bs.stage_order
  `);
  if (r.rows.length === 0) return null;

  const rows = r.rows.map((s: any) => ({
    key: s.stage_key as string,
    name: (flow === "wcfw" ? WCFW_STAGE_NAMES[s.stage_key as string] : undefined) ?? (s.stage_name as string),
    description: (s.description as string | null) ?? null,
    order: Number(s.stage_order),
    ownerRole: s.owner_role as string | null,
    slaDays: s.sla_days != null ? Number(s.sla_days) : null,
  }));
  // We Care's journey runs in its own order (lib/blueprints/wcfw-flow).
  const stages = flow === "wcfw" ? [...rows].sort((a, b) => wcfwIndex(a.key) - wcfwIndex(b.key) || a.order - b.order) : rows;

  const currentIdx = stages.findIndex((s) => s.key === TERMINAL_KEY);
  const current = stages[currentIdx >= 0 ? currentIdx : stages.length - 1];

  return {
    current: {
      key: current.key,
      name: current.name,
      description:
        "Imported directly — no lead-side onboarding journey on file. Client is in the review cycle.",
      ownerRole: current.ownerRole,
      order: current.order,
      slaDays: null,
      allowedActions: [] as string[],
      requiredFields: [] as string[],
      secondsInStage: 0,
      slaRemainingDays: null,
      isDelayed: false,
    },
    allStages: stages.map((s, i) => {
      const phase = (flow === "wcfw" ? wcfwPhase(s.key) : s.order <= LEAD_PHASE_LAST ? "lead" : "client") as "lead" | "client";
      const status =
        phase === "lead"
          ? "skipped"
          : i < currentIdx
            ? "done"
            : i === currentIdx
              ? "current"
              : "upcoming";
      return {
        key: s.key,
        name: s.name,
        order: s.order,
        status: status as "done" | "current" | "upcoming" | "skipped",
        phase,
        // Same stepper marker the engine path returns, so a directly-imported
        // client's rail draws loops and dead ends the same way a converted
        // lead's does.
        flavour: stageFlavour(s.key),
      };
    }),
    history: [] as any[],
    leadId: null,
    synthetic: true,
  };
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSession();
    await assertInvestorAccess(session, (await params).id);
    // Investor-data capability gate (marketing is excluded from investor.view.*).
    requireAny(session.roles, ["investor.view.all", "investor.view.assigned"], session.permissions);
    const viewAll = can(session.roles, "investor.view.all", session.permissions);
    const { id: investorId } = await params;
    const data = await withTenant(session.tenantId, async (tx) => {
      // Assigned-only roles may read just their own clients' journey. 404 (not
      // 403) so we don't leak which investor ids exist outside their book. In
      // the app, whoever may open the client (checked above) sees its journey.
      if (!viewAll && !session.mobile && !seesInsuranceClients(session)) {
        const own = await tx.execute(
          sql`SELECT 1 FROM investors WHERE id = ${investorId}::uuid AND tenant_id = ${session.tenantId}::uuid AND rm_id = ${session.userId}::uuid LIMIT 1` as any
        );
        if ((own.rows?.length ?? 0) === 0) {
          throw Object.assign(new Error("Not found"), { status: 404 });
        }
      }

      // Path 1: real blueprint via source lead
      const lead = await tx.execute(sql`
        SELECT id FROM leads WHERE converted_investor_id = ${investorId}::uuid AND insurance_product IS NULL LIMIT 1
      `);
      const leadId = (lead.rows[0] as any)?.id as string | undefined;
      if (leadId) {
        const view = await getStage(tx, session.tenantId, leadId);
        return { ...view, leadId, synthetic: false };
      }

      // Path 2: synthetic — DB-driven, always reflects current catalog
      const flow = await leadFlowOf(tx, session.tenantId);
      let view = await syntheticClientStageView(tx, flow);
      if (!view) {
        // A new firm that has not opened a journey yet: give it the standard steps now.
        await ensureCatalogSeeded(tx as any, session.tenantId);
        view = await syntheticClientStageView(tx, flow);
      }
      return view ? { ...view, flow } : null;
    });

    if (!data) {
      return NextResponse.json(
        { error: "No blueprint seeded yet for this tenant" },
        { status: 404 }
      );
    }
    return NextResponse.json(data);
  } catch (err: any) {
    return handleApiError(err);
  }
}
