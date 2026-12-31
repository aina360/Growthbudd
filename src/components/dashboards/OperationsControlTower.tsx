/**
 * The Operations Dashboard — pending work across the team, one of the role
 * dashboards picked from the Dashboard dropdown (a system dashboard at
 * /dashboard/<id>). Built from the 50-section operations brief, laid out by
 * the dashboard cleanup's D5; the sections and what they count are unchanged:
 *
 *   [Operations Dashboard ▾] ☆                                   ⋯
 *   Showing: whole firm                                    Updated 5:21 PM
 *                    [Today ▾] [RM ▾] [Status ▾] [+ Filter]  Apply  Save filter
 *   [Queue] [Overdue & escalations ⓘ] [Team load] [Rejections] [Compliance]   [New transaction request] [Assign records]
 *   ─ the active tab's sections, and only those are loaded ─
 *
 * The Compliance tab is the compliance cards of the widget library (gaps,
 * expiries, complaints), through the viewer's record access.
 *
 * Filters are the shared dashboard filter bar's (lib/dashboards/system), saved
 * under this dashboard. The dashboard resolves them (URL → the viewer's saved
 * filter → defaults Today + Open; components/dashboards/system/centres.tsx);
 * this component maps them onto the tower's own filter model through the same
 * parser the CSV export uses (lib/dashboard/ops/params.ts), so an export is
 * exactly what is on screen.
 *
 * What a "request" is, and every derived field (type, value, pending-with), is
 * defined once in lib/dashboard/ops/window.ts; who sees what, in
 * lib/dashboard/ops/access.ts. Each band streams in its own Suspense and its
 * transaction goes through runLimit(4).
 */

import { Suspense, type ReactNode } from "react";
import Link from "next/link";
import { Info } from "lucide-react";
import { sql } from "drizzle-orm";

import { withTenant } from "@/db/client";
import type { SessionUser } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { DashboardFilterBar } from "@/components/dashboards/system/DashboardFilterBar";
import type { SavedFilterList } from "@/lib/dashboards/system/saved-filters";
import { EmbeddedWidgets } from "@/components/dashboards/system/EmbeddedWidgets";
import { formatMoney } from "@/lib/format";
import { loadDashboardThresholds } from "@/lib/dashboard/thresholds";
import { runLimit } from "@/lib/dashboard/run-limit";
import { opsAccess } from "@/lib/dashboard/ops/access";
import { istToday, parseOpsFilter, parseOpsPeriod, parseRupees } from "@/lib/dashboard/ops/params";
import {
  AGE_BUCKETS, DUE_STATES, FINANCIAL_KINDS, MODE_FILTERS, OPS_KINDS, OPS_ROLES, PENDING_WITH, PRIORITIES, STATUS_FILTERS, textArray, type OpsWindow,
} from "@/lib/dashboard/ops/window";
import { loadDayCounts } from "@/lib/dashboard/ops/queue";
import {
  loadCarryForward, loadDueView, loadFeedValue, loadVolume,
} from "@/lib/dashboard/ops/flow";
import { loadDebitCalendar, loadRejectionFishbone, loadRejections, loadSipControl } from "@/lib/dashboard/ops/sip";
import { DebitCalendarPanel, RejectionCausesPanel } from "./ops/OpsRejectionCharts";
import {
  loadApprovals, loadBackOffice, loadBranchWise, loadFinancialTasks, loadNonFinancialTasks, loadProductivity, loadRmWise, loadTeam,
} from "@/lib/dashboard/ops/people";
import {
  loadClientMaster, loadExternal, loadHighValue, loadNoUpdate, loadOpsDataQuality, loadPendingWith, loadQueries,
  loadRejected, loadUnassigned,
} from "@/lib/dashboard/ops/exceptions";
import { loadBookedVsRta } from "@/lib/dashboard/ops/booked-rta";
import { BookedRtaPanel } from "./ops/OpsBookedRta";
import { SYSTEM_DASHBOARD_BY_KEY } from "@/lib/dashboards/system/definitions";
import type { DataAccess } from "@/lib/dashboards/system/access";
import { FILTER_FIELDS, filterStateToParams, type FilterKey, type FilterState } from "@/lib/dashboards/system/filters";
import { CATEGORY_OPTIONS, type FilterOptions, type Option } from "@/lib/dashboards/system/options";
import { cn } from "@/lib/utils";

import {
  ApprovalsPanel, BackOfficePanel, BranchRmPanel, ExternalPanel, HighValuePanel, NoUpdatePanel, OpsQuickActions,
  PendingWithPanel, ProductivityPanel, QualityPanel, QueriesPanel, RejectedPanel, RejectionsPanel, SipControlPanel,
  DuePanel, StandupPanel, TaskQueuePanel, TeamPanel, TimelinePanel, UnassignedPanel, ValuePanel, VolumePanel,
} from "./ops";

