/**
 * "Pending steps" in the mobile app (GET /api/mobile/steps, 2026-12-31): every
 * lead and every client still on their journey, by the step they stand at and
 * how long they have been there, longest first. The app names the next button
 * itself and opens the lead or the client, where the journey card is.
 *
 *   - A lead shows until it is lost or converted; a converted one shows as the
 *     client it became, until its onboarding is finished. One with no journey on
 *     record (an imported lead) is an active client, as on the CRM's Clients board.
 *   - What waits for a day still to come is "later", not pending: a call-back
 *     whose follow-up is after today, a meeting that has not happened yet.
 *   - Who sees what is the app's own lists' rule (leadScopeSql on the lead,
 *     investorScopeSql on the client). `mine` only narrows it.
 */

import { sql, type SQL } from "drizzle-orm";
import type { Tx } from "@/db/client";
import type { SessionUser } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { LEAD_TO_CLIENT_STAGES, leadPhaseOf, stageDisposition } from "@/lib/blueprints/lead_to_client";
import { leadFlowOf } from "@/lib/blueprints/wcfw-flow-server";
import { wcfwPhase, WCFW_STAGE_NAMES, type LeadFlow } from "@/lib/blueprints/wcfw-flow";
import { investorScopeSql } from "@/lib/investors/access";
import { canViewAllLeads, isLeadBranchScoped, leadScopeSql } from "@/lib/leads/access";
import { aliveClient } from "@/lib/metrics/scope";
import { TASK_TODAY_START } from "@/lib/tasks/due-sql";

export const STEP_ROWS = 200;

/** Steps where nothing is left to do, and the older names of a lost lead. */
export const CLOSED_STEPS: readonly string[] = [
  ...LEAD_TO_CLIENT_STAGES.map((s) => s.key).filter((k) => stageDisposition(k) !== "in_progress"),
  "insurance_policy_issued", "lost", "not_interested", "cold", "__deleted__",
];

export type PendingStep = { key: string; name: string | null; phase: "lead" | "client"; pending: number; later: number };
export type PendingRow = {
  leadId: string; investorId: string | null; name: string | null; phone: string | null; ownerName: string | null;
  pipeline: string | null; step: string; stepName: string | null; since: string | null; until: string | null;
};
export type PendingSteps = { flow: LeadFlow; wider: boolean; steps: PendingStep[]; rows: PendingRow[]; total: number };

const texts = (list: readonly string[]) => sql.join(list.map((k) => sql`${k}`), sql`, `);

/** Does this person's list hold other people's leads too (so "Mine" means something)? */
export function seesOthersSteps(s: SessionUser): boolean {
  const leads = can(s.roles, "lead.view.all", s.permissions) || can(s.roles, "lead.view.assigned", s.permissions);
  return leads && (canViewAllLeads(s) || isLeadBranchScoped(s));
}

