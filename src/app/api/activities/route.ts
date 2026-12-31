import { handleApiError } from "@/lib/api/error-handler";
/**
 * Activities — the unified interaction log (Sanchay "Calls" + "Check In").
 *
 *   GET  /api/activities   — list (RLS-scoped). Filters: kind, subjectType,
 *                            subjectId, mine, q, from/to.
 *   POST /api/activities   — log a call / visit / note against a client,
 *                            lead, or family. subjectName/Phone are resolved
 *                            server-side from the subject record.
 *
 * Listing is firm-wide for managers (owner/branch_head/compliance) and
 * own-logged for everyone else, mirroring the other activity surfaces.
 */

import { after, NextRequest, NextResponse } from "next/server";
import { v4 as uuid } from "uuid";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { withIdempotentMutation } from "@/lib/api/idempotent-mutation";
import { requireSession, type SessionUser } from "@/lib/auth/session";
import { loadTenantLicense } from "@/lib/auth/license";
import { asksForFeedback, CONTACT_FAILED, sendVisitFeedbackEmail, VISIT_FEEDBACK_FLAG } from "@/lib/activities/visit-feedback";
import { can } from "@/lib/auth/rbac";
import { mobileActivityScope, mobileFirmAccess } from "@/lib/mobile/access";
import { recordAudit, clientMetaFromHeaders } from "@/lib/audit";
import { getClientHealth } from "@/lib/metrics/health";
import { recordLeadContact } from "@/lib/leads/log-contact";
import {
  ACTIVITY_KINDS,
  ACTIVITY_DIRECTIONS,
  ACTIVITY_STATUSES,
  ACTIVITY_SUBJECT_TYPES,
  activities,
} from "@/db/schema";
import { activityScopeSql } from "@/lib/activities/scope";
import { loadViewableInvestor } from "@/lib/investors/access";
import { loadViewableLead } from "@/lib/leads/access";
import { CALL_PURPOSE_KEYS, CALL_RESULT_KEYS } from "@/lib/activities/call-fields";
import { dayTileSql, parseDayTile } from "@/lib/mobile/day-list";

export const dynamic = "force-dynamic";

const Body = z.object({
  subjectType: z.enum(ACTIVITY_SUBJECT_TYPES),
  subjectId: z.string().uuid(),
  kind: z.enum(ACTIVITY_KINDS).default("call"),
  // A visit has no direction: the Log a call form sends null for it, which
  // `.optional()` alone refused as "invalid body" (the edit route already
  // took null).
  direction: z.enum(ACTIVITY_DIRECTIONS).nullable().optional(),
  status: z.enum(ACTIVITY_STATUSES).nullable().optional(),
  subject: z.string().max(200).optional(),
  notes: z.string().max(4000).optional(),
  occurredAt: z.string().datetime().optional(),
  durationSec: z.number().int().min(0).max(86400).optional(),
  geoLat: z.number().min(-90).max(90).optional(),
  geoLng: z.number().min(-180).max(180).optional(),
  locationLabel: z.string().max(200).optional(),
  nextFollowupAt: z.string().datetime().optional(),
  /** Why the call was made and what the client said (lib/activities/call-fields). */
  purpose: z.enum(CALL_PURPOSE_KEYS).optional(),
  result: z.enum(CALL_RESULT_KEYS).optional(),
  /** The call's owner when someone other than the person logging it — an active team member. */
  ownerUserId: z.string().uuid().optional(),
});

/** Firms with the switch email the client the feedback form, once the response has gone. */
async function feedbackEmailAfter(session: SessionUser, investorId: string, activityId: string) {
  try {
    const license = await loadTenantLicense(session.tenantId, session.roles);
    if (license.featureFlags?.[VISIT_FEEDBACK_FLAG] !== true) return;
    const send = () => sendVisitFeedbackEmail({ tenantId: session.tenantId, investorId, activityId, userId: session.userId });
    try {
      after(send);
    } catch {
      await send(); // no request to wait behind (a direct call)
    }
  } catch (e) {
    console.warn("[activities] feedback email not sent:", (e as Error)?.message);
  }
}