/* ───────────────────────────── tabs ───────────────────────────── */

export const OPS_TABS = [
  { key: "queue", label: "Queue" },
  { key: "overdue", label: "Overdue & escalations" },
  { key: "team", label: "Team load" },
  { key: "rejections", label: "Rejections" },
  { key: "compliance", label: "Compliance" },
] as const;
export type OpsTab = (typeof OPS_TABS)[number]["key"];

/** Which tab each section lives on — a link to a section opens its tab first. */
const TAB_OF: Record<string, OpsTab> = {
  standup: "queue", attention: "queue", queue: "queue", "high-value": "queue", volume: "queue", queries: "queue",
  financial: "queue", unassigned: "queue",
  due: "overdue", tat: "overdue", carry: "overdue", "no-update": "overdue", quality: "overdue", review: "overdue",
  team: "team", "pending-with": "team", external: "team", "branch-rm": "team",
  sip: "rejections", rejected: "rejections", docs: "rejections", "booked-rta": "rejections",
};

/** Params that choose a view inside a tab, not a filter. Carried from tab to tab. */
// "sf" is the saved filter showing (lib/dashboards/system/saved-filters): a link inside the page keeps it.
const VIEW_PARAMS = ["hv", "nu", "eod", "vh", "review", "sf"] as const;
/** Params the filter bar owns. */
const FILTER_PARAMS = new Set<string>(["period", "from", "to", ...Object.values(FILTER_FIELDS).map((f) => f.param)]);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/* ───────────────────────────── layout cells ───────────────────────────── */

/** The brief's MOBILE priority on the Queue tab; from `lg` up every cell is `order-none` (desktop row order). */
const ORDER = {
  standup: "order-1", attention: "order-2", queue: "order-3", queries: "order-4", tasks: "order-5",
  strip: "order-6", highValue: "order-7", rest: "order-10",
} as const;
type OrderKey = keyof typeof ORDER;

function Cell({ order = "rest", wide = true, id, children }: { order?: OrderKey; wide?: boolean; id?: string; children: ReactNode }) {
  return (
    <div id={id} className={cn(ORDER[order], "min-w-0 scroll-mt-20 lg:order-none", wide && "2xl:col-span-2")}>
      {children}
    </div>
  );
}

function Loading({ order = "rest", wide = true }: { order?: OrderKey; wide?: boolean }) {
  return (
    <Cell order={order} wide={wide}>
      <div className="card-surface animate-pulse space-y-3 p-5" aria-hidden>
        <div className="h-4 w-1/3 rounded bg-secondary" />
        <div className="h-24 rounded-lg bg-secondary" />
        <div className="h-3 w-2/3 rounded bg-secondary" />
      </div>
    </Cell>
  );
}

type Tx = Parameters<Parameters<typeof withTenant>[1]>[0];
type Run = <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;
type Hrefs = Record<string, string>;
type Over = Record<string, string | null>;
type Person = { id: string; name: string | null };

const HV_PRESETS = [100_000, 500_000, 1_000_000, 2_500_000, 5_000_000];
const HV_LABEL: Record<number, string> = { 100000: "₹1 L+", 500000: "₹5 L+", 1000000: "₹10 L+", 2500000: "₹25 L+", 5000000: "₹50 L+" };
const NU_PRESETS = [1, 2, 3, 5];