export async function loadPendingSteps(
  tx: Tx, s: SessionUser,
  opts: { mine: boolean; later: boolean; step: string | null; /** The counts only (Home). */ countOnly?: boolean },
): Promise<PendingSteps> {
  const sees = (a: "investor" | "lead") => can(s.roles, `${a}.view.all`, s.permissions) || can(s.roles, `${a}.view.assigned`, s.permissions);
  const leadScope: SQL = sees("lead") ? leadScopeSql(s, "l") : sql`FALSE`;
  const clientScope: SQL = sees("investor") ? await investorScopeSql(tx, s, "inv") : sql`FALSE`;
  const mineLead = opts.mine ? sql`AND l.owner_id = ${s.userId}::uuid` : sql``;
  const mineClient = opts.mine ? sql`AND inv.rm_id = ${s.userId}::uuid` : sql``;
  const flow = await leadFlowOf(tx, s.tenantId);

  // One row per open journey. `until` is the day it waits for, when that is still to come.
  const open = sql`
    SELECT l.id AS lead_id, inv.id AS investor_id, COALESCE(inv.name, l.name) AS name,
           CASE WHEN inv.id IS NULL THEN l.phone ELSE inv.phone END AS phone,
           u.name AS owner_name, l.pipeline,
           COALESCE(i.current_stage_key, l.stage) AS step, st.stage_name AS step_name, st.stage_order AS step_order,
           COALESCE(i.stage_entered_at, l.stage_changed_at, l.created_at) AS since,
           CASE
             WHEN COALESCE(i.current_stage_key, l.stage) IN ('call_back_later', 'call_not_connected', 'contact_in_future')
              AND l.next_follow_up_at >= ${TASK_TODAY_START} + interval '1 day' THEN l.next_follow_up_at
             WHEN COALESCE(i.current_stage_key, l.stage) = 'meeting_scheduled' THEN (
               SELECT min(m.meeting_date) FROM review_meetings m
                WHERE m.tenant_id = ${s.tenantId}::uuid AND m.lead_id = l.id AND m.meeting_date > now()
                  AND m.status IN ('scheduled', 'confirmed'))
           END AS until
      FROM leads l
      LEFT JOIN lead_blueprint_instances i ON i.tenant_id = ${s.tenantId}::uuid AND i.lead_id = l.id
      LEFT JOIN blueprint_stages st ON st.blueprint_id = i.blueprint_id AND st.stage_key = i.current_stage_key
      LEFT JOIN investors inv ON inv.tenant_id = ${s.tenantId}::uuid AND inv.id = l.converted_investor_id
      LEFT JOIN users u ON u.tenant_id = ${s.tenantId}::uuid AND u.id = COALESCE(inv.rm_id, l.owner_id)
     WHERE l.tenant_id = ${s.tenantId}::uuid
       AND COALESCE(l.lost_reason, '') <> '__deleted__'
       AND COALESCE(i.current_stage_key, l.stage, 'new') NOT IN (${texts(CLOSED_STEPS)})
       AND ((l.converted_investor_id IS NULL AND ${leadScope} ${mineLead})
         OR (inv.id IS NOT NULL AND i.current_stage_key IS NOT NULL AND ${aliveClient("inv")} AND ${clientScope} ${mineClient}))`;

  const counted = (await tx.execute(sql`
    WITH w AS (${open})
    SELECT COALESCE(step, 'new') AS key, max(step_name) AS name, max(step_order)::int AS ord,
           count(*) FILTER (WHERE until IS NULL)::int AS pending, count(*) FILTER (WHERE until IS NOT NULL)::int AS later
      FROM w GROUP BY 1`)).rows as Array<{ key: string; name: string | null; ord: number | null; pending: number; later: number }>;

  const nameOf = (key: string, name: string | null) => (flow === "wcfw" ? WCFW_STAGE_NAMES[key] ?? name : name);
  const place = (r: { key: string; ord: number | null }) => LEAD_TO_CLIENT_STAGES.find((x) => x.key === r.key)?.order ?? r.ord ?? 999;
  const steps = counted
    .sort((a, b) => place(a) - place(b))
    .map((r): PendingStep => ({
      key: r.key, name: nameOf(r.key, r.name),
      phase: flow === "wcfw" ? wcfwPhase(r.key) : leadPhaseOf(r.key, r.ord),
      pending: Number(r.pending), later: Number(r.later),
    }));

  const rows = opts.countOnly ? [] : (await tx.execute(sql`
    WITH w AS (${open})
    SELECT lead_id::text AS "leadId", investor_id::text AS "investorId", name, phone, owner_name AS "ownerName", pipeline,
           COALESCE(step, 'new') AS step, step_name AS "stepName", since, until
      FROM w
     WHERE until IS ${opts.later ? sql`NOT NULL` : sql`NULL`}
       ${opts.step ? sql`AND COALESCE(step, 'new') = ${opts.step}` : sql``}
     ORDER BY ${opts.later ? sql`until ASC` : sql`since ASC NULLS FIRST`}, lead_id
     LIMIT ${STEP_ROWS}`)).rows as Array<Omit<PendingRow, "since" | "until"> & { since: string | Date | null; until: string | Date | null }>;

  const iso = (v: string | Date | null) => (v ? new Date(v).toISOString() : null);
  return {
    flow, wider: seesOthersSteps(s), steps,
    rows: rows.map((r) => ({ ...r, stepName: nameOf(r.step, r.stepName), since: iso(r.since), until: iso(r.until) })),
    total: steps.filter((x) => !opts.step || x.key === opts.step).reduce((n, x) => n + (opts.later ? x.later : x.pending), 0),
  };
}
