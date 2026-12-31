import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import Link from "next/link";
import { sql } from "drizzle-orm";
import { FileUp, Plus, LifeBuoy } from "lucide-react";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { ServiceRequestsTable } from "@/components/service-requests/ServiceRequestsTable";
import { loadTenantLicense } from "@/lib/auth/license";
import { isFieldAllowed } from "@/lib/auth/field-gate";
import { readColumnPrefs } from "@/lib/list-columns/server";
import { EXTRA_PREFIX, orderKeys } from "@/lib/list-columns/prefs";
import {
  SERVICE_REQUEST_DEFAULT_COLUMNS,
  allowedServiceRequestKeys,
  loadServiceRequestExtra,
  serviceRequestExtraOptions,
} from "@/lib/list-columns/service-request-fields";
import { CompactFilterBar } from "@/components/common/CompactFilterBar";
import { ExportButton } from "@/components/export/ExportButton";
import { timeRangeCond } from "@/lib/filters/date-range";
import { CustomViews } from "@/components/common/CustomViews";
import { ColumnManager } from "@/components/common/ColumnManager";
import { MoreMenu } from "@/components/common/MoreMenu";
import { ServiceFormShareButton } from "@/components/service-requests/ServiceFormShareButton";
import { CloseEmailRequestsButton } from "@/components/service-requests/CloseEmailRequestsButton";
import { buttonClass } from "@/components/ui/button-class";
import { listClientScope, srOverdueSql, srWhere } from "@/lib/metrics";
import { notFeedbackSql, serviceRequestScopeSql, srClientVisibleSql } from "@/lib/service-requests/access";
import { AdvancedFilterButton } from "@/components/filter/AdvancedFilterButton";
import { ADVANCED_FILTER_PARAM, decodeAdvancedFilter, filterMentions } from "@/lib/filter/url-ast";
import { astExistsCondition } from "@/lib/filter/embed";
import { loadAdvancedFilterOptions } from "@/lib/filter/options";

const SR_COLUMNS = [
  { key: "ticket", label: "Ticket #", required: true },
  { key: "client", label: "Client", required: true },
  { key: "type", label: "Request type" },
  { key: "subject", label: "Subject" },
  { key: "assignee", label: "Assigned to" },
  { key: "due", label: "Open for" },
  { key: "status", label: "Status" },
  { key: "received", label: "Request received" },
  { key: "raised", label: "Raised on", defaultHidden: true },
  { key: "priority", label: "Priority", defaultHidden: true },
  { key: "tat", label: "Age (days)", defaultHidden: true },
  { key: "attachments", label: "Attachments", defaultHidden: true },
  { key: "actions", label: "Actions", required: true },
];

/**
 * Status tabs. Together they cover every status, so no ticket is ever in none
 * of them: Open is new + in progress, Closed is resolved + closed.
 */
const TABS = [
  { key: "open", label: "Open", statuses: ["open", "in_progress"] },
  { key: "escalated", label: "Escalated", statuses: ["escalated"] },
  { key: "waiting", label: "Waiting on client", statuses: ["waiting_customer"] },
  { key: "closed", label: "Closed", statuses: ["resolved", "closed"] },
] as const;
type TabKey = (typeof TABS)[number]["key"];

const TYPE_LABEL: Record<string, string> = {
  nominee_update: "Nominee Update",
  bank_update: "Bank Update",
  mobile_update: "Mobile Update",
  email_update: "Email Update",
  kyc_update: "KYC Update",
  minor_to_major: "Minor to Major",
  capital_gain_report: "Capital Gain Report",
  statement_request: "Statement Request",
  redemption_request: "Redemption Request",
  switch_request: "Switch Request",
  transmission_case: "Transmission Case",
  folio_correction: "Folio Correction",
  other: "Other",
  // Legacy
  complaint: "Complaint",
  redemption_help: "Redemption Request",
  switch_help: "Switch Request",
  transaction_query: "Other",
};

export const dynamic = "force-dynamic";