export async function OperationsControlTower({
  session, basePath, sp, state, defaults, explicit, usingSaved, savedList, dashboardId,
}: {
  session: SessionUser;
  /** Where this dashboard lives (/dashboard/<id>) — every link it builds back to itself starts here. */
  basePath: string;
  /** The URL. Filters come in through `state`; only the tab and view params are read from here. */
  sp: Record<string, string | string[] | undefined>;
  /** The filters in force: the URL's, else the viewer's saved filter, else `defaults`. */
  state: FilterState;
  defaults: FilterState;
  /** The URL set the filters (so links carry them); otherwise links leave them out and the page resolves them again. */
  explicit: boolean;
  usingSaved: boolean;
  /** The viewer's saved filters for this dashboard, and which one is showing. */
  savedList: SavedFilterList;
  /** This dashboard's id — where "Save filter" stores this viewer's filter. */
  dashboardId: string;
}) {
  const now = new Date();
  const access = opsAccess(session);
  const def = SYSTEM_DASHBOARD_BY_KEY.operations;
  const fieldKeys: FilterKey[] = [...(def.filters.pinned ?? []), ...def.filters.fields];

  const limit = runLimit(4);
  const run: Run = (fn) =>
    limit(() => withTenant(session.tenantId, fn, {
      userId: session.userId,
      branchId: session.branchId ?? undefined,
      roles: session.roles,
    }));

  // Thresholds and the filter bar's choices — small, and the header needs them first.
  const [t, meta] = await run(async (tx) => {
    const th = await loadDashboardThresholds(tx);
    const branches = access.scope.kind === "firm"
      ? (await tx.execute(sql`SELECT id::text AS id, name FROM branches WHERE tenant_id = ${session.tenantId}::uuid ORDER BY name`)).rows as Person[]
      : [];
    const rms = (await tx.execute(sql`
      SELECT DISTINCT u.id::text AS id, u.name FROM users u
       WHERE u.tenant_id = ${session.tenantId}::uuid AND u.roles && ARRAY['rm', 'branch_head']::text[]
         AND u.status <> 'offboarded'
         ${access.scope.kind === "branch" ? sql`AND u.branch_id = ${access.scope.branchId}::uuid` : sql``}
       ORDER BY u.name
    `)).rows as Person[];
    const execs = (await tx.execute(sql`
      SELECT u.id::text AS id, u.name FROM users u
       WHERE u.tenant_id = ${session.tenantId}::uuid AND u.status = 'active'
         AND (u.roles && ${textArray(OPS_ROLES)} OR u.id IN (
               SELECT DISTINCT assignee_id FROM tasks WHERE tenant_id = ${session.tenantId}::uuid AND deleted_at IS NULL
                  AND status IN ('open', 'in_progress', 'blocked') AND assignee_id IS NOT NULL
                  AND (department IN ('operations', 'back_office') OR type = 'back_office_work')))
       ORDER BY u.name
    `)).rows as Person[];
    // A drill-down (an RM row, a team member) can filter on someone the lists
    // above leave out — an RM who has left, an assignee outside operations.
    // Their names are fetched so the chip reads as a name, not an id.
    const known = new Set([...rms, ...execs].map((u) => u.id));
    const referenced = [...new Set([...(state.values.rm ?? []), ...(state.values.executive ?? [])])]
      .filter((x) => UUID.test(x) && !known.has(x));
    const others = referenced.length
      ? (await tx.execute(sql`
          SELECT id::text AS id, name FROM users
           WHERE tenant_id = ${session.tenantId}::uuid AND id IN (${sql.join(referenced.map((x) => sql`${x}::uuid`), sql`, `)})
        `)).rows as Person[]
      : [];
    return [th, { branches, rms, execs, others }] as const;
  });

  /* ── the filter bar's choices, and the filters they allow ─────────────── */
  const opt = (xs: Person[]): Option[] => xs.map((x) => ({ value: x.id, label: x.name ?? "—" }));
  const options: FilterOptions = {
    // "Me" = work assigned to the viewer (lib/dashboard/ops/window.ts, OpsFilter.mine).
    rm: [{ value: "me", label: "Me" }, ...opt(meta.rms), ...opt(meta.others.filter((u) => state.values.rm?.includes(u.id)))],
    status: STATUS_FILTERS.map((s) => ({ value: s.key, label: s.label })),
    ...(meta.branches.length ? { branch: opt(meta.branches) } : {}),
    executive: [
      { value: "none", label: "Not assigned" },
      ...opt(meta.execs),
      ...opt(meta.others.filter((u) => state.values.executive?.includes(u.id))),
    ],
    requestType: OPS_KINDS.map((k) => ({ value: k.key, label: k.label })),
    priority: PRIORITIES.map((p) => ({ value: p.key, label: p.label })),
    dueState: DUE_STATES.map((s) => ({ value: s.key, label: s.label })),
    pendingWith: PENDING_WITH.map((p) => ({ value: p.key, label: p.label })),
    ageing: AGE_BUCKETS.map((b) => ({ value: b.key, label: b.label })),
    mode: MODE_FILTERS.map((m) => ({ value: m.key, label: m.label })),
    category: CATEGORY_OPTIONS,
  };
  // Only fields this page offers, and only values it knows. A filter the
  // viewer cannot use (Branch, for anyone locked to a branch) is dropped,
  // never silently applied.
  const values: FilterState["values"] = {};
  for (const k of fieldKeys) {
    const keep = (state.values[k] ?? []).filter((v) => options[k]?.some((o) => o.value === v));
    if (keep.length) values[k] = keep;
  }
  const clean: FilterState = { ...state, values };
  const bar = {
    rm: false,
    branch: false,
    pinned: def.filters.pinned ?? [],
    extras: def.filters.fields.filter((k) => (options[k]?.length ?? 0) > 0),
  };

  /* ── the tower's window, parsed exactly as the export parses it ────────── */
  const filterQuery = filterStateToParams(clean);
  const filterParams = Object.fromEntries(filterQuery.entries());
  const filter = parseOpsFilter(filterParams, session.userId);
  const p = parseOpsPeriod(filterParams, now);
  const today = istToday(now);
  const w: OpsWindow = {
    tenantId: session.tenantId, userId: session.userId, scope: access.scope, filter,
    from: p.from, to: p.to, today, periodLabel: p.label, t,
  };
  const exportQuery = filterQuery.toString();

  /* ── URL state: tab and view params ───────────────────────────────────── */
  const one = (k: string) => {
    const v = sp[k];
    return (Array.isArray(v) ? v[0] : v) ?? "";
  };
  const tab: OpsTab = OPS_TABS.find((x) => x.key === (one("tab") === "sla" ? "overdue" : one("tab")))?.key ?? "queue";
  const view = new URLSearchParams();
  for (const k of VIEW_PARAMS) if (one(k)) view.set(k, one(k));

  /**
   * A link inside the page. The filters in force are written into it when the
   * URL set them, or when the link changes one — a drill-down only narrows
   * what is on screen. A plain tab switch on the default view leaves them out,
   * so the saved filter (or the defaults) keeps applying.
   */
  const params = (tabKey: OpsTab, over: Over = {}) => {
    const out = new URLSearchParams();
    if (explicit || Object.keys(over).some((k) => FILTER_PARAMS.has(k))) for (const [k, v] of filterQuery) out.set(k, v);
    for (const [k, v] of view) out.set(k, v);
    if (tabKey !== "queue") out.set("tab", tabKey);
    for (const [k, v] of Object.entries(over)) {
      if (v == null) out.delete(k);
      else out.set(k, v);
    }
    return out;
  };
  const href = (tabKey: OpsTab, over: Over = {}, anchor = "") => {
    const q = params(tabKey, over).toString();
    return `${basePath}${q ? `?${q}` : ""}${anchor ? `#${anchor}` : ""}`;
  };
  /** A section by its anchor, on whichever tab holds it. */
  const at = (anchor: string, over: Over = {}) => href(TAB_OF[anchor] ?? "queue", over, anchor);
  /** Loaders speak in bare anchors ("#rejected"); here they become the right tab. */
  const resolve = (h: string) => (h === "#no-remarks" ? list("no_remarks")
    : h === "#no-remarks-fin" ? list("no_remarks", { kind: FINANCIAL_KINDS.join(",") })
    : h.startsWith("#") ? at(h.slice(1)) : h);

  const highValue = parseRupees(one("hv"), t.opsHighValue);
  const nuRaw = Number(one("nu"));
  const noUpdateDays = Number.isInteger(nuRaw) && nuRaw >= 1 && nuRaw <= 60 ? nuRaw : t.opsNoUpdateDays;
  const eod = one("eod") === "1";
  // Volume and value follow the dashboard's period until one of their own buttons is pressed.
  const vh = ["today", "week", "mtd"].includes(one("vh")) ? one("vh") : "";
  const monday = (() => {
    const d = new Date(`${today}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    return d.toISOString().slice(0, 10);
  })();
  const vFrom = vh === "week" ? monday : vh === "mtd" ? `${today.slice(0, 8)}01` : vh === "today" ? today : w.from;
  const vTo = vh ? today : w.to;
  const vLabel = vh === "week" ? "This week" : vh === "mtd" ? "This month" : vh === "today" ? "Today" : w.periodLabel;

  /**
   * A figure's own list of requests (/dashboard/operations/requests,
   * lib/dashboard/ops/request-list.ts) with the filters in force. The figures
   * used to link to a "#queue" section that is no longer on the page, so a
   * click reloaded the dashboard and showed nothing.
   */
  const list = (view: string, over: Record<string, string> = {}) => {
    const q = new URLSearchParams(filterQuery);
    for (const [k, v] of Object.entries(over)) q.set(k, v);
    q.set("view", view);
    q.set("back", basePath);
    return `/dashboard/operations/requests?${q}`;
  };

  /** A register's own list with the tower's client filters (and, for service requests, who they are assigned to). */
  const register = (path: string, extra: Record<string, string>, assignees = false) => {
    const q = new URLSearchParams(extra);
    const branch = access.scope.kind === "branch" ? [access.scope.branchId] : filter.branchIds ?? [];
    if (branch.length) q.set("branch", branch.join(","));
    if (filter.rmIds?.length) q.set("rm", filter.rmIds.join(","));
    if (filter.categories?.length) q.set("category", filter.categories.join(","));
    if (assignees && !q.has("assignee")) {
      const who = access.scope.kind === "self" ? [access.scope.userId] : filter.mine ? [filter.mine] : filter.execIds ?? [];
      if (who.length) q.set("assignee", who.join(","));
    }
    return `${path}?${q}`;
  };
  const SR_OPEN = "open,in_progress,escalated,waiting_customer";
  const srList = (extra: Record<string, string>) => register("/dashboard/service-requests", extra, true);
  const otherKinds = OPS_KINDS.map((k) => k.key).filter((k) => !(FINANCIAL_KINDS as string[]).includes(k));

  const hrefs: Hrefs = {
    queue: list("open"),
    breached: list("open", { due: "overdue" }),
    dueLater: list("open", { due: "later" }),
    highValue: at("high-value"),
    sip: at("sip"),
    docs: list("open", { kind: "documentation" }),
    docsBreached: list("open", { kind: "documentation", due: "overdue" }),
    unassigned: list("open", { exec: "none" }),
    // The stand-up / closure figures, each its own list.
    carry: list("carry"),
    receivedToday: list("received_today"),
    completedToday: list("completed_today"),
    dueToday: list("due_today"),
    dueUnresolved: list("due_unresolved"),
    highValueList: list("high_value", { hv: String(highValue) }),
    received: list("received"),
    completed: list("completed"),
    sipOpen: register("/dashboard/sip-rejections", { recovery: "pending,client_contacted,bank_issue,mandate_issue" }),
    queriesOverdue: srList({ breached: "1" }),
    queriesOpen: srList({ status: SR_OPEN }),
    queriesUnassigned: srList({ status: SR_OPEN, assignee: "none" }),
    unassignedTxn: list("open", { exec: "none", kind: FINANCIAL_KINDS.join(",") }),
    unassignedTasks: list("open", { exec: "none", kind: otherKinds.filter((k) => k !== "documentation").join(",") }),
    unassignedDocs: list("open", { exec: "none", kind: "documentation" }),
    financial: list("open", { kind: FINANCIAL_KINDS.join(",") }),
    nonFinancial: list("open", { kind: otherKinds.join(",") }),
    rejectedToday: at("rejected", { period: "today" }),
    regReceived: list("received", { kind: "sip_registration" }),
    stopReceived: list("received", { kind: "sip_stop" }),
    queries: at("queries"),
    rejected: at("rejected"),
    pendingWith: at("pending-with"),
    tat: list("completed"),
    morning: at("standup", { eod: null }),
    closure: at("standup", { eod: "1" }),
    reg: list("open", { kind: "sip_registration" }),
    mod: list("open", { kind: "sip_modification" }),
    stop: list("open", { kind: "sip_stop" }),
    today: at("volume", { vh: "today" }),
    week: at("volume", { vh: "week" }),
    mtd: at("volume", { vh: "mtd" }),
    weekly: at("review", { review: "weekly" }),
    monthly: at("review", { review: "monthly" }),
    ...Object.fromEntries(OPS_KINDS.map((k) => [`kind:${k.key}`, list("open", { kind: k.key })])),
  };

  const canEditAll = can(session.roles, "task.edit.all", session.permissions);
  const canEditOwn = can(session.roles, "task.edit.assigned", session.permissions);

  // §45 — the escalation levels, beside the tab rather than a paragraph on the page.
  const escalation = [
    "Escalation levels",
    "Level 1, attention: due today.",
    "Level 2, overdue: past its due date.",
    `Level 3, escalate: overdue by more than ${t.opsEscalateHours} h, or a ${formatMoney(highValue)}+ request past its due date.`,
    "The thresholds are in Settings → Dashboard thresholds.",
  ].join("\n");

  return (
    <div className="max-w-screen-2xl space-y-5">
      <DashboardFilterBar
        dashboardId={dashboardId}
        state={clean}
        defaults={defaults}
        options={options}
        bar={bar}
        usingSaved={usingSaved}
        saved={savedList}
      />

      {/* Quick actions first in reading order (and on a phone); tabs on the left from lg. */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="lg:order-2">
          <OpsQuickActions canCreate={canEditAll || canEditOwn} assignHref={hrefs.unassigned} />
        </div>
        <div role="tablist" aria-label="Operations views"
             className="inline-flex max-w-full flex-wrap items-center gap-1 self-start rounded-lg border border-border bg-secondary/40 p-1 lg:order-1">
          {OPS_TABS.map((x) => {
            const active = x.key === tab;
            return (
              <Link
                key={x.key}
                href={href(x.key)}
                role="tab"
                aria-selected={active}
                className={cn(
                  "inline-flex min-h-8 items-center gap-1.5 whitespace-nowrap rounded-md px-3 text-sm font-medium transition-colors",
                  active ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:bg-card/60 hover:text-foreground",
                )}
              >
                {x.label}
                {x.key === "overdue" && (
                  <span role="img" aria-label={escalation} title={escalation} className="cursor-help text-muted-foreground">
                    <Info className="size-3.5" aria-hidden />
                  </span>
                )}
              </Link>
            );
          })}
        </div>
      </div>

      <div role="tabpanel" aria-label={OPS_TABS.find((x) => x.key === tab)?.label}
           className="grid grid-cols-1 items-start gap-6 2xl:grid-cols-2">
        {tab === "queue" && (
          <>
            {/* §46–47 */}
            <Suspense fallback={<Loading order="standup" />}>
              <StandupBand run={run} w={w} highValue={highValue} eod={eod} hrefs={hrefs} />
            </Suspense>
            {/* §16 */}
            <Suspense fallback={<Loading order="highValue" />}>
              <HighValueBand run={run} w={w} threshold={highValue}
                presets={HV_PRESETS.map((v) => ({ value: v, label: HV_LABEL[v], href: at("high-value", { hv: String(v) }) }))}
                customAction={`${basePath}#high-value`}
                customHidden={[...params(TAB_OF["high-value"], { hv: null })]} />
            </Suspense>
            {/* §4–6 */}
            <Suspense fallback={<Loading />}>
              <VolumeBand run={run} w={w} vFrom={vFrom} vTo={vTo} vLabel={vLabel} vh={vh} hrefs={hrefs} />
            </Suspense>
            {/* §23–24 */}
            <Suspense fallback={<Loading order="queries" />}>
              <QueriesBand run={run} w={w} exportQuery={exportQuery} hrefs={hrefs} />
            </Suspense>
            {/* §20–22, §25 */}
            <Suspense fallback={<Loading order="tasks" />}>
              <TasksBand run={run} w={w} hrefs={hrefs} />
            </Suspense>
            {/* §30 */}
            <Suspense fallback={<Loading />}>
              <UnassignedBand run={run} w={w} hrefs={hrefs} />
            </Suspense>
          </>
        )}

        {tab === "overdue" && (
          <>
            {/* §7–8 */}
            <Suspense fallback={<Loading />}>
              <DueBand run={run} w={w} hrefs={hrefs} />
            </Suspense>
            {/* §36–37 */}
            <Suspense fallback={<Loading />}>
              <CarryBand run={run} w={w} highValue={highValue} />
            </Suspense>
            {/* §31, §28–29 */}
            <Suspense fallback={<Loading />}>
              <QualityBand run={run} w={w} noUpdateDays={noUpdateDays} resolve={resolve}
                presets={NU_PRESETS.map((v) => ({ value: v, href: at("no-update", { nu: String(v) }) }))}
                customAction={`${basePath}#no-update`}
                customHidden={[...params(TAB_OF["no-update"], { nu: null })]} />
            </Suspense>
          </>
        )}

        {tab === "team" && (
          <>
            {/* §17–19 */}
            <Suspense fallback={<Loading />}>
              <TeamBand run={run} w={w} list={list} />
            </Suspense>
            {/* §14, §32 */}
            <Suspense fallback={<Loading />}>
              <DependencyBand run={run} w={w} />
            </Suspense>
            {/* §26–27 */}
            <Suspense fallback={<Loading />}>
              <BranchRmBand run={run} w={w} list={list} />
            </Suspense>
          </>
        )}

        {tab === "rejections" && (
          <>
            {/* §9–12 */}
            <Suspense fallback={<Loading />}>
              <SipBand run={run} w={w} hrefs={hrefs} exportQuery={exportQuery} />
            </Suspense>
            {/* §15, §13 */}
            <Suspense fallback={<Loading />}>
              <RejectedDocsBand run={run} w={w} exportQuery={exportQuery} />
            </Suspense>
            {/* Booked business the RTA rejected, never reported or changed (lib/business/rta-match.ts) */}
            <Suspense fallback={<Loading />}>
              <BookedRtaBand run={run} w={w} />
            </Suspense>
          </>
        )}

        {tab === "compliance" && (
          <Suspense fallback={<Loading />}>
            <Cell id="compliance">
              <EmbeddedWidgets
                session={session}
                access={dataAccessOf(access.scope)}
                items={[
                  { key: "compliance_gaps", size: "M" },
                  { key: "complaints", size: "M" },
                  { key: "expiry_pipeline", size: "L" },
                ]}
                // The Branch and Client category filters and named RMs reach these cards; "Me" and
                // the request filters describe work, not clients, and do not.
                state={{
                  period: "month",
                  values: {
                    ...(clean.values.branch?.length ? { branch: clean.values.branch } : {}),
                    ...(clean.values.category?.length ? { category: clean.values.category } : {}),
                    ...((clean.values.rm ?? []).some((x) => UUID.test(x)) ? { rm: (clean.values.rm ?? []).filter((x) => UUID.test(x)) } : {}),
                  },
                }}
                emptyMessage="No compliance gaps, expiries or open complaints for these clients."
              />
            </Cell>
          </Suspense>
        )}
      </div>
    </div>
  );
}