export async function GET(req: NextRequest) {
  try {
    const session = await requireSession();
    const firmWide = can(session.roles, "dashboard.view.owner", (session as any).permissions);
    const sp = req.nextUrl.searchParams;
    const kind = (sp.get("kind") ?? "").split(",").filter(Boolean);
    const subjectType = sp.get("subjectType") ?? "";
    const subjectId = sp.get("subjectId") ?? "";
    const mine = sp.get("mine") === "1";
    const q = (sp.get("q") ?? "").trim();
    const from = sp.get("from") ?? "";
    const to = sp.get("to") ?? "";
    const direction = sp.get("direction") || undefined;
    const status = sp.get("status") || undefined;
    if ((direction && !z.enum(ACTIVITY_DIRECTIONS).safeParse(direction).success) || (status && !z.enum(ACTIVITY_STATUSES).safeParse(status).success)) {
      return NextResponse.json({ error: "Invalid call filter" }, { status: 400 });
    }
    const needsNotes = sp.get("needsNotes") === "1";

    const data = await withTenant(
      session.tenantId,
      async (tx) => {
        const conds: any[] = [sql`a.tenant_id = ${session.tenantId}::uuid`];
        if (session.mobile) conds.push(mobileActivityScope(session));
        if (kind.length) conds.push(sql`a.kind IN (${sql.join(kind.map((k) => sql`${k}`), sql`, `)})`);
        if (direction) conds.push(sql`a.direction = ${direction}`);
        if (status) conds.push(sql`a.status = ${status}`);
        if (needsNotes) conds.push(sql`btrim(COALESCE(a.notes, '')) = ''`);
        if (subjectType) conds.push(sql`a.subject_type = ${subjectType}`);
        if (subjectId) conds.push(sql`a.subject_id = ${subjectId}::uuid`);
        if (q) conds.push(sql`(a.subject_name ILIKE ${`%${q}%`} OR a.subject ILIKE ${`%${q}%`} OR a.notes ILIKE ${`%${q}%`})`);
        if (from) conds.push(sql`a.occurred_at >= ${from}::timestamptz`);
        // End of the India day (a bare date would be midnight UTC = 05:30 IST).
        if (to) conds.push(sql`a.occurred_at < ((${to}::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')`);
        const day = parseDayTile(sp.get("my_day"), "calls");
        if (day) conds.push(await dayTileSql(tx, session, day.tile, day.date, "a"));
        if (mine || (!session.mobile && !firmWide)) conds.push(sql`a.owner_user_id = ${session.userId}::uuid`);
        // Own entries, or (firm-wide) entries whose client / lead / family is
        // in the viewer's scope (lib/activities/scope.ts).
        const actScope = await activityScopeSql(tx, session, "a");
        conds.push(actScope);
        const whereSql = sql`WHERE ${sql.join(conds, sql` AND `)}`;

        const r = await tx.execute(sql`
          SELECT a.id, a.subject_type, a.subject_id, a.subject_name, a.subject_phone,
                 a.kind, a.direction, a.status, a.subject, a.notes, a.occurred_at,
                 a.duration_sec, a.location_label, a.next_followup_at, a.owner_user_id,
                 u.name AS owner_name
          FROM activities a
          LEFT JOIN users u ON u.id = a.owner_user_id
          ${whereSql}
          ORDER BY a.occurred_at DESC, a.id
          LIMIT 300
        `);

        // KPI ribbon — over the tenant (+ own-logged) scope only, mirroring web.
        const scope = session.mobile ? sql` AND ${mobileActivityScope(session, "activities")}` : mine || !firmWide ? sql` AND owner_user_id = ${session.userId}::uuid` : sql``;
        const statsRes = await tx.execute(sql`
          SELECT
            COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE kind = 'call' AND (occurred_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date)::int AS calls_today,
            COUNT(*) FILTER (WHERE kind = 'visit' AND (occurred_at AT TIME ZONE 'Asia/Kolkata')::date >= (now() AT TIME ZONE 'Asia/Kolkata')::date - 6)::int AS visits_week,
            COUNT(*) FILTER (WHERE next_followup_at IS NOT NULL AND (next_followup_at AT TIME ZONE 'Asia/Kolkata')::date <= (now() AT TIME ZONE 'Asia/Kolkata')::date)::int AS followups_due
          FROM activities WHERE tenant_id = ${session.tenantId}::uuid${scope} AND ${await activityScopeSql(tx, session, "activities")}
        `);
        return { activities: r.rows as any[], stats: (statsRes.rows[0] ?? {}) as any };
      },
      { userId: session.userId, branchId: session.branchId, roles: session.roles }
    );
    return NextResponse.json({ activities: data.activities, stats: data.stats });
  } catch (err: any) {
    return handleApiError(err);
  }
}

