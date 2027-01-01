import { handleApiError } from "@/lib/api/error-handler";
/**
 * Leads collection.
 *   GET  /api/leads
 *   POST /api/leads
 */

import { NextRequest, NextResponse } from "next/server";
import { v4 as uuid } from "uuid";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { withIdempotentMutation } from "@/lib/api/idempotent-mutation";
import { pickAssignee } from "@/lib/assignment/engine";
import { requireSession } from "@/lib/auth/session";
import { require as requireCap, requireAny } from "@/lib/auth/rbac";
import { assertActiveLicense, assertModuleEnabled } from "@/lib/auth/license";
import { recordAudit, clientMetaFromHeaders } from "@/lib/audit";
import { pickRmForNewLead } from "@/lib/leads/assign";
import { canEditAllLeads, leadScopeCondition, leadScopeSql, requireLeadView } from "@/lib/leads/access";
import { users } from "@/db/schema";
import {
  normalizeEmail,
  normalizeLeadSource,
  normalizePan,
  normalizePhoneLast10,
} from "@/lib/leads/normalize";
import { leads, eventsOutbox, tasks } from "@/db/schema";
import { scoreFields } from "@/lib/leads/score";
import { leadAmountInput } from "@/lib/leads/amount";
import { loadCustomFieldDefs, sanitizeCustomFields } from "@/lib/custom-fields/values";
import { LEAD_PIPELINE_STAGE_VALUES } from "@/lib/leads/stages";
import { WCFW_PIPELINE_STAGE_VALUES } from "@/lib/blueprints/wcfw-flow";
import { leadFlowOf } from "@/lib/blueprints/wcfw-flow-server";
import { dayTileSql, parseDayTile } from "@/lib/mobile/day-list";
import { panInput } from "@/lib/leads/pan-field";
import { LEAD_PRODUCTS, POLICY_NATURES } from "@/lib/insurance/leads/core";
import { clientForLead } from "@/lib/insurance/leads/cross-sell";
import { hasInsuranceLeads } from "@/lib/insurance/leads/service";
import { leadFieldFilterConds } from "@/lib/leads/field-filters";
import { fieldDefs } from "@/lib/mobile/list-filters";
import { leadOpenSql, leadWhere } from "@/lib/metrics";
import { autoTasksOn } from "@/lib/tasks/auto";
import { leadTeamStripEnabled } from "@/lib/leads/team-strip";
import { teamCountChips } from "@/lib/mobile/team-counts";
import { nameMatches, orPhoneMatches } from "@/lib/search/match";
import { assertOwnLeadProduct } from "@/lib/insurance/staff-line";

export const dynamic = "force-dynamic";

const CreateBody = z.object({
  name: z.string().min(2).max(120),
  email: z.string().email().optional().or(z.literal("")),
  phone: z.string().optional(),
  pan: panInput,
  city: z.string().optional(),
  // Optional lead photo — storage key (general kind) or URL. Never required.
  avatarUrl: z.string().max(500).optional(),
  source: z
    .enum([
      // Spec-canonical (10)
      "referral", "website", "social_media", "webinar", "seminar",
      "walk_in", "existing_client", "google", "cold_call", "other",
      // Legacy
      "meta_ads", "google_ads", "linkedin", "youtube", "event", "manual",
    ])
    .default("manual"),
  sourceCampaign: z.string().optional(),
  intendedAmount: z.string().optional(),
  /** Canonical pipeline value in rupees (preferred over the free-text amount). */
  expectedBusinessAmount: z.number().min(0).max(1e12).optional(),
  aumPotential: z.enum(["under_10l", "10l_50l", "50l_2cr", "hni_2cr_plus"]).optional(),
  leadType: z.enum(["individual", "hni", "nri", "huf", "corporate", "minor"]).optional(),
  /** Products of interest (multi). The column already existed — now captured. */
  interestProducts: z.array(z.string().max(60)).max(20).optional(),
  occupation: z.string().max(120).optional(),
  currentInvestments: z.array(z.string().max(60)).max(20).optional(),
  altPhone: z.string().max(20).optional(),
  altEmail: z.string().email().optional().or(z.literal("")),
  /** First follow-up moment — sets next_follow_up_at + spawns a follow-up task. */
  followUpDate: z.string().datetime().optional().or(z.literal("")),
  notes: z.string().optional(),
  ownerId: z.string().uuid().optional(),
  /** When source is 'referral' or 'existing_client' — link to the referrer in the Clients module. */
  referredByInvestorId: z.string().uuid().optional(),
  referredByName: z.string().max(200).optional(),
  /** When sourced by a channel partner — drives commission split on conversion. */
  subDistributorId: z.string().uuid().optional(),
  /** MFD-defined custom fields — sanitized against the firm's definitions. */
  customFields: z.record(z.string(), z.any()).optional(),
  /** Insurance leads (flag insuranceLeads); ignored for any other firm. */
  insuranceProduct: z.enum(LEAD_PRODUCTS as [string, ...string[]]).optional(),
  policyNature: z.enum(POLICY_NATURES).optional(),
  companyName: z.string().trim().max(200).optional(),
  /** The existing client an insurance lead is for: their name and contacts go on it. */
  clientInvestorId: z.string().uuid().optional(),
});