export default async function ServiceRequestsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const session = await requireSession();
  // The firm's public complaint link — for whoever runs the firm's tickets.
  const canSeeComplaintForm = (["service_request.view.all", "service_request.manage", "compliance.view"] as const)
    .some((cap) => can(session.roles, cap, session.permissions));
  // The service request form link for clients — same rule as its own page.
  const canSeeServiceForm = (["service_request.view.all", "service_request.manage"] as const)
    .some((cap) => can(session.roles, cap, session.permissions));
  const canManageRequests = can(session.roles, "service_request.manage", session.permissions);
  const colPrefs = await readColumnPrefs("service-requests");
  const license = await loadTenantLicense(session.tenantId, session.roles);
  // The client's own details (PAN, email, mobile, RM …) only for someone who may open clients at all.
  const canSeeClientData =
    can(session.roles, "investor.view.all", session.permissions) || can(session.roles, "investor.view.assigned", session.permissions);
  const extraOptions = serviceRequestExtraOptions((f) => isFieldAllowed(license, "investor", f), { canSeeClientData });
  const extraAllowed = allowedServiceRequestKeys(extraOptions);
  const extraKeys = colPrefs.extra.filter((k) => extraAllowed.has(k));
  const sp = await searchParams;
  const q = (sp.q ?? "").trim();
  const status = (sp.status ?? "").split(",").filter(Boolean);
  const breached = sp.breached === "1";
  // A tab picks the statuses, unless an explicit ?status= (an old link or a
  // saved view) already did — then no tab is highlighted. `breached=1` without
  // a tab spans every tab: the dashboard's overdue complaints include escalated
  // and waiting tickets too, so defaulting to Open would hide some of them.
  // An Advanced filter on Status spans every tab for the same reason.
  const statusAsked = filterMentions(decodeAdvancedFilter(sp[ADVANCED_FILTER_PARAM]), "status");
  const tab: TabKey | null = status.length
    ? null
    : (TABS.find((t) => t.key === sp.tab)?.key ?? (breached || statusAsked ? null : "open"));
  const priority = (sp.priority ?? "").split(",").filter(Boolean);
  const srType = (sp.srtype ?? "").split(",").filter(Boolean);
  const mine = sp.mine === "1";
  const assigneeFilter = (sp.assignee ?? "").split(",").filter(Boolean);
  // rm / branch and the client filters — the dashboard's service-request counts follow the CLIENT:
  // the ticket's client's RM / branch (lib/metrics/service.ts srWhere; a ticket
  // with no client then drops out). With neither, every ticket of the firm.
  const clientScope = listClientScope(session.tenantId, sp);

  // Build WHERE conditions
  const conds: any[] = [srWhere(clientScope), notFeedbackSql("sr")];
  if (mine) conds.push(sql`sr.assigned_to_user_id = ${session.userId}::uuid`);
  // "none" = nobody assigned (the Operations Dashboard's links).
  if (assigneeFilter.length) {
    const ids = assigneeFilter.filter((v) => /^[0-9a-f-]{36}$/i.test(v));
    conds.push(sql`(${ids.length ? sql`sr.assigned_to_user_id IN (${sql.join(ids.map((v) => sql`${v}::uuid`), sql`, `)})` : sql`FALSE`}
      ${assigneeFilter.includes("none") ? sql`OR sr.assigned_to_user_id IS NULL` : sql``})`);
  }
  if (q) {
    conds.push(
      sql`(sr.ticket_no ILIKE ${`%${q}%`} OR sr.subject ILIKE ${`%${q}%`} OR i.name ILIKE ${`%${q}%`} OR u.name ILIKE ${`%${q}%`})`
    );
  }
  if (status.length)
    conds.push(sql`sr.status IN (${sql.join(status.map((v) => sql`${v}`), sql`, `)})`);
  if (priority.length)
    conds.push(sql`sr.priority IN (${sql.join(priority.map((v) => sql`${v}`), sql`, `)})`);
  if (srType.length)
    conds.push(sql`sr.type IN (${sql.join(srType.map((v) => sql`${v}`), sql`, `)})`);
  // breached=1 — complaints past their 21-day date (srOverdueSql).
  if (breached) conds.push(srOverdueSql("sr"));
  // Request received: a day or a day and time, India time (lib/filters/date-range).
  const received = timeRangeCond(sp, "received", "COALESCE(sr.received_at, sr.created_at)");
  if (received) conds.push(received);
  const dr = timeRangeCond(sp, "created", "sr.created_at");
  if (dr) conds.push(dr);
  // The Zoho-style "Advanced filter" popover (AdvancedFilterButton) — any
  // number of catalog-field conditions, AND/OR'd together.
  const advancedFilter = decodeAdvancedFilter(sp[ADVANCED_FILTER_PARAM]);
  if (advancedFilter) conds.push(astExistsCondition(advancedFilter, "service_request", sql`sr.id`));
  // Tab counts are taken over every other filter, before the tab narrows.
  const countConds = [...conds];
  if (tab) {
    const st = TABS.find((t) => t.key === tab)!.statuses;
    conds.push(sql`sr.status IN (${sql.join(st.map((v) => sql`${v}`), sql`, `)})`);
  }

  const result = await withTenant(session.tenantId, async (tx) => {
    // Only tickets this viewer may see; a ticket assigned to them about a
    // client outside their book shows no client details.
    const scope = await serviceRequestScopeSql(tx, session, "sr");
    const clientVisible = await srClientVisibleSql(tx, session, "sr");
    const whereClause = sql`WHERE ${sql.join([...conds, scope], sql` AND `)}`;
    const countWhere = sql`WHERE ${sql.join([...countConds, scope], sql` AND `)}`;
    const advancedOptions = await loadAdvancedFilterOptions(
      tx, "service_request", "sr",
      sql`sr.tenant_id = ${session.tenantId}::uuid AND ${scope}`,
      ["investor_id"],
    );
    const rows = await tx.execute(sql`
      SELECT sr.id, sr.ticket_no, sr.type, sr.subject, sr.description,
             sr.status, sr.priority, sr.assigned_to_user_id,
             sr.sla_resolution_at, sr.responded_at, sr.resolved_at,
             sr.escalated_at, sr.escalated_to_user_id, sr.remarks,
             jsonb_array_length(COALESCE(sr.attachments, '[]'::jsonb)) AS attach_count,
             sr.created_at,
             COALESCE(sr.received_at, sr.created_at) AS received_at,
             CASE WHEN ${clientVisible} THEN i.name END AS investor_name,
             CASE WHEN ${clientVisible} THEN i.avatar_url END AS investor_avatar_url,
             CASE WHEN ${clientVisible} THEN sr.investor_id END AS investor_id,
             -- Who asked, when no client record is linked (the public form).
             CASE WHEN sr.investor_id IS NULL THEN sr.requester_name END AS requester_name,
             u.name AS assignee_name,
             CASE
               WHEN sr.resolved_at IS NOT NULL
                 THEN EXTRACT(DAY FROM sr.resolved_at - sr.created_at)::int
               ELSE EXTRACT(DAY FROM now() - sr.created_at)::int
             END AS tat_days,
             (${srOverdueSql("sr")}) AS breached
      FROM service_requests sr
      LEFT JOIN investors i ON i.id = sr.investor_id
      LEFT JOIN users u ON u.id = sr.assigned_to_user_id
      ${whereClause}
      ORDER BY sr.created_at DESC
      LIMIT 200
    `);

    const countRows = await tx.execute(sql`
      SELECT
        count(*) FILTER (WHERE sr.status IN ('open','in_progress'))::int AS open,
        count(*) FILTER (WHERE sr.status = 'escalated')::int AS escalated,
        count(*) FILTER (WHERE sr.status = 'waiting_customer')::int AS waiting,
        count(*) FILTER (WHERE sr.status IN ('resolved','closed'))::int AS closed
      FROM service_requests sr
      LEFT JOIN investors i ON i.id = sr.investor_id
      LEFT JOIN users u ON u.id = sr.assigned_to_user_id
      ${countWhere}
    `);

    const rmRows = await tx.execute(sql`
      SELECT id, name FROM users
      WHERE tenant_id = ${session.tenantId}::uuid AND status = 'active'
      ORDER BY name ASC
    `);
    // The fields they added as columns, for the tickets on this page only.
    const extraValues = await loadServiceRequestExtra(tx, (rows.rows as Array<{ id: unknown }>).map((r) => String(r.id)), extraKeys, extraAllowed, clientVisible);
    for (const r of rows.rows as Array<{ id: unknown; extra?: Record<string, string> }>) r.extra = extraValues[String(r.id)] ?? {};
    return { rows: rows.rows as any[], rms: rmRows.rows as any[], counts: (countRows.rows[0] ?? {}) as Record<string, number>, advancedOptions };
  });

  const rmOptions = (result.rms ?? []).map((r: any) => ({ value: String(r.id), label: r.name ?? "—" }));
  // A tab keeps every other filter; it replaces status and restarts the page.
  const tabHref = (key: TabKey) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) if (v && k !== "tab" && k !== "status" && k !== "page") p.set(k, v);
    // With breached=1 "no tab" means every tab, so Open must be named.
    if (key !== "open" || breached || statusAsked) p.set("tab", key);
    const qs = p.toString();
    return qs ? `/dashboard/service-requests?${qs}` : "/dashboard/service-requests";
  };

  // Built-in columns first, then the fields they added; their saved sequence
  // decides, the ticket number stays first and the row actions last.
  const colOrder = orderKeys(
    [...SERVICE_REQUEST_DEFAULT_COLUMNS, ...extraKeys.map((k) => EXTRA_PREFIX + k)],
    colPrefs.order,
    ["ticket"],
    ["actions"],
  );
  const extraCols = extraKeys.map((k) => ({ key: k, label: extraOptions.find((o) => o.key === k)?.label ?? k }));

  return (
    <div className="space-y-6 max-w-7xl">
      <PageHeaderCard title={<><LifeBuoy className="size-6 text-muted-foreground" /> Service Requests</>} actions={<><div className="flex items-center gap-2 flex-wrap">
          {canSeeComplaintForm && (
            <MoreMenu
              label="More"
              items={[
                {
                  href: "/dashboard/complaints/website-form",
                  label: "Complaint form for your website",
                  description: "One link clients can use to send you a complaint",
                  tooltip:
                    "Put this link on your website. Every complaint sent through it arrives here as a complaint, with the 21-day clock started.",
                },
              ]}
            />
          )}
          {canManageRequests && <CloseEmailRequestsButton />}
          {canSeeServiceForm && <ServiceFormShareButton />}
          <ExportButton module="service-requests" />
          {canManageRequests && (
            <Link href="/dashboard/service-requests/import" className={buttonClass("secondary")}>
              <FileUp className="size-4" /> Import
            </Link>
          )}
          <Link href="/dashboard/service-requests/new" className={buttonClass("primary")}>
            <Plus className="size-4" /> New request
          </Link>
        </div></>} />

      {/* Status tabs, with counts under the current filters. */}
      <nav role="tablist" aria-label="Ticket status" className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-border bg-secondary/40 p-1">
        {TABS.map((t) => {
          const active = tab === t.key;
          const n = Number(result.counts[t.key] ?? 0);
          return (
            <Link
              key={t.key}
              href={tabHref(t.key)}
              role="tab"
              aria-selected={active}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                active ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground hover:bg-card/60"
              }`}
            >
              {t.label}
              <span className={`tabular-nums ${t.key === "escalated" && n > 0 ? "font-semibold text-destructive" : "text-muted-foreground"}`}>
                {n}
              </span>
            </Link>
          );
        })}
      </nav>

      <CompactFilterBar
        searchPlaceholder="Search ticket #, subject, or client…"
        totalCount={result.rows.length}
        filters={[
          {
            type: "multi",
            key: "status",
            label: "Status",
            options: [
              { value: "open", label: "Open" },
              { value: "in_progress", label: "In progress" },
              { value: "waiting_customer", label: "Waiting on client" },
              { value: "resolved", label: "Resolved" },
              { value: "closed", label: "Closed" },
              { value: "escalated", label: "Escalated" },
            ],
          },
          {
            type: "multi",
            key: "priority",
            label: "Priority",
            options: [
              { value: "urgent", label: "Urgent" },
              { value: "high", label: "High" },
              { value: "normal", label: "Normal" },
              { value: "low", label: "Low" },
            ],
          },
          {
            type: "multi",
            key: "srtype",
            label: "Type",
            options: Object.entries(TYPE_LABEL).map(([value, label]) => ({ value, label })),
          },
          {
            type: "multi",
            key: "breached",
            label: "Complaints",
            options: [{ value: "1", label: "Overdue (past 21 days)" }],
          },
          {
            type: "multi",
            key: "mine",
            label: "Owner",
            options: [{ value: "1", label: "My tickets" }],
          },
          ...(rmOptions.length
            ? [{ type: "multi" as const, key: "assignee", label: "Assignee", options: rmOptions }]
            : []),
          { type: "date_range" as const, key: "received", label: "Request received date & time", withTime: true },
          { type: "date_range" as const, key: "created", label: "Date" },
        ]}
        rightSlot={
          <div className="flex items-center gap-2">
            <AdvancedFilterButton subject="service_request" fieldOptions={result.advancedOptions} />
            <ColumnManager moduleKey="service-requests" columns={SR_COLUMNS} extraFields={extraOptions} prefs={colPrefs} pinFirst={["ticket"]} pinLast={["actions"]} />
            <CustomViews
              viewsKey="views:service-requests"
              presets={[
                { id: "open", name: "Open + In-progress", params: "tab=open" },
                { id: "complaints", name: "Complaints (SEBI register)", params: "srtype=complaint&status=open,in_progress,waiting_customer,escalated,resolved,closed" },
                { id: "mine", name: "My open tickets", params: "mine=1&status=open,in_progress,waiting_customer,escalated" },
                { id: "breached", name: "Overdue complaints", params: "breached=1" },
                { id: "urgent", name: "Urgent priority", params: "priority=urgent,high" },
              ]}
            />
          </div>
        }
      />

      <ServiceRequestsTable rows={result.rows} canDelete={can(session.roles, "service_request.delete", session.permissions)} colOrder={colOrder} extraCols={extraCols} />
    </div>
  );
}
