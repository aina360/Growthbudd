import { handleApiError } from "@/lib/api/error-handler";
/**
 * Review meetings — collection endpoint.
 *
 *   GET  /api/review-meetings   — list with investor + RM joined
 *   POST /api/review-meetings   — schedule a new meeting
 *
 * Automations fired on create (lib/review-meetings/create.ts):
 *   1. Insert a reminder task for the RM (1 day before the meeting)
 *   2. Outbox event so any subscribed workflow can hook in (WA reminder, etc.)
 */

import { dropTeamsLink, prepareTeamsLink } from "@/lib/integrations/teams/links";
import { NextRequest, NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { requireAny } from "@/lib/auth/rbac";
import { assertActiveLicense } from "@/lib/auth/license";
import { clientMetaFromHeaders } from "@/lib/audit";
import { mobileMeetingScope } from "@/lib/mobile/access";
import { attendeeIs, attendeeIsAnyUser } from "@/lib/review-meetings/attendees";
import { MeetingCreateBody, createMeeting } from "@/lib/review-meetings/create";
import { meetingScopeSql } from "@/lib/review-meetings/scope";
import { familyMeetingOfSql } from "@/lib/review-meetings/family";
import { dayTileSql, parseDayTile } from "@/lib/mobile/day-list";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const session = await requireSession();
    // Own and attended meetings for everyone; the rest only with manage.all
    // (meetingScopeSql). A teammate without a meeting capability can be asked to a
    // meeting, and gets a notification that opens it.

    // Full filter set, mirroring the web list page (/dashboard/review-meetings).
    const url = req.nextUrl;
    const g = (k: string) => url.searchParams.get(k) ?? "";
    const csv = (v: string) => v.split(",").map((s) => s.trim()).filter(Boolean);
    const q = g("q").trim();
    const categoryFilter = csv(g("category"));
    const statusFilter = csv(g("status"));
    const modeFilter = csv(g("mode"));
    const typeFilter = csv(g("type"));
    const rmFilter = csv(g("rm")).filter((v) => /^[0-9a-f-]{36}$/i.test(v));
    const sortAsc = g("sort") === "meeting_asc";
    // Optional filter — used by the lead blueprint's inline "complete meeting"
    // popup to load only this lead's meetings.
    const leadIdRaw = g("leadId");
    const leadId = /^[0-9a-f-]{36}$/i.test(leadIdRaw) ? leadIdRaw : null;
    // The meetings held with one client or lead, attending included — the New
    // task form's "Related meeting". `held` leaves out the ones still to come.
    const uuidParam = (k: string) => (/^[0-9a-f-]{36}$/i.test(g(k)) ? g(k) : null);
    const withClient = uuidParam("withClient");
    const withLead = uuidParam("withLead");
    const heldOnly = g("held") === "1";
    const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);
    const mFrom = g("meeting_from") || g("meeting");
    const mTo = g("meeting_to") || g("meeting_end");

    const data = await withTenant(
      session.tenantId,
      async (tx) => {
        const filters: any[] = [sql`m.tenant_id = ${session.tenantId}::uuid`];
        // A meeting I attend is mine too, alongside the ones I own (mobileMeetingScope).
        if (session.mobile) filters.push(mobileMeetingScope(session, "m"));
        // Own + attended meetings; with manage.all, also those whose client /
        // lead the viewer may see (lib/review-meetings/scope.ts).
        filters.push(await meetingScopeSql(tx, session, "m"));
        if (leadId) filters.push(sql`m.lead_id = ${leadId}::uuid`);
        if (withClient) filters.push(sql`(m.investor_id = ${withClient}::uuid OR ${attendeeIs("client", withClient)} OR ${familyMeetingOfSql(withClient)})`);
        if (withLead) filters.push(sql`(m.lead_id = ${withLead}::uuid OR ${attendeeIs("lead", withLead)})`);
        if (heldOnly) filters.push(sql`(m.status = 'completed' OR (m.meeting_date <= now() AND m.status NOT IN ('cancelled','no_show')))`);
        if (q) filters.push(sql`(i.name ILIKE ${`%${q}%`} OR l.name ILIKE ${`%${q}%`} OR m.with_name ILIKE ${`%${q}%`} OR u.name ILIKE ${`%${q}%`} OR m.discussion_points ILIKE ${`%${q}%`} OR m.meeting_notes ILIKE ${`%${q}%`})`);
        if (categoryFilter.length) filters.push(sql`m.category IN (${sql.join(categoryFilter.map((v) => sql`${v}`), sql`, `)})`);
        if (statusFilter.length) filters.push(sql`m.status IN (${sql.join(statusFilter.map((v) => sql`${v}`), sql`, `)})`);
        if (modeFilter.length) filters.push(sql`m.meeting_mode IN (${sql.join(modeFilter.map((v) => sql`${v}`), sql`, `)})`);
        if (typeFilter.length) filters.push(sql`m.meeting_type IN (${sql.join(typeFilter.map((v) => sql`${v}`), sql`, `)})`);
        if (rmFilter.length) filters.push(sql`(m.rm_id IN (${sql.join(rmFilter.map((v) => sql`${v}::uuid`), sql`, `)}) OR ${attendeeIsAnyUser(rmFilter)})`);
        if (isDate(mFrom)) filters.push(sql`m.meeting_date >= ${mFrom}::date`);
        if (isDate(mTo)) filters.push(sql`m.meeting_date < (${mTo}::date + interval '1 day')`);
        const day = parseDayTile(g("my_day"), "meetings");
        if (day) filters.push(await dayTileSql(tx, session, day.tile, day.date, "m"));
        const whereSql = sql.join(filters, sql` AND `);

        const meetings = await tx.execute(sql`
          SELECT m.*, COALESCE(i.name, l.name, m.with_name) AS investor_name,
                 i.segment_tag, i.pan AS investor_pan,
                 u.name AS rm_name
          FROM review_meetings m
          LEFT JOIN investors i ON i.id = m.investor_id
          LEFT JOIN leads l ON l.id = m.lead_id
          LEFT JOIN users u ON u.id = m.rm_id
          WHERE ${whereSql}
          ORDER BY ${sortAsc ? sql`m.meeting_date ASC, m.id` : sql`m.meeting_date DESC, m.id`}
          LIMIT 500
        `);

        // Stats ribbon — the 4 fixed metrics, scoped to tenant (+ RM for .assigned).
        const scopeStats = session.mobile
          ? sql` AND ${mobileMeetingScope(session, "review_meetings")}`
          : sql``;
        const statsScope = await meetingScopeSql(tx, session, "review_meetings");
        const statsRes = await tx.execute(sql`
          SELECT
            COUNT(*) FILTER (WHERE status IN ('scheduled','confirmed') AND meeting_date >= now())::int AS upcoming,
            COUNT(*) FILTER (WHERE status IN ('scheduled','confirmed') AND meeting_date >= date_trunc('week', now()) AND meeting_date < date_trunc('week', now()) + interval '7 days')::int AS this_week,
            COUNT(*) FILTER (WHERE status = 'completed' AND meeting_date >= date_trunc('month', now()))::int AS completed_mtd,
            COUNT(*) FILTER (WHERE status IN ('scheduled','confirmed','in_progress') AND meeting_date < now())::int AS overdue
          FROM review_meetings WHERE tenant_id = ${session.tenantId}::uuid${scopeStats} AND ${statsScope}
        `);

        return { meetings: meetings.rows, stats: (statsRes.rows[0] ?? { upcoming: 0, this_week: 0, completed_mtd: 0, overdue: 0 }) };
      },
      { userId: session.userId, branchId: session.branchId, roles: session.roles }
    );

    return NextResponse.json({ meetings: data.meetings, stats: data.stats });
  } catch (err: any) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    // RMs (manage.assigned) may schedule meetings too — not just back-office (.all).
    requireAny(session.roles, ["review_meeting.manage.all", "review_meeting.manage.assigned"], session.permissions);
    await assertActiveLicense(session.tenantId, session.roles);
    const parse = MeetingCreateBody.safeParse(await req.json().catch(() => ({})));
    if (!parse.success) {
      return NextResponse.json({ error: "invalid body", issues: parse.error.issues }, { status: 400 });
    }
    const body = parse.data;
    const clientMeta = clientMetaFromHeaders(req.headers);

    // An online meeting with no link gets a Teams one (firm flag), before anything is written.
    const teams = await prepareTeamsLink(session.tenantId, session.userId, body);
    if (teams.link) body.locationOrLink = teams.link.url;
    const dropLink = async () => { if (teams.link) await dropTeamsLink(session.tenantId, teams.link.id); };

    const result = await withTenant(session.tenantId, (tx) =>
      createMeeting(tx, session, body, { clientMeta, teamsMeetingId: teams.link?.id }),
    ).catch(async (err) => { await dropLink(); throw err; });

    // Double-booking: surface the clash so the UI can offer "Schedule anyway".
    if (result && "conflicts" in result) {
      await dropLink();
      return NextResponse.json({ error: "rm_conflict", conflicts: result.conflicts }, { status: 409 });
    }

    return NextResponse.json({ ...result, locationOrLink: body.locationOrLink ?? null, teamsError: teams.error }, { status: 201 });
  } catch (err: any) {
    return handleApiError(err);
  }
}