// The stages the Leads module shows — the web page's own list (lib/leads/stages),
// so this API can never drift from it again. A hand-kept copy here lacked
// "proposal_sent", which made every lead at Proposal Sent vanish from the app.
const LEAD_PHASE_STAGES = LEAD_PIPELINE_STAGE_VALUES;

export async function GET(req: NextRequest) {
  try {
    const session = await requireSession();
    await assertModuleEnabled(session.tenantId, "lead_management", session.roles);
    requireLeadView(session);

    const url = new URL(req.url);
    const g = (k: string) => url.searchParams.get(k) ?? "";
    const csv = (v: string) => v.split(",").filter(Boolean);
    const q = g("q").trim();
    const stageFilter = csv(g("stage"));
    const sourceFilter = csv(g("source"));
    const ownerFilter = csv(g("owner"));
    const qf = {
      mine: g("mine") === "1", unassigned: g("unassigned") === "1", hot: g("hot") === "1",
      stuck: g("stuck") === "1", followup_today: g("followup_today") === "1",
      followup_overdue: g("followup_overdue") === "1", new_week: g("new_week") === "1",
    };
    const createdFrom = g("created_from"), createdTo = g("created_to");
    const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);
    const sortKey = g("sort") === "recent" ? "recent" : g("sort") === "created" ? "created" : "score";
    const dirSql = sql.raw(g("dir") === "asc" ? "ASC" : "DESC");
    const page = Math.max(1, Number(g("page") || "1") || 1);
    const limit = Math.min(400, Math.max(1, Number(g("limit") || "50") || 50));
    // ?team=1 — not the list but each person's count of it (the web's "Leads by team member").
    const wantTeam = g("team") === "1";
    if (wantTeam && !(await leadTeamStripEnabled(session))) return NextResponse.json({ team: [] });

    const result = await withTenant(
      session.tenantId,
      async (tx) => {
        // We Care's journey keeps documents … first transaction on the lead.
        const shown = (await leadFlowOf(tx, session.tenantId)) === "wcfw" ? WCFW_PIPELINE_STAGE_VALUES : LEAD_PHASE_STAGES;
        const conds: any[] = [
          sql`leads.stage IN (${sql.join(shown.map((s) => sql`${s}`), sql`, `)})`,
          sql`leads.lost_reason IS DISTINCT FROM '__deleted__'`,
          sql`leads.converted_investor_id IS NULL`,
          leadScopeSql(session, "leads"),
        ];
        if (q) conds.push(sql`(${nameMatches(sql`leads.name`, q)} OR leads.phone ILIKE ${`%${q}%`}${orPhoneMatches(sql`leads.phone`, q)} OR leads.email ILIKE ${`%${q}%`} OR leads.company_name ILIKE ${`%${q}%`} OR leads.insurance_product ILIKE ${`%${q}%`} OR users.name ILIKE ${`%${q}%`})`);
        if (stageFilter.length) conds.push(sql`leads.stage IN (${sql.join(stageFilter.map((v) => sql`${v}`), sql`, `)})`);
        if (sourceFilter.length) conds.push(sql`leads.source IN (${sql.join(sourceFilter.map((v) => sql`${v}`), sql`, `)})`);
        if (ownerFilter.length && !wantTeam) conds.push(sql`leads.owner_id IN (${sql.join(ownerFilter.map((v) => sql`${v}::uuid`), sql`, `)})`);
        if (qf.mine) conds.push(sql`leads.owner_id = ${session.userId}::uuid`);
        if (qf.unassigned) conds.push(sql`leads.owner_id IS NULL`);
        if (qf.hot) conds.push(sql`leads.score_band = 'hot'`);
        if (qf.stuck) conds.push(sql`COALESCE(leads.stage_changed_at, leads.updated_at, leads.created_at) < now() - interval '14 days'`);
        // A lost lead has no follow-up left to do.
        if (qf.followup_today || qf.followup_overdue) conds.push(leadOpenSql("leads"));
        if (qf.followup_today) conds.push(sql`(leads.next_follow_up_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date`);
        // The app Home's "Open Leads" (1) and "Follow-ups due" (due), by the rule of getOpenLeads (lib/metrics/leads).
        if (g("open") === "1" || g("open") === "due") conds.push(leadOpenSql("leads"));
        if (g("open") === "due") conds.push(sql`(leads.next_follow_up_at AT TIME ZONE 'Asia/Kolkata')::date <= (now() AT TIME ZONE 'Asia/Kolkata')::date`);
        if (qf.followup_overdue) conds.push(sql`leads.next_follow_up_at IS NOT NULL AND leads.next_follow_up_at < now()`);
        if (qf.new_week) conds.push(sql`leads.created_at >= now() - interval '7 days'`);
        if (isDate(createdFrom)) conds.push(sql`leads.created_at >= ${createdFrom}::date`);
        if (isDate(createdTo)) conds.push(sql`leads.created_at < (${createdTo}::date + interval '1 day')`);
        const day = parseDayTile(g("my_day"), "leads");
        if (day) conds.push(await dayTileSql(tx, session, day.tile, day.date, "leads"));
        // Every other lead field's filter, under the page's own keys (GET /api/mobile/filters lists them).
        const sp = Object.fromEntries(url.searchParams);
        const branchIds = csv(g("branch")).filter((v) => /^[0-9a-f-]{36}$/i.test(v));
        if (branchIds.length) conds.push(leadWhere({ tenantId: session.tenantId, branchIds }, "leads"));
        conds.push(...leadFieldFilterConds(sp, Object.keys(sp).some((k) => k.startsWith("cf_")) ? await fieldDefs(tx, session.tenantId, "lead") : []));
        const whereClause = sql.join(conds, sql` AND `);
        if (wantTeam) {
          const perPerson = await tx.select({ id: leads.ownerId, n: sql<number>`count(*)::int` }).from(leads)
            .leftJoin(users, eq(users.id, leads.ownerId)).where(whereClause).groupBy(leads.ownerId);
          return { team: await teamCountChips(tx, session.tenantId, perPerson), rows: [], total: 0 };
        }

        const orderBy = sortKey === "recent" ? sql`leads.updated_at ${dirSql}, leads.id` : sortKey === "created" ? sql`leads.created_at ${dirSql}, leads.id` : sql`leads.lead_score ${dirSql}, leads.updated_at DESC, leads.id`;

        const totalRes = await tx.select({ c: sql<number>`count(*)::int` }).from(leads).leftJoin(users, eq(users.id, leads.ownerId)).where(whereClause as any);
        const rows = await tx
          .select({ lead: leads, owner: users.name })
          .from(leads)
          .leftJoin(users, eq(users.id, leads.ownerId))
          .where(whereClause as any)
          .orderBy(orderBy as any)
          .limit(limit)
          .offset((page - 1) * limit);

        return { rows: rows.map((r) => ({ ...r.lead, ownerName: r.owner })), total: Number(totalRes[0]?.c ?? 0) };
      },
      { userId: session.userId, branchId: session.branchId, roles: session.roles }
    );

    if (wantTeam) return NextResponse.json({ team: result.team ?? [] });
    return NextResponse.json({ leads: result.rows, total: result.total, page, limit });
  } catch (err: any) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    // Allow lead.edit.all (marketing) OR lead.edit.assigned (rm). Owner
    // always wins via the can() override. branch_head doesn't have a
    // dedicated lead-edit cap in the matrix — treat as edit.assigned.
    requireAny(session.roles, ["lead.edit.all", "lead.edit.assigned"], session.permissions);
    await assertModuleEnabled(session.tenantId, "lead_management", session.roles);
    await assertActiveLicense(session.tenantId, session.roles);

    const parse = CreateBody.safeParse(await req.json().catch(() => ({})));
    if (!parse.success) return NextResponse.json({ error: "invalid body", issues: parse.error.issues }, { status: 400 });
    const body = parse.data;
    if ((body.insuranceProduct || body.policyNature || body.companyName || body.clientInvestorId) && !(await hasInsuranceLeads(session))) {
      delete body.insuranceProduct; delete body.policyNature; delete body.companyName; delete body.clientInvestorId;
    }
    if (body.clientInvestorId && !body.insuranceProduct) return NextResponse.json({ error: "Choose the insurance product." }, { status: 400 });
    assertOwnLeadProduct(session, body.insuranceProduct);

    const id = uuid();
    const clientMeta = clientMetaFromHeaders(req.headers);
    let assignedOwnerId: string | null = null;
    let assignedVia: "manual" | "round_robin" | "creator" = "creator";

    const result = await withIdempotentMutation(session, req, body, async (tx) => {
      const client = body.clientInvestorId ? await clientForLead(tx, session, body.clientInvestorId, body.insuranceProduct!) : null;
      if (client) Object.assign(body, { name: client.name, email: client.email, phone: client.phone });
      // Resolve owner: explicit body.ownerId wins; otherwise auto-assign to an
      // RM via least-loaded round-robin; otherwise fall back to the creator.
      if (body.ownerId && (canEditAllLeads(session) || (session.mobile && session.roles.includes("rm")))) {
        const recipient = (await tx.execute(sql`SELECT id, branch_id FROM users WHERE tenant_id = ${session.tenantId}::uuid
          AND id = ${body.ownerId}::uuid AND status = 'active'`)).rows[0];
        if (!recipient) throw Object.assign(new Error("Choose an active team member in this firm"), { status: 400 });
        if (session.mobile && !session.roles.some(r => ["owner", "ops", "back_office"].includes(r)) && body.ownerId !== session.userId
          && (!session.branchId || recipient.branch_id !== session.branchId)) throw Object.assign(new Error("You may assign leads only within your branch"), { status: 403 });
        assignedOwnerId = body.ownerId;
        assignedVia = "manual";
      } else if (!canEditAllLeads(session) || (session.mobile && !session.roles.some(r => ["owner", "ops", "back_office"].includes(r)))) {
        assignedOwnerId = session.userId;
        assignedVia = "creator";
      } else if (body.insuranceProduct) {
        // Not shared out among the investment RMs: the client's own RM, else whoever took it.
        assignedOwnerId = client?.rmId ?? session.userId;
        assignedVia = "creator";
      } else {
        // Configurable Assignment Rules win when defined; else the built-in
        // least-loaded picker; else the creator.
        const rulePick = await pickAssignee(tx, {
          tenantId: session.tenantId,
          subjectType: "lead",
          record: { source: body.source },
        });
        if (rulePick) {
          assignedOwnerId = rulePick;
          assignedVia = "round_robin";
        } else {
          const picked = await pickRmForNewLead(tx, {
            branchId: session.branchId ?? null,
            strategy: "least_loaded",
            excludeUserId: session.roles.includes("rm") ? null : session.userId,
          });
          if (picked) {
            assignedOwnerId = picked;
            assignedVia = "round_robin";
          } else {
            assignedOwnerId = session.userId;
            assignedVia = "creator";
          }
        }
      }

      // Mobile branch visibility follows the assigned RM, including entries
      // made by a firm-wide Operations user for a different branch.
      let assignedBranchId = client?.branchId ?? session.branchId;
      if (session.mobile && assignedOwnerId) {
        const assigned = (await tx.execute(sql`SELECT branch_id FROM users
          WHERE tenant_id = ${session.tenantId}::uuid AND id = ${assignedOwnerId}::uuid`)).rows[0];
        assignedBranchId = assigned?.branch_id as string | undefined;
      }

      // Canonical pipeline value wins; keep intended_amount populated (from it)
      // so legacy scoring + old readers keep working.
      const intendedAmount =
        leadAmountInput(body.intendedAmount) ??
        (body.expectedBusinessAmount != null ? String(body.expectedBusinessAmount) : null);
      const followUpAt =
        body.followUpDate && body.followUpDate !== "" ? new Date(body.followUpDate) : null;

      // Sanitize firm custom fields against their definitions before storing.
      const cfDefs = await loadCustomFieldDefs(tx, session.tenantId, "lead");
      const customFields = sanitizeCustomFields(cfDefs, body.customFields);

      const inserted = await tx
        .insert(leads)
        .values({
          id,
          tenantId: session.tenantId,
          branchId: assignedBranchId,
          name: body.name,
          email: body.email || null,
          emailNormalized: normalizeEmail(body.email),
          phone: body.phone || null,
          phoneNormalized: normalizePhoneLast10(body.phone),
          pan: normalizePan(body.pan),
          city: body.city || null,
          avatarUrl: body.avatarUrl || null,
          source: normalizeLeadSource(body.source),
          sourceCampaign: body.sourceCampaign || null,
          stage: "new",
          // A lead the insurance team enters is an insurance lead.
          ...(body.insuranceProduct || (session.roles.length && session.roles.every((r) => r === "insurance_team")) ? { pipeline: "insurance" } : {}),
          insuranceProduct: body.insuranceProduct ?? null,
          policyNature: body.insuranceProduct ? body.policyNature ?? "New" : null,
          companyName: body.companyName || null,
          clientInvestorId: body.clientInvestorId ?? null,
          stageChangedAt: new Date(),
          intendedAmount,
          expectedBusinessAmount:
            body.expectedBusinessAmount != null ? String(body.expectedBusinessAmount) : null,
          aumPotential: body.aumPotential ?? null,
          leadType: body.leadType ?? null,
          interestProducts: body.interestProducts ?? [],
          profile: {
            ...(body.occupation ? { occupation: body.occupation } : {}),
            ...(body.currentInvestments?.length ? { currentInvestments: body.currentInvestments } : {}),
          },
          altPhone: body.altPhone || null,
          altEmail: body.altEmail || null,
          nextFollowUpAt: followUpAt,
          notes: body.notes,
          ownerId: assignedOwnerId,
          referredByInvestorId: body.referredByInvestorId ?? null,
          referredByName: body.referredByName ?? null,
          subDistributorId: body.subDistributorId ?? null,
          customFields: Object.keys(customFields).length ? customFields : null,
          // Deterministic initial score from the captured signals.
          ...scoreFields({
            source: normalizeLeadSource(body.source),
            stage: "new",
            intendedAmount,
            stageChangedAt: new Date(),
            email: body.email || null,
            phone: body.phone || null,
            pan: normalizePan(body.pan),
          }),
        } as any)
        .returning();

      // First follow-up — set on the lead above + spawn a task the RM sees in
      // their queue (mirrors how the call-outcome flow creates follow-ups).
      if (followUpAt && !Number.isNaN(followUpAt.getTime())) {
        if (await autoTasksOn(tx, session.tenantId)) {
          await tx.insert(tasks).values({
            tenantId: session.tenantId,
            subjectType: "lead",
            subjectId: id,
            relatedLeadId: id,
            type: "follow_up",
            title: `Follow-up: ${body.name}`,
            description: body.notes ?? null,
            priority: "normal",
            status: "open",
            assigneeId: assignedOwnerId ?? session.userId,
            createdById: session.userId,
            department: "sales",
            dueAt: followUpAt,
          } as any);
        }
      }

      await tx.insert(eventsOutbox).values({
        tenantId: session.tenantId,
        kind: "lead.created",
        entityType: "lead",
        entityId: id,
        after: inserted[0] as any,
        meta: { userId: session.userId, assignedVia, assignedOwnerId } as any,
      } as any);

      await recordAudit(tx, {
        tenantId: session.tenantId,
        actorUserId: session.userId,
        action: "lead.create",
        entityType: "lead",
        entityId: id,
        after: { name: body.name, source: body.source, stage: "new", ownerId: assignedOwnerId, assignedVia },
        ...clientMeta,
      });
      return { id, ownerId: assignedOwnerId, assignedVia };
    });

    return NextResponse.json(result, { status: 201 });
  } catch (err: any) {
    return handleApiError(err);
  }
}