/** Resolve a denormalised name + phone for the polymorphic subject. */
function subjectLookupSql(subjectType: string, subjectId: string) {
  if (subjectType === "investor")
    return sql`SELECT name, phone, rm_id, branch_id FROM investors WHERE id = ${subjectId}::uuid LIMIT 1`;
  if (subjectType === "lead")
    return sql`SELECT name, phone, owner_id, branch_id FROM leads WHERE id = ${subjectId}::uuid LIMIT 1`;
  return sql`SELECT COALESCE(family_name, head_name) AS name, NULL::text AS phone, NULL::uuid AS owner_id FROM families WHERE id = ${subjectId}::uuid LIMIT 1`;
}

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    const parse = Body.safeParse(await req.json().catch(() => ({})));
    if (!parse.success) return NextResponse.json({ error: "invalid body", issues: parse.error.issues }, { status: 400 });
    const b = parse.data;
    const meta = clientMetaFromHeaders(req.headers);
    const id = uuid();

    const seesAllInvestors = can(session.roles, "investor.view.all", session.permissions);
    const seesAllLeads = can(session.roles, "lead.view.all", session.permissions);

    const result = await withIdempotentMutation(session, req, parse.data, async (tx) => {
        // Verify the subject exists in this tenant + capture denormalised name/phone.
        const subj = await tx.execute(subjectLookupSql(b.subjectType, b.subjectId));
        const sr = subj.rows[0] as any;
        if (!sr) return { notFound: true as const };
        // In the app: a client or lead the app shows this person (own book,
        // branch, the firm's shared-book switches, ticked access).
        if (session.mobile && !mobileFirmAccess(session)) {
          if (b.subjectType === "investor" && !(await loadViewableInvestor(tx, session, b.subjectId))) return { forbidden: true as const };
          if (b.subjectType === "lead" && !(await loadViewableLead(tx, session, b.subjectId))) return { forbidden: true as const };
        }

        // The subject must be one the caller can see (client / lead scope).
        if (b.subjectType === "investor" && seesAllInvestors && !(await loadViewableInvestor(tx, session, b.subjectId))) {
          return { forbidden: true as const };
        }
        if (b.subjectType === "lead" && seesAllLeads && !(await loadViewableLead(tx, session, b.subjectId))) {
          return { forbidden: true as const };
        }
        // Enforce RM assignment checking for non-manager RMs
        if (b.subjectType === "investor" && !seesAllInvestors && sr.rm_id !== session.userId) {
          return { forbidden: true as const };
        }
        if (b.subjectType === "lead" && !seesAllLeads && sr.owner_id !== session.userId) {
          return { forbidden: true as const };
        }

        // Another owner must be an active member of this firm.
        let ownerUserId = session.userId;
        if (b.ownerUserId && b.ownerUserId !== session.userId) {
          const ok = await tx.execute(sql`
            SELECT 1 FROM users WHERE id = ${b.ownerUserId}::uuid AND tenant_id = ${session.tenantId}::uuid
               AND deleted_at IS NULL AND COALESCE(status, 'active') = 'active'`);
          if (!ok.rows.length) return { badOwner: true as const };
          ownerUserId = b.ownerUserId;
        }

        await tx.insert(activities).values({
          id,
          tenantId: session.tenantId,
          branchId: session.branchId ?? null,
          subjectType: b.subjectType,
          subjectId: b.subjectId,
          subjectName: sr.name ?? null,
          subjectPhone: sr.phone ?? null,
          kind: b.kind,
          direction: b.direction ?? null,
          status: b.status ?? null,
          subject: b.subject ?? null,
          notes: b.notes ?? null,
          occurredAt: b.occurredAt ? new Date(b.occurredAt) : new Date(),
          durationSec: b.durationSec ?? null,
          geoLat: b.geoLat != null ? String(b.geoLat) : null,
          geoLng: b.geoLng != null ? String(b.geoLng) : null,
          locationLabel: b.locationLabel ?? null,
          nextFollowupAt: b.nextFollowupAt ? new Date(b.nextFollowupAt) : null,
          purpose: b.purpose ?? null,
          result: b.result ?? null,
          ownerUserId,
        } as any);

        // A call, visit or message IS the client's last contact. Health and the
        // "no contact in N days" lists all read investors.last_contact_at, which
        // nothing here used to write — so a client called yesterday stayed
        // "silent 60 days" everywhere. Never moves the date backwards; a note
        // or a call that did not connect is not contact.
        if (b.subjectType === "investor" && b.kind !== "note" && !CONTACT_FAILED.has(String(b.status ?? ""))) {
          const at = b.occurredAt ? new Date(b.occurredAt) : new Date();
          await tx.execute(sql`
            UPDATE investors SET last_contact_at = GREATEST(COALESCE(last_contact_at, ${at}), ${at})
             WHERE id = ${b.subjectId}::uuid AND tenant_id = ${session.tenantId}::uuid`);
          await getClientHealth(tx, session.tenantId, b.subjectId);
        }
        // The same for a lead, as logging it from the lead's notes does: contact
        // and follow-up dates, lead.updated, and New → Contacted for a call.
        if (b.subjectType === "lead") {
          await recordLeadContact(tx, {
            tenantId: session.tenantId,
            leadId: b.subjectId,
            userId: session.userId,
            kind: b.kind,
            status: b.status ?? null,
            at: b.occurredAt ? new Date(b.occurredAt) : new Date(),
            nextFollowUpAt: b.nextFollowupAt ? new Date(b.nextFollowupAt) : null,
            source: "activity",
          });
        }

        await recordAudit(tx, {
          tenantId: session.tenantId,
          actorUserId: session.userId,
          action: "activity.create",
          entityType: "activity",
          entityId: id,
          after: { kind: b.kind, subjectType: b.subjectType, subjectId: b.subjectId } as any,
          ...meta,
        });
        return { notFound: false as const, id };
      },
      { userId: session.userId, branchId: session.branchId, roles: session.roles }
    );

    if ("badOwner" in result) return NextResponse.json({ error: "Pick an active team member as the call owner." }, { status: 400 });
    if (result.notFound) return NextResponse.json({ error: "subject not found" }, { status: 404 });
    if ("forbidden" in result) return NextResponse.json({ error: "forbidden: client or lead not assigned to you" }, { status: 403 });
    if (asksForFeedback(b)) await feedbackEmailAfter(session, b.subjectId, result.id);
    return NextResponse.json({ id: result.id }, { status: 201 });
  } catch (err: any) {
    return handleApiError(err);
  }
}