/* ───────────────────────────── bands ───────────────────────────── */

function dataAccessOf(scope: OpsWindow["scope"]): DataAccess {
  return scope.kind === "firm" ? { kind: "firm" }
    : scope.kind === "branch" ? { kind: "branch", branchId: scope.branchId }
    : { kind: "self", userId: scope.userId };
}

async function StandupBand({ run, w, highValue, eod, hrefs }: { run: Run; w: OpsWindow; highValue: number; eod: boolean; hrefs: Hrefs }) {
  const counts = await run((tx) => loadDayCounts(tx, w, highValue));
  return <Cell order="standup" id="standup"><StandupPanel counts={counts} eod={eod} hrefs={hrefs} /></Cell>;
}

async function HighValueBand({ run, w, threshold, presets, customAction, customHidden }: {
  run: Run; w: OpsWindow; threshold: number; presets: Array<{ value: number; label: string; href: string }>;
  customAction: string; customHidden: Array<[string, string]>;
}) {
  const rows = await run((tx) => loadHighValue(tx, w, threshold));
  return (
    <Cell order="highValue" id="high-value">
      <HighValuePanel rows={rows} threshold={threshold} presets={presets} customAction={customAction} customHidden={customHidden} />
    </Cell>
  );
}

async function VolumeBand({ run, w, vFrom, vTo, vLabel, vh, hrefs }: {
  run: Run; w: OpsWindow; vFrom: string; vTo: string; vLabel: string; vh: string; hrefs: Hrefs;
}) {
  const [vol, val] = await run(async (tx) => [
    await loadVolume(tx, w, vFrom, vTo),
    await loadFeedValue(tx, w, vFrom, vTo),
  ] as const);
  return (
    <>
      <Cell wide={false} id="volume"><VolumePanel rows={vol} horizon={vh} horizonLabel={vLabel} hrefs={hrefs} /></Cell>
      <Cell wide={false}><ValuePanel data={val} horizonLabel={vLabel} /></Cell>
    </>
  );
}

