import { handleApiError } from "@/lib/api/error-handler";
/**
 * GET /api/search?q=…
 *
 * The Ctrl+K palette's record search, one group per kind of record: clients
 * (name / PAN / phone / email), leads, families, tasks, meetings, service
 * requests, policies, folios, SIPs and documents. Up to 5 rows per group, each
 * row carrying the group's full match count (`total`) so the palette can offer
 * "See all" on the list page.
 *
 * Work about a person is found by the PERSON's name too: searching "Bhavesh"
 * lists Bhavesh's tasks, meetings, service requests and policies, not only
 * records with "Bhavesh" in their own title. A task reaches its client through
 * either related_investor_id or subject_type/subject_id (CLAUDE.md, "A task
 * reaches a client through TWO links"), so both are read.
 */

import { NextRequest, NextResponse } from "next/server";
import { and, eq, sql, type SQL } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { maskAmounts, seesAmounts } from "@/lib/investors/amounts";
import { can } from "@/lib/auth/rbac";
import { investorScopeSql } from "@/lib/investors/access";
import { leadScopeSql } from "@/lib/leads/access";
import { serviceRequestScopeSql } from "@/lib/service-requests/access";
import { captureError } from "@/lib/observability/capture";
import { displayPan, isMinorKey } from "@/lib/investors/pan-display";
import { worksOnSql } from "@/lib/tasks/collaborators-sql";
import { mobileMeetingScope, mobileTaskScope } from "@/lib/mobile/access";
import { nameMatches, orPhoneMatches } from "@/lib/search/match";
import { customFieldDefs } from "@/db/schema";
import { ownTypeSql } from "@/lib/insurance/staff-line";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const session = await requireSession();
    const url = new URL(req.url);
    const q = (url.searchParams.get("q") ?? "").trim();
    if (q.length < 2) return NextResponse.json({ groups: [] });
    // `modules=clients,leads` limits the search to those groups (the palette's
    // module picker); absent means every group. Unknown names match nothing.
    const modulesParam = url.searchParams.get("modules");
    const only = modulesParam ? new Set(modulesParam.split(",").map((m) => m.trim()).filter(Boolean)) : null;
    const wants = (name: string) => !only || only.has(name);
    // `limit` (1–25, default 5) is how many clients and leads come back: the palette shows 5
    // and a "See all"; a picker that must find one person among thousands asks for more.
    const lim = Math.min(25, Math.max(1, Math.floor(Number(url.searchParams.get("limit"))) || 5));

    const like = `%${q}%`;
    const likeUpper = `%${q.toUpperCase()}%`;
    // Names that START with what was typed rank first.
    const prefix = `${q}%`;

    const results = await withTenant(session.tenantId, async (tx) => {
      // Search answers as you type. A lookup that cannot finish in a few
      // seconds is useless and, at the pool-wide 30 s limit, held a database
      // connection for minutes across its eleven groups while the database
      // was struggling (2026-10-08). Fail fast instead; the group says nothing.
      await tx.execute(sql`SET LOCAL statement_timeout = '4s'`);
      const cap = (name: Parameters<typeof can>[1]) => can(session.roles, name, session.permissions);
      // Custom fields the firm ticked "Allow Global Search" (Settings → Custom fields):
      // their values on a client / lead are matched too. A key is a stored name, bound as a parameter.
      const searchable = await tx.select({ entity: customFieldDefs.entity, key: customFieldDefs.key })
        .from(customFieldDefs)
        .where(and(eq(customFieldDefs.tenantId, session.tenantId), eq(customFieldDefs.allowGlobalSearch, true)));
      const customMatch = (table: "investors" | "leads", entity: "investor" | "lead"): SQL => {
        const arms = searchable.filter((d) => d.entity === entity)
          .map((d) => sql`(${sql.raw(table)}.custom_fields ->> ${d.key}) ILIKE ${like}`);
        return arms.length ? sql` OR ${sql.join(arms, sql` OR `)}` : sql``;
      };
      const investorAllowed = cap("investor.view.all") || cap("investor.view.assigned");
      const leadAllowed = cap("lead.view.all") || cap("lead.view.assigned");
      const invScope = investorAllowed ? await investorScopeSql(tx, session, "i") : sql`FALSE`;
      const listScope = investorAllowed ? await investorScopeSql(tx, session, "investors") : sql`FALSE`;
      const leadScope = leadAllowed ? leadScopeSql(session) : sql`FALSE`;
      // The requests the Service Requests list shows this person.
      const requestScope = cap("service_request.view.all") || cap("service_request.view.assigned")
        ? await serviceRequestScopeSql(tx, session, "sr") : sql`FALSE`;
      const docScope = cap("document.view") ? sql`(
        (d.related_entity_type = 'investor' AND EXISTS (SELECT 1 FROM investors i
          WHERE i.id = d.related_entity_id AND i.deleted_at IS NULL AND ${invScope})) OR
        (d.related_entity_type = 'lead' AND EXISTS (SELECT 1 FROM leads
          WHERE leads.id = d.related_entity_id AND leads.lost_reason IS DISTINCT FROM '__deleted__' AND ${leadScope})) OR
        (d.related_entity_type IS DISTINCT FROM 'investor' AND d.related_entity_type IS DISTINCT FROM 'lead'
          AND ${cap("compliance.view")})
      )` : sql`FALSE`;
      // One group failing must not take the other five down. Each runs in a
      // savepoint (nested tx) so a bad statement can't poison the transaction
      // for the rest, and the failure is captured with the group name — this
      // route is six hand-written queries the schema guard cannot check.
      const amounts = seesAmounts(session);
      const group = async (name: string, q: SQL): Promise<unknown[]> => {
        // The person typed on: the browser dropped this search, so stop here.
        if (req.signal.aborted || !wants(name)) return [];
        if (!amounts && (name === "folios" || name === "sips")) return [];
        try {
          return (await tx.transaction(async (sp) => sp.execute(q))).rows;
        } catch (err) {
          captureError("search.group_failed", err, { group: name, tenantId: session.tenantId });
          return [];
        }
      };

      const investors = await group("investors", sql`
          SELECT investors.id, investors.name, investors.pan, investors.phone, investors.email, investors.segment_tag,
                 investors.aum, investors.client_category, investors.status, u.name AS rm_name,
                 COUNT(*) OVER () AS total
          FROM investors LEFT JOIN users u ON u.id = investors.rm_id
          WHERE investors.tenant_id = ${session.tenantId}::uuid AND ${listScope} AND investors.deleted_at IS NULL
            AND investors.merged_into_id IS NULL
            AND (${nameMatches(sql`investors.name`, q)} OR investors.pan ILIKE ${likeUpper}
             OR investors.phone ILIKE ${like}${orPhoneMatches(sql`investors.phone`, q)} OR investors.email ILIKE ${like}${customMatch("investors", "investor")})
          ORDER BY (investors.name ILIKE ${prefix}) DESC, investors.aum DESC NULLS LAST, investors.name
          LIMIT ${lim}
        `);
      const leads = await group("leads", sql`
          SELECT leads.id, leads.name, leads.phone, leads.email, leads.pan, leads.stage, leads.source, u.name AS owner_name,
                 COUNT(*) OVER () AS total
          FROM leads LEFT JOIN users u ON u.id = leads.owner_id
          WHERE leads.tenant_id = ${session.tenantId}::uuid AND ${leadScope} AND leads.lost_reason IS DISTINCT FROM '__deleted__'
            AND (${nameMatches(sql`leads.name`, q)} OR leads.phone ILIKE ${like}${orPhoneMatches(sql`leads.phone`, q)} OR leads.email ILIKE ${like} OR leads.pan ILIKE ${likeUpper}${customMatch("leads", "lead")})
            AND leads.converted_investor_id IS NULL
          ORDER BY (leads.name ILIKE ${prefix}) DESC, leads.created_at DESC
          LIMIT ${lim}
        `);
      const folios = await group("folios", sql`
          SELECT f.id, f.folio_number, f.amc_name, f.aum, i.name AS investor_name, i.id AS investor_id, COUNT(*) OVER () AS total
          FROM folios f LEFT JOIN investors i ON i.id = f.investor_id
          WHERE f.tenant_id = ${session.tenantId}::uuid AND ${invScope} AND i.deleted_at IS NULL AND f.folio_number ILIKE ${like}
          LIMIT 5
        `);
      const sips = await group("sips", sql`
          SELECT s.id, s.scheme_name, s.amount, s.status, i.name AS investor_name, i.id AS investor_id, COUNT(*) OVER () AS total
          FROM sips s LEFT JOIN investors i ON i.id = s.investor_id
          WHERE s.tenant_id = ${session.tenantId}::uuid AND ${invScope} AND i.deleted_at IS NULL AND (s.scheme_name ILIKE ${like} OR s.scheme_code ILIKE ${like})
          LIMIT 5
        `);
      const serviceRequests = await group("serviceRequests", sql`
          SELECT sr.id, sr.ticket_no, sr.subject, sr.type, sr.status, i.name AS investor_name, COUNT(*) OVER () AS total
          FROM service_requests sr LEFT JOIN investors i ON i.id = sr.investor_id
          WHERE sr.tenant_id = ${session.tenantId}::uuid AND ${requestScope}
            AND sr.type IS DISTINCT FROM 'feedback'
            AND (sr.investor_id IS NULL OR (${invScope} AND i.deleted_at IS NULL))
            AND (sr.ticket_no ILIKE ${like} OR sr.subject ILIKE ${like} OR i.name ILIKE ${like})
          ORDER BY sr.created_at DESC
          LIMIT 5
        `);
      const documents = await group("documents", sql`
          SELECT d.id, d.name, d.category, d.created_at, COUNT(*) OVER () AS total
          FROM compliance_documents d
          WHERE d.tenant_id = ${session.tenantId}::uuid AND ${docScope} AND d.name ILIKE ${like}
          LIMIT 5
        `);
      // A family is visible when the caller can see a client inside it — the
      // same scope the Clients list uses, so search can't reveal a branch or
      // an RM's book through the family name.
      const families = await group("families", sql`
          SELECT f.id, f.family_name, f.family_code, f.head_name, f.family_category, COUNT(*) OVER () AS total
          FROM families f
          WHERE f.tenant_id = ${session.tenantId}::uuid
            AND ${cap("family.view") ? sql`TRUE` : sql`FALSE`}
            AND EXISTS (
              SELECT 1 FROM investors i
              WHERE i.family_id = f.id AND i.deleted_at IS NULL AND ${invScope}
            )
            AND (f.family_name ILIKE ${like} OR f.family_code ILIKE ${like} OR f.head_name ILIKE ${like})
          LIMIT 5
        `);
      const policies = await group("policies", sql`
          SELECT p.id, p.policy_number, p.policy_type, p.insurer, p.status,
                 i.name AS investor_name, i.id AS investor_id, COUNT(*) OVER () AS total
          FROM insurance_policies p LEFT JOIN investors i ON i.id = p.investor_id
          WHERE p.tenant_id = ${session.tenantId}::uuid
            AND ${cap("insurance.view") ? sql`TRUE` : sql`FALSE`}
            AND (p.investor_id IS NULL OR (${invScope} AND i.deleted_at IS NULL))
            AND ${ownTypeSql(session, sql`p.policy_type`)}
            AND (p.policy_number ILIKE ${like} OR p.insurer ILIKE ${like} OR p.plan_name ILIKE ${like} OR i.name ILIKE ${like})
          LIMIT 5
        `);
      // The app searches what its lists show; anything else would open as "not found".
      const taskScope = session.mobile ? mobileTaskScope(session, "t") : cap("task.view.all")
        ? sql`TRUE`
        : cap("task.view.assigned")
          ? sql`(${worksOnSql(session.userId, "t")} OR t.created_by_id = ${session.userId})`
          : sql`FALSE`;
      // A task about a client / lead outside the caller's book still shows (task
      // scope is the tasks module's), but never that person's name — and is not
      // found by it.
      const taskLeadScope = leadAllowed ? leadScopeSql(session, "l") : sql`FALSE`;
      const tasks = await group("tasks", sql`
          SELECT t.id, t.title, t.status, t.priority, t.due_at,
                 COALESCE(CASE WHEN ${invScope} THEN i.name END, CASE WHEN ${taskLeadScope} THEN l.name END) AS investor_name,
                 u.name AS assignee_name,
                 COUNT(*) OVER () AS total
          FROM tasks t
          LEFT JOIN investors i ON i.id = COALESCE(t.related_investor_id,
            CASE WHEN t.subject_type = 'investor' THEN t.subject_id END)
          LEFT JOIN leads l ON l.id = CASE WHEN t.subject_type = 'lead' THEN t.subject_id END
          LEFT JOIN users u ON u.id = t.assignee_id
          WHERE t.tenant_id = ${session.tenantId}::uuid AND ${taskScope}
            -- The name arms look the matching clients / leads up first (their
            -- own trigram indexes) instead of filtering every task's joined
            -- row, and lower(title) is what tasks_title_trgm_idx is built on.
            AND t.deleted_at IS NULL AND (lower(t.title) ILIKE ${like}
                 OR COALESCE(t.related_investor_id, CASE WHEN t.subject_type = 'investor' THEN t.subject_id END) IN (
                      SELECT i.id FROM investors i
                       WHERE i.tenant_id = ${session.tenantId}::uuid AND i.name ILIKE ${like} AND ${invScope})
                 OR (t.subject_type = 'lead' AND t.subject_id IN (
                      SELECT l.id FROM leads l
                       WHERE l.tenant_id = ${session.tenantId}::uuid AND l.name ILIKE ${like} AND ${taskLeadScope})))
          ORDER BY (t.status IN ('open', 'in_progress', 'blocked')) DESC, t.due_at ASC NULLS LAST
          LIMIT 5
        `);
      // Meetings: the caller's own, or about a client or lead they may see
      // (the same client and lead scopes as those lists).
      const meetings = await group("meetings", sql`
          SELECT m.id, m.subject, m.category, m.meeting_type, m.status, m.meeting_date,
                 COALESCE(i.name, leads.name, m.with_name) AS person_name, u.name AS rm_name,
                 COUNT(*) OVER () AS total
          FROM review_meetings m
          LEFT JOIN investors i ON i.id = m.investor_id AND i.deleted_at IS NULL
          LEFT JOIN leads ON leads.id = m.lead_id
          LEFT JOIN users u ON u.id = m.rm_id
          WHERE m.tenant_id = ${session.tenantId}::uuid
            AND ${session.mobile ? mobileMeetingScope(session, "m") : sql`(m.rm_id = ${session.userId}::uuid
                 OR (i.id IS NOT NULL AND ${invScope})
                 OR (leads.id IS NOT NULL AND ${leadScope}))`}
            AND (i.name ILIKE ${like} OR leads.name ILIKE ${like} OR m.with_name ILIKE ${like} OR m.subject ILIKE ${like})
          ORDER BY (m.meeting_date >= now()) DESC,
                   CASE WHEN m.meeting_date >= now() THEN m.meeting_date END ASC,
                   m.meeting_date DESC
          LIMIT 5
        `);

      // The pan column can hold an import key (MINOR:<guardian PAN>:<NAME>);
      // what leaves the server is the masked own PAN, as on the Clients list.
      const investorsOut = (investors as Array<Record<string, unknown>>).map(({ pan, ...r }) => ({
        // `pan` is the MASKED own PAN (never the stored value): the pickers that read
        // `pan` to label a client (FD, policy, goal, discovery…) showed "—" for every
        // client once the raw column stopped being sent.
        ...r, pan: displayPan(pan as string | null), pan_display: displayPan(pan as string | null), minor: isMinorKey(pan as string | null),
      }));

      // A lead's PAN leaves the server masked too (it is matched on, never shown whole).
      const leadsOut = (leads as Array<Record<string, unknown>>).map(({ pan, ...r }) => ({ ...r, pan: displayPan(pan as string | null) }));

      return { investors: investorsOut, leads: leadsOut, families, folios, sips, policies, tasks, meetings, serviceRequests, documents };
    });

    return NextResponse.json({ q, ...results, investors: maskAmounts(session, results.investors) });
  } catch (err: any) {
    return handleApiError(err);
  }
}