async function QueriesBand({ run, w, exportQuery, hrefs }: { run: Run; w: OpsWindow; exportQuery: string; hrefs: Hrefs }) {
  const q = await run((tx) => loadQueries(tx, w));
  return <Cell order="queries" id="queries"><QueriesPanel d={q} periodLabel={w.periodLabel} exportQuery={exportQuery} hrefs={hrefs} /></Cell>;
}

async function TasksBand({ run, w, hrefs }: { run: Run; w: OpsWindow; hrefs: Hrefs }) {
  const [fin, nonFin, approvals, bo] = await run(async (tx) => [
    await loadFinancialTasks(tx, w),
    await loadNonFinancialTasks(tx, w),
    await loadApprovals(tx, w),
    await loadBackOffice(tx, w),
  ] as const);
  return (
    <>
      <Cell order="tasks" wide={false} id="financial">
        <TaskQueuePanel q={fin} financial periodLabel={w.periodLabel} href={hrefs.financial} />
      </Cell>
      <Cell order="tasks" wide={false}>
        <TaskQueuePanel q={nonFin} financial={false} periodLabel={w.periodLabel} href={hrefs.nonFinancial} />
      </Cell>
      <Cell wide={false}><ApprovalsPanel a={approvals} /></Cell>
      <Cell wide={false}><BackOfficePanel d={bo} periodLabel={w.periodLabel} /></Cell>
    </>
  );
}

async function UnassignedBand({ run, w, hrefs }: { run: Run; w: OpsWindow; hrefs: Hrefs }) {
  const u = await run((tx) => loadUnassigned(tx, w));
  return <Cell id="unassigned"><UnassignedPanel u={u} hrefs={hrefs} /></Cell>;
}

async function DueBand({ run, w, hrefs }: { run: Run; w: OpsWindow; hrefs: Hrefs }) {
  const due = await run((tx) => loadDueView(tx, w));
  return <Cell id="due"><DuePanel due={due} periodLabel={w.periodLabel} hrefs={hrefs} /></Cell>;
}

async function CarryBand({ run, w, highValue }: { run: Run; w: OpsWindow; highValue: number }) {
  const [counts, days] = await run(async (tx) => [await loadDayCounts(tx, w, highValue), await loadCarryForward(tx, w)] as const);
  return <Cell id="carry"><TimelinePanel counts={counts} days={days} /></Cell>;
}

async function QualityBand({ run, w, noUpdateDays, resolve, presets, customAction, customHidden }: {
  run: Run; w: OpsWindow; noUpdateDays: number; resolve: (h: string) => string;
  presets: Array<{ value: number; href: string }>; customAction: string; customHidden: Array<[string, string]>;
}) {
  const [stale, cards, master] = await run(async (tx) => [
    await loadNoUpdate(tx, w, noUpdateDays),
    await loadOpsDataQuality(tx, w),
    await loadClientMaster(tx, w),
  ] as const);
  return (
    <>
      <Cell id="no-update">
        <NoUpdatePanel d={stale} days={noUpdateDays} presets={presets} customAction={customAction} customHidden={customHidden} />
      </Cell>
      <Cell id="quality">
        <QualityPanel cards={cards.map((c) => (c.href ? { ...c, href: resolve(c.href) } : c))} master={master} />
      </Cell>
    </>
  );
}

type ListHref = (view: string, over?: Record<string, string>) => string;

async function TeamBand({ run, w, list }: { run: Run; w: OpsWindow; list: ListHref }) {
  const [team, prod] = await run(async (tx) => [await loadTeam(tx, w), await loadProductivity(tx, w)] as const);
  const hrefFor: Record<string, string> = { none: list("open", { exec: "none" }) };
  for (const r of team) if (r.id) hrefFor[r.id] = list("open", { exec: r.id });
  return (
    <>
      <Cell id="team"><TeamPanel rows={team} hrefFor={hrefFor} /></Cell>
      <Cell><ProductivityPanel p={prod} /></Cell>
    </>
  );
}

async function DependencyBand({ run, w }: { run: Run; w: OpsWindow }) {
  const [pending, external] = await run(async (tx) => [await loadPendingWith(tx, w), await loadExternal(tx, w)] as const);
  return (
    <>
      <Cell wide={false} id="pending-with"><PendingWithPanel rows={pending} /></Cell>
      <Cell wide={false} id="external"><ExternalPanel d={external} /></Cell>
    </>
  );
}

async function BranchRmBand({ run, w, list }: { run: Run; w: OpsWindow; list: ListHref }) {
  const [branches, rms] = await run(async (tx) => [await loadBranchWise(tx, w), await loadRmWise(tx, w)] as const);
  return (
    <Cell id="branch-rm">
      <BranchRmPanel branches={branches} rms={rms} periodLabel={w.periodLabel}
        branchHref={(id) => (id && w.scope.kind === "firm" ? list("open", { branch: id }) : list("open"))}
        rmHref={(id) => (id ? list("open", { rm: id }) : list("open"))} />
    </Cell>
  );
}

async function SipBand({ run, w, hrefs, exportQuery }: { run: Run; w: OpsWindow; hrefs: Hrefs; exportQuery: string }) {
  const [control, rejections, causes, calendar] = await run(async (tx) => [
    await loadSipControl(tx, w), await loadRejections(tx, w), await loadRejectionFishbone(tx, w), await loadDebitCalendar(tx, w),
  ] as const);
  return (
    <>
      <Cell id="sip"><SipControlPanel c={control} periodLabel={w.periodLabel} hrefs={hrefs} /></Cell>
      <Cell><RejectionsPanel d={rejections} periodLabel={w.periodLabel} exportQuery={exportQuery} waitDays={w.t.sipRejectionSlaDays} /></Cell>
      {causes.total > 0 && <Cell id="sip-causes"><RejectionCausesPanel f={causes} periodLabel={w.periodLabel} /></Cell>}
      {calendar.days.some((d) => d.sips || d.rejections) && <Cell id="sip-calendar"><DebitCalendarPanel c={calendar} /></Cell>}
    </>
  );
}

async function BookedRtaBand({ run, w }: { run: Run; w: OpsWindow }) {
  const d = await run((tx) => loadBookedVsRta(tx, w));
  return <Cell id="booked-rta"><BookedRtaPanel d={d} periodLabel={w.periodLabel} /></Cell>;
}

async function RejectedDocsBand({ run, w, exportQuery }: { run: Run; w: OpsWindow; exportQuery: string }) {
  const rejected = await run((tx) => loadRejected(tx, w));
  return <Cell id="rejected"><RejectedPanel d={rejected} periodLabel={w.periodLabel} exportQuery={exportQuery} /></Cell>;
}
