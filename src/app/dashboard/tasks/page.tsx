import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { ClientFilterNote } from "@/components/investors/ClientFilterNote";
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { FileUp, Plus, ListChecks } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { withTenant } from "@/db/client";
import { tasks, users, investors, leads } from "@/db/schema";
import { requireSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { loadTenantLicense } from "@/lib/auth/license";
import { DailyReportButton } from "@/components/tasks/DailyReportButton";
import { canDownloadDailyReport } from "@/lib/tasks/daily-report/access";
import { indiaDay, previousDay } from "@/lib/tasks/daily-report/core";
import { CompactFilterBar } from "@/components/common/CompactFilterBar";
import { ExportButton } from "@/components/export/ExportButton";
import { Pager } from "@/components/common/Pager";
import { rowsPerPage } from "@/lib/list-rows/server";
import { dateRangeCond, timeRangeCond } from "@/lib/filters/date-range";
import { CustomViews } from "@/components/common/CustomViews";
import { ColumnManager } from "@/components/common/ColumnManager";
import { readColumnPrefs } from "@/lib/list-columns/server";
import { EXTRA_PREFIX, orderKeys } from "@/lib/list-columns/prefs";
import { taskColumns, taskPinned } from "@/lib/list-columns/task-columns";
import { loadTaskExtra, taskExtraColumns, taskExtraOptions } from "@/lib/list-columns/task-fields";
import { TASK_CLIENT_COLUMN_FIRST_FLAG } from "@/lib/tasks/client-column-first";
import { TaskViewSelect } from "./TaskViewSelect";
import { TaskList } from "./TaskList";
import { TaskKanban } from "./TaskKanban";
import { buttonClass } from "@/components/ui/button-class";
import { overdueTaskSql, staffWhere, taskAwaitingSql } from "@/lib/metrics";
import { FINANCIAL_TASK_TYPES, taskIsAbout } from "@/lib/dashboard/my/window";
import { subTaskAssignedToSql, taskClientVisibleSql, taskLeadVisibleSql, taskScopeSql } from "@/lib/tasks/scope";
import { stepToMeSql } from "@/lib/tasks/own-step-server";
import { OWN_STEP_FLAG } from "@/lib/tasks/own-step";
import { TASK_MIS_FLAG } from "@/lib/reports/task-mis-core";
import { escalatedToSql } from "@/lib/tasks/escalation-ladder";
import { taskFlagConds } from "@/lib/tasks/flag-filter";
import { TASK_TODAY_START } from "@/lib/tasks/due-sql";
import { worksOnSql } from "@/lib/tasks/collaborators-sql";
import { collaboratorsOf } from "@/lib/tasks/collaborators";
import { teamChips, teamStripEnabled, type TeamPerson } from "@/lib/tasks/team-strip";
import { TASKS_DEFAULT_MINE_FLAG, tasksView } from "@/lib/tasks/default-view";
import { taskClientPanShown, taskRowPan } from "@/lib/tasks/client-pan";
import { taskTagConds, taskTagsInUseSql } from "@/lib/tasks/tags-filter";
import { taskSearchSql } from "@/lib/tasks/search";
import { TeamTaskStrip } from "./TeamTaskStrip";
import { SheetGrid } from "@/components/sheet/SheetGrid";
import { SheetFill, SheetPage } from "@/components/sheet/SheetPage";
import { SHEET_PAGE_SIZE, canUseSheet, sheetPageKey, taskSheet } from "@/lib/sheet/page-data";
import { indiaToday } from "@/lib/sheet/core";
import { TASK_LIST_STATUS_FLAG, TASK_SHEET_FLAG } from "@/lib/tasks/status-choices";
import { workScopeOf } from "@/lib/tasks/status-choices";
import { TASK_STATUS_FILTER_OPTIONS, hasStepValue, taskStatusMatchSql } from "@/lib/tasks/status-filter";
import { AdvancedFilterButton } from "@/components/filter/AdvancedFilterButton";
import { ADVANCED_FILTER_PARAM, decodeAdvancedFilter, filterMentions, legacyFilterHref } from "@/lib/filter/url-ast";
import { astExistsCondition } from "@/lib/filter/embed";
import { loadAdvancedFilterOptions } from "@/lib/filter/options";

export const dynamic = "force-dynamic";

// Aliased users join to resolve the task creator's name ("assigned by").
const taskCreator = alias(users, "task_creator");

/** Statuses that are still somebody's work. */
const OPEN_STATUSES = ["open", "in_progress", "blocked"] as const;
type Tab = "" | "overdue" | "today" | "upcoming" | "completed";

// Day boundaries in India time. The database runs in UTC, so a bare
// current_date turns over at 05:30 IST and a task due at 9am shows as
// "tomorrow" for the first five and a half hours of the day.
const IST_TODAY = sql`(now() AT TIME ZONE 'Asia/Kolkata')::date`;
const DUE_DAY = sql`(${tasks.dueAt} AT TIME ZONE 'Asia/Kolkata')::date`;

export default async function TasksPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const session = await requireSession();
  const sp = await searchParams;
  // A task opens as its own page. ?task=<id> (dashboards, palette, emails) and
  // ?focus=<id> (record timelines, notifications — never read before) go there,
  // in list and board view alike.
  const openId = sp.task ?? sp.focus;
  if (openId && /^[0-9a-f-]{36}$/i.test(openId)) redirect(`/dashboard/tasks/${openId}`);
  // A link saved with the older condition builder (?adv=) opens as today's.
  const legacyHref = legacyFilterHref("/dashboard/tasks", sp);
  if (legacyHref) redirect(legacyHref);
  // The Zoho-style "Advanced filter" popup (AdvancedFilterButton).
  const advancedFilter = decodeAdvancedFilter(sp[ADVANCED_FILTER_PARAM]);
  const q = (sp.q ?? "").trim();
  const statusFilter = (sp.status ?? "").split(",").filter(Boolean);
  /** One client's tasks (the client page's Related List links here). Only narrows. */
  const investorFilter = sp.investor && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(sp.investor) ? sp.investor : "";
  const priorityFilter = (sp.priority ?? "").split(",").filter(Boolean);
  const typeFilter = (sp.type ?? "").split(",").filter(Boolean);
  const deptFilter = (sp.department ?? "").split(",").filter(Boolean);
  const assigneeFilter = (sp.assignee ?? "").split(",").filter(Boolean);
  // "Assigned by" — who the task is from (created_by_id, as the "Assigned by me" view reads it).
  const assignedByFilter = (sp.assigned_by ?? "").split(",").filter(Boolean);
  // branch — the dashboard's tasks link for a branch: tasks assigned to someone
  // in it (tasks are a staff fact — lib/metrics staffWhere).
  const branchFilter = (sp.branch ?? "").split(",").filter(Boolean);
  const tagsFilter = (sp.tags ?? "").split(",").filter(Boolean);
  const flagFilter = (sp.flag ?? "").split(",").filter(Boolean);
  // Due filter — CSV multi-select: today | overdue
  const dueFilter = (sp.due ?? "").split(",").filter(Boolean);
  const approval = sp.approval ?? ""; // '' | 'pending' | 'mine' (awaiting sign-off)
  // The dashboard's Task summary drill-down (lib/metrics/work-summary.ts):
  //   fin=1|0  financial task types or not (FINANCIAL_TASK_TYPES)
  //   state=   all | pending | awaiting | completed — the card's own columns.
  //            "Awaiting input" is derived (blocked, or waiting on an
  //            approver), so it cannot be expressed as a status filter.
  const fin = sp.fin === "1" || sp.fin === "0" ? sp.fin : "";
  const state = (["all", "pending", "awaiting", "completed"] as const).includes(sp.state as any) ? (sp.state as string) : "";
  // Quick tab — WHEN: overdue (past its due time), today (due later today),
  // upcoming (due after today), completed. No tab = everything still open.
  const tab: Tab = (["overdue", "today", "upcoming", "completed"] as const).includes(sp.tab as any)
    ? (sp.tab as Tab)
    : "";
  // Scope and layout are independent axes, so a kanban can be scoped to "my
  // tasks" too. They used to share `?view=`, which made kanban a fourth tab and
  // therefore mutually exclusive with the scope tabs.
  //   ?view=   "" (all) | "to_me" (assigned to me) | "by_me" (I assigned)
  //   ?layout= "" (list) | "kanban"
  // Legacy `?view=kanban` links (bookmarks, saved views) still work: they map
  // to the all-tasks scope on the board layout.
  // Notifications link to `view=assigned_to_me` — the same tab as `to_me`.
  // tasksDefaultMine: the page opens on "Assigned to me"; "All tasks" is then
  // ?view=all (lib/tasks/default-view; Investment Options, We Care).
  const tenantFlags = (await loadTenantLicense(session.tenantId)).featureFlags ?? {};
  // Daily task report (one firm): Owner / Admin with its download permission.
  const showDailyReport = await canDownloadDailyReport(session);
  const mineDefault = tenantFlags[TASKS_DEFAULT_MINE_FLAG] === true;
  /** Reports → Task MIS, and Type of task in the Advanced filter. */
  const taskMis = tenantFlags[TASK_MIS_FLAG] === true;
  const rawView = tasksView(sp, mineDefault);
  const legacyKanban = rawView === "kanban";
  const view = legacyKanban ? "" : rawView;
  // Sheet view (a firm switch) needs its own permission, as on Clients; without it, the list.
  const canSheet = tenantFlags[TASK_SHEET_FLAG] === true && canUseSheet(session, "tasks");
  const layout = legacyKanban || sp.layout === "kanban" ? "kanban" : sp.layout === "sheet" && canSheet ? "sheet" : "list";
  const isKanban = layout === "kanban";
  const isSheet = layout === "sheet";
  // Sort (list and board) + pagination (list only; the kanban shows a wide unpaged slice).
  // Sort key carries its own direction (asc/desc) so the dropdown can offer both
  // without a separate dir param. Default = overdue first, then soonest due:
  // the order the work has to be done in. (It was newest-created first, which
  // put this morning's automation reminders above a task three days late.)
  const SORTS = ["smart", "created", "created_asc", "due", "due_desc", "priority", "title_asc", "title_desc"] as const;
  const sortKey: (typeof SORTS)[number] = SORTS.includes((sp.sort ?? "") as any)
    ? (sp.sort as (typeof SORTS)[number])
    : "smart";
  const page = Math.max(1, parseInt(sp.page ?? "1", 10) || 1);
  const PAGE_SIZE = isSheet ? SHEET_PAGE_SIZE : await rowsPerPage("tasks", 50);

  // Users with task.view.all see the whole firm; everyone else (RM, team
  // member) sees only what they're assigned to or created — matching the
  // matrix (and the subtitle promise).
  const canViewAll = can(session.roles, "task.view.all", session.permissions);
  // "By team member" — the Owner / Admin of a firm with the switch; the list only,
  // since the tabs its counts follow are not on the board.
  const showTeam = !isKanban && (await teamStripEnabled(session));
  // The client's PAN beside their name — a firm switch, and only where the licence shows PAN.
  const showPan = await taskClientPanShown(session);
  // "Manage columns" (list only): the person's order and added fields.
  const colPrefs = await readColumnPrefs("tasks");
  // Where the list has its own Status box, Status is not offered a second time as a field.
  const statusColumn = tenantFlags[TASK_LIST_STATUS_FLAG] === true;
  const extraCols = isKanban || isSheet ? [] : (await taskExtraColumns(session)).filter((c) => !statusColumn || c.key !== "status");
  const extraKeys = colPrefs.extra.filter((k) => extraCols.some((c) => c.key === k));
  const clientFirst = tenantFlags[TASK_CLIENT_COLUMN_FIRST_FLAG] === true;
  const columnDefs = taskColumns({ clientFirst, showPan, statusColumn });
  const pinned = taskPinned(clientFirst);

  const result = await withTenant(session.tenantId, async (tx) => {
    // Tenant predicate is mandatory under the superuser/RLS-bypass model.
    // Trashed (soft-deleted) tasks never appear in any list — only in Trash.
    const conds: any[] = [eq(tasks.tenantId, session.tenantId), isNull(tasks.deletedAt)];
    if (!canViewAll) {
      conds.push(or(
        // Assigned to me, or shared with me as a collaborator.
        worksOnSql(session.userId),
        eq(tasks.createdById, session.userId),
        // A sub-task of it delegated to me.
        subTaskAssignedToSql(sql`${tasks.meta}`, session.userId),
        // A teammate's "Need information" question waiting on me.
        sql`${tasks.meta}->'infoRequest'->>'askedToId' = ${session.userId}`,
        // An overdue task the escalation ladder brought to me.
        escalatedToSql("tasks", session.userId),
      )!);
    } else {
      // view.all reaches other people's tasks only when their client / lead
      // is in the viewer's scope (lib/tasks/scope.ts; escalated to them counts as their own).
      conds.push(await taskScopeSql(tx, session, "tasks"));
    }
    // Advanced-filter dropdowns list only what the viewer may see.
    const advancedOptions = await loadAdvancedFilterOptions(tx, "task", "tasks", and(...conds)!, taskMis ? [] : ["task_category"]);

    // View-tab scope: tasks assigned TO me, or tasks I assigned (created).
    // "Assigned to me" includes a task whose sub-task was delegated to me.
    if (view === "to_me") conds.push(or(worksOnSql(session.userId), stepToMeSql(tenantFlags[OWN_STEP_FLAG] === true, sql`${tasks.meta}`, sql`${tasks.status}`, session.userId))!);
    else if (view === "by_me") conds.push(eq(tasks.createdById, session.userId));

    // Status and the quick tabs apply to the LIST only — the KANBAN's columns
    // ARE the status dimension, so it must show every status (otherwise a
    // lingering status=open from a stat-card click collapses the board to one
    // column). They are kept apart from `conds` so each tab's count can be
    // taken over everything else the user has filtered by.
    //
    // What each tab means — ONE definition for its rows and its count.
    // "" (All open) is everything still open — in progress and blocked included,
    // they are work too — except when filtering by approval or the dashboard's
    // state, where pending tasks are usually in progress, or when the Advanced
    // filter asks about the status itself.
    // Overdue is the dashboard's overdue-tasks count and the sidebar badge:
    // not deleted, still to do, due before now (lib/metrics overdueTaskSql).
    const isOpen = inArray(tasks.status, [...OPEN_STATUSES]);
    const tabCond: Record<Tab, any> = {
      "": !approval && !state && !filterMentions(advancedFilter, "status") ? isOpen : sql`true`,
      overdue: overdueTaskSql("tasks"),
      today: and(isOpen, sql`${DUE_DAY} = ${IST_TODAY}`),
      upcoming: and(isOpen, sql`${DUE_DAY} > ${IST_TODAY}`),
      completed: eq(tasks.status, "completed"),
    };
    // The dashboard drill-down's state — set aside while a Status filter is on.
    const stateCond =
      state === "pending" ? sql`tasks.status IN ('open', 'in_progress') AND NOT ${taskAwaitingSql("tasks")}`
      : state === "awaiting" ? taskAwaitingSql("tasks")
      : state === "completed" ? eq(tasks.status, "completed")
      : null;
    // What narrows the list shown now but is cleared by clicking a tab (the
    // Status and Due filters) — see goTab in TaskViewSelect.
    const listConds: any[] = [];
    if (!isKanban) {
      if (statusFilter.length) {
        // A work step (We Care) is matched by what the Status box reads (lib/tasks/status-filter).
        listConds.push(hasStepValue(statusFilter) ? sql.raw(taskStatusMatchSql(statusFilter, "tasks")) : inArray(tasks.status, statusFilter as any));
        if (tab) listConds.push(tabCond[tab]);
      } else {
        listConds.push(tabCond[tab]);
        if (stateCond) listConds.push(stateCond);
      }
    }
    if (fin === "1") conds.push(inArray(tasks.type, [...FINANCIAL_TASK_TYPES] as any));
    else if (fin === "0") conds.push(sql`(tasks.type IS NULL OR tasks.type NOT IN (${sql.join(FINANCIAL_TASK_TYPES.map((t) => sql`${t}`), sql`, `)}))`);

    // Awaiting sign-off. 'pending' = any; 'mine' = ones this user approves.
    if (approval === "pending") conds.push(eq(tasks.approvalStatus, "pending"));
    else if (approval === "mine") {
      conds.push(eq(tasks.approvalStatus, "pending"));
      if (!canViewAll) conds.push(eq(tasks.createdById, session.userId));
    }

    if (investorFilter) conds.push(taskIsAbout("tasks", sql`${investorFilter}::uuid`));
    if (q) conds.push(await taskSearchSql(tx, session, q, sql`${users.name}`));
    if (priorityFilter.length) conds.push(inArray(tasks.priority, priorityFilter as any));
    if (typeFilter.length) conds.push(inArray(tasks.type, typeFilter as any));
    if (deptFilter.length) conds.push(inArray(tasks.department, deptFilter as any));
    if (branchFilter.length) {
      conds.push(staffWhere({ tenantId: session.tenantId, branchIds: branchFilter }, sql`${tasks.assigneeId}`));
    }
    conds.push(...taskTagConds(tagsFilter));
    conds.push(...taskFlagConds(flagFilter, session.userId));
    // The Zoho-style "Advanced filter" popover (AdvancedFilterButton) — any
    // number of catalog-field conditions, AND/OR'd together.
    if (advancedFilter) conds.push(astExistsCondition(advancedFilter, "task", tasks.id));
    // Entry and due ranges take a day or a day and time, India time (lib/filters/date-range).
    for (const [key, col] of [["entry", "tasks.entry_at"], ["due", "tasks.due_at"]] as const) {
      const range = timeRangeCond(sp, key, col);
      if (range) conds.push(range);
    }

    // Due filter — multi-select, OR'd together (today / overdue).
    if (dueFilter.length) {
      const dueConds: any[] = [];
      if (dueFilter.includes("today")) dueConds.push(sql`due_at::date = current_date`);
      if (dueFilter.includes("overdue")) dueConds.push(sql`due_at < ${TASK_TODAY_START}`);
      if (dueConds.length) listConds.push(dueConds.length === 1 ? dueConds[0] : or(...dueConds)!);
    }
    // On the India date, as the dashboard counts "created in the period"
    // (lib/metrics/work-summary.ts) — a task keyed at 00:30 IST is that day's.
    const dr = dateRangeCond(sp, "created", "(tasks.created_at AT TIME ZONE 'Asia/Kolkata')::date");
    if (dr) conds.push(dr);

    if (assignedByFilter.length) conds.push(inArray(tasks.createdById, assignedByFilter));

    // assignee — user ids, comma-separated (the dashboard's RM filter). Applied
    // last, so the "By team member" counts can be taken over everything else.
    const beforeAssignee = [...conds];
    if (assigneeFilter.length) conds.push(inArray(tasks.assigneeId, assigneeFilter as any));

    // The (n) on each tab: what clicking it will list — every other filter the
    // user set, tab, Status and Due aside. One query for all five.
    const countOf = (t: Tab) => sql<number>`count(*) FILTER (WHERE ${tabCond[t]})::int`;
    const [tabRow] = await tx
      .select({
        all: countOf(""),
        overdue: countOf("overdue"),
        today: countOf("today"),
        upcoming: countOf("upcoming"),
        completed: countOf("completed"),
      })
      .from(tasks)
      .leftJoin(users, eq(users.id, tasks.assigneeId))
      .where(and(...conds, !isKanban && stateCond ? stateCond : undefined) as any);

    const where = and(...conds, ...listConds);

    // Sort: soonest-due first with undated last (the natural "what's next"), or
    // by priority, or newest-created. Default fixed `due_at DESC` floated undated
    // tasks to the top (Postgres NULLS FIRST) which read backwards.
    const orderByExpr =
      sortKey === "smart"
        ? tab === "completed"
          ? sql`${tasks.completedAt} desc nulls last, ${tasks.updatedAt} desc` // most recently finished first
          : sql`case when ${tasks.dueAt} < ${TASK_TODAY_START} and ${tasks.status} in ('open','in_progress','blocked') then 0 else 1 end asc, ${tasks.dueAt} asc nulls last, ${tasks.createdAt} desc`
        : sortKey === "priority"
        ? sql`case ${tasks.priority} when 'urgent' then 0 when 'high' then 1 when 'normal' then 2 else 3 end asc, ${tasks.dueAt} asc nulls last, ${tasks.createdAt} desc`
        : sortKey === "created"
        ? sql`${tasks.createdAt} desc`
        : sortKey === "created_asc"
        ? sql`${tasks.createdAt} asc`
        : sortKey === "due_desc"
        ? sql`${tasks.dueAt} desc nulls last, ${tasks.createdAt} desc`
        : sortKey === "title_asc"
        ? sql`lower(${tasks.title}) asc`
        : sortKey === "title_desc"
        ? sql`lower(${tasks.title}) desc`
        : sql`${tasks.dueAt} asc nulls last, ${tasks.createdAt} desc`;

    // Total matching count (for the pager) — same predicate + join (search hits
    // the assignee name, so the join must be present).
    const totalRow = await tx
      .select({ c: sql<number>`count(*)::int` })
      .from(tasks)
      .leftJoin(users, eq(users.id, tasks.assigneeId))
      .where(where as any);
    const total = Number(totalRow[0]?.c ?? 0);

    // Join related entity profiles (Client/Investor and Lead). A task of mine
    // about a client / lead outside my scope keeps its title but names nobody.
    const clientVisible = await taskClientVisibleSql(tx, session, "tasks");
    const leadVisible = await taskLeadVisibleSql(tx, session, "tasks");
    const rows = await tx
      .select({
        task: tasks,
        assignee: users.name,
        createdBy: taskCreator.name,
        // The record the task is about: the explicit related_* link, else the
        // older subject_type / subject_id pair that workflows still write.
        investorId: sql<string | null>`CASE WHEN ${clientVisible} THEN ${investors.id} END`,
        investorName: sql<string | null>`CASE WHEN ${clientVisible} THEN ${investors.name} END`,
        // Read only when it will be shown, and blank with the name when the client is out of view.
        investorPan: showPan ? sql<string | null>`CASE WHEN ${clientVisible} THEN ${investors.pan} END` : sql<string | null>`NULL`,
        investorAvatarUrl: sql<string | null>`CASE WHEN ${clientVisible} THEN ${investors.avatarUrl} END`,
        leadId: sql<string | null>`CASE WHEN ${leadVisible} THEN ${leads.id} END`,
        leadName: sql<string | null>`CASE WHEN ${leadVisible} THEN ${leads.name} END`,
        leadAvatarUrl: sql<string | null>`CASE WHEN ${leadVisible} THEN ${leads.avatarUrl} END`,
      })
      .from(tasks)
      .leftJoin(users, eq(users.id, tasks.assigneeId))
      .leftJoin(taskCreator, eq(taskCreator.id, tasks.createdById))
      .leftJoin(
        investors,
        eq(investors.id, sql`coalesce(${tasks.relatedInvestorId}, case when ${tasks.subjectType} = 'investor' then ${tasks.subjectId} end)`)
      )
      .leftJoin(
        leads,
        eq(leads.id, sql`coalesce(${tasks.relatedLeadId}, case when ${tasks.subjectType} = 'lead' then ${tasks.subjectId} end)`)
      )
      .where(where as any)
      .orderBy(orderByExpr)
      .limit(isKanban ? 300 : PAGE_SIZE)
      .offset(isKanban ? 0 : (page - 1) * PAGE_SIZE);

    // Roster for the "Assigned to" / "Assigned by" filters.
    const rmRows = await tx.execute(sql`
      SELECT id, name FROM users
      WHERE tenant_id = ${session.tenantId}::uuid AND status = 'active'
      ORDER BY name ASC
    `);
    // Distinct tags in use — powers the Tags filter dropdown.
    const tagRows = await tx.execute(taskTagsInUseSql(session.tenantId));
    // The tab being shown reads the same as its list (a Status / Due filter
    // added on top of it narrows both).
    const tabCounts: Record<Tab, number> = {
      "": Number(tabRow?.all ?? 0),
      overdue: Number(tabRow?.overdue ?? 0),
      today: Number(tabRow?.today ?? 0),
      upcoming: Number(tabRow?.upcoming ?? 0),
      completed: Number(tabRow?.completed ?? 0),
    };
    if (!isKanban) tabCounts[tab] = total;

    // Each person's count: the list's own conditions, the Assignee filter aside.
    let team: ReturnType<typeof teamChips> = [];
    if (showTeam) {
      const perPerson = await tx
        .select({ id: tasks.assigneeId, n: sql<number>`count(*)::int` })
        .from(tasks)
        .leftJoin(users, eq(users.id, tasks.assigneeId))
        .where(and(...beforeAssignee, ...listConds) as any)
        .groupBy(tasks.assigneeId);
      const people = await tx.execute(sql`
        SELECT id, name, CASE WHEN deleted_at IS NULL THEN status::text ELSE 'deleted' END AS status, roles
          FROM users WHERE tenant_id = ${session.tenantId}::uuid
      `);
      team = teamChips(
        people.rows as unknown as TeamPerson[],
        new Map(perPerson.flatMap((r) => (r.id ? [[r.id, Number(r.n)] as const] : []))),
      );
    }
    // The roster above lists active people only, which is who a name is shown for.
    const nameOf = new Map((rmRows.rows as any[]).map((r) => [String(r.id), String(r.name ?? "—")]));
    const withNames = rows.map((r) => ({
      ...r,
      // Never the stored value: an import key reads as no PAN (lib/tasks/client-pan.ts).
      investorPan: taskRowPan(r.investorPan, showPan),
      collaborators: collaboratorsOf(r.task).map((id) => nameOf.get(id) ?? "A former colleague"),
    }));
    const extraValues = await loadTaskExtra(tx, session, withNames.map((r) => r.task.id), extraKeys, extraCols);
    const sheet = isSheet ? await taskSheet(tx, session, withNames, tenantFlags) : null;
    return { rows: withNames, rms: rmRows.rows as any[], total, tags: tagRows.rows as any[], tabCounts, team, advancedOptions, extraValues, sheet };
  });

  const rmOptions = (result.rms ?? []).map((r: any) => ({ value: String(r.id), label: r.name ?? "—" }));
  const tagOptions = (result.tags ?? []).map((t: any) => ({ value: String(t.tag), label: String(t.tag) }));
  const extraOptions = taskExtraOptions(extraCols);
  const colOrder = orderKeys([...columnDefs.map((c) => c.key), ...extraKeys.map((k) => EXTRA_PREFIX + k)], colPrefs.order, pinned);
  const extraLabels = Object.fromEntries(extraOptions.map((o) => [EXTRA_PREFIX + o.key, o.label]));

  // A Status box on each row of the list — a firm switch; the save keeps its own rules.
  const statusInList = statusColumn
    ? {
        workStatus: workScopeOf(tenantFlags),
        canEdit: can(session.roles, "task.edit.all", session.permissions) || can(session.roles, "task.edit.assigned", session.permissions),
        canEditAll: can(session.roles, "task.edit.all", session.permissions),
      }
    : null;

  return (
    <div className={`space-y-6 ${isSheet ? "" : "max-w-6xl"}`}>
      <PageHeaderCard
        title={<><ListChecks className="size-6 text-muted-foreground" /> Tasks</>}
        actions={
          <div className="flex flex-wrap gap-2">
            {showDailyReport && <DailyReportButton today={indiaDay()} yesterday={previousDay(indiaDay())} />}
            {taskMis && <Link href="/dashboard/reports/task-mis" className={buttonClass("secondary")}>Task MIS</Link>}
            <Link href="/dashboard/tasks/qa" className={buttonClass("secondary")}>QA queue</Link>
            {can(session.roles, "task.edit.all", session.permissions) && (
              <Link href="/dashboard/tasks/import" className={buttonClass("secondary")}>
                <FileUp className="size-4" /> Import
              </Link>
            )}
            <Link href="/dashboard/tasks/new" className={buttonClass("primary")}>
              <Plus className="size-4" /> New task
            </Link>
          </div>
        }
      />
      {investorFilter && <ClientFilterNote session={session} investorId={investorFilter} what="tasks" clearHref="/dashboard/tasks" />}

      {/* In Sheet view this covers the whole window, filters and view switch still at hand. */}
      <SheetPage sheet={isSheet}>
      {/* When (quick tabs) · whose (dropdown) · how (List / Board / Sheet). */}
      <TaskViewSelect current={view === "" && mineDefault ? "all" : view} allValue={mineDefault ? "all" : ""} layout={layout} tab={tab} counts={result.tabCounts} sheet={canSheet} />

      {showTeam && <TeamTaskStrip chips={result.team} selected={assigneeFilter} params={sp} />}

      {/* Search + filter + sort + view — rendered inside the table header (list)
          or above the board (kanban). */}
      {(() => {
        const toolbar = (
      <CompactFilterBar
        bare
        searchPlaceholder="Search by title, client or lead…"
        // The board takes the same sort: it orders the cards inside every column.
        sort={{
          key: "sort",
          options: [
            { value: "smart", label: "Overdue first, then due date" },
            { value: "created", label: "Newest first" },
            { value: "created_asc", label: "Oldest first" },
            { value: "title_asc", label: "Title A–Z" },
            { value: "title_desc", label: "Title Z–A" },
            { value: "due", label: "Due date — soonest" },
            { value: "due_desc", label: "Due date — latest" },
            { value: "priority", label: "Priority — high first" },
          ],
        }}
        filters={[
          // Status is hidden on the kanban — the columns already ARE the statuses.
          ...(!isKanban
            ? [{
                type: "multi" as const,
                key: "status",
                label: "Status",
                // We Care filters by the same statuses a task's Status box offers.
                options: workScopeOf(tenantFlags) === "all"
                  ? TASK_STATUS_FILTER_OPTIONS
                  : [
                      { value: "open", label: "Open" },
                      { value: "in_progress", label: "In progress" },
                      { value: "blocked", label: "Blocked" },
                      { value: "completed", label: "Completed" },
                      { value: "cancelled", label: "Cancelled" },
                    ],
              }]
            : []),
          {
            type: "multi" as const,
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
            type: "multi" as const,
            key: "due",
            label: "Due",
            options: [
              { value: "today", label: "Due today" },
              { value: "overdue", label: "Overdue" },
            ],
          },
          {
            type: "multi" as const,
            key: "department",
            label: "Department",
            // Values MUST match the schema enum, else the filter matches nothing.
            options: [
              { value: "sales", label: "Sales" },
              { value: "operations", label: "Operations" },
              { value: "back_office", label: "Back Office" },
              { value: "compliance", label: "Compliance" },
              { value: "marketing", label: "Marketing" },
              { value: "advisory", label: "Advisory" },
              { value: "support", label: "Support" },
              { value: "leadership", label: "Leadership" },
              { value: "other", label: "Other" },
            ],
          },
          ...(canViewAll && rmOptions.length
            ? [
                { type: "multi" as const, key: "assignee", label: "Assigned To", options: rmOptions },
                { type: "multi" as const, key: "assigned_by", label: "Assigned By", options: rmOptions },
              ]
            : []),
          {
            type: "multi" as const,
            key: "flag",
            label: "Flags",
            options: [
              { value: "awaiting_my_reply", label: "Waiting for my reply" },
              { value: "escalated_to_me", label: "Escalated to me" },
              { value: "awaiting_info", label: "Waiting for information" },
              { value: "requires_approval", label: "Requires approval" },
              { value: "recurring", label: "Recurring" },
              { value: "has_attachments", label: "Has attachments" },
            ],
          },
          ...(tagOptions.length ? [{ type: "multi" as const, key: "tags", label: "Tags", options: tagOptions }] : []),
          { type: "date_range" as const, key: "created", label: "Created date" },
          { type: "date_range" as const, key: "entry", label: "Entry date & time", withTime: true },
          { type: "date_range" as const, key: "due", label: "Due date & time", withTime: true },
        ]}
        rightSlot={
          <div className="flex items-center gap-2">
          {!isKanban && !isSheet && (
            <ColumnManager dialog moduleKey="tasks" columns={columnDefs} extraFields={extraOptions} prefs={colPrefs} pinFirst={pinned} />
          )}
          <AdvancedFilterButton subject="task" fieldOptions={workScopeOf(tenantFlags) === "all" ? { ...result.advancedOptions, status: TASK_STATUS_FILTER_OPTIONS } : result.advancedOptions} />
          <CustomViews
            compact
            viewsKey="views:tasks"
            presets={[
              { id: "open", name: "Open tasks", params: "status=open" },
              { id: "urgent", name: "Urgent / High", params: "status=open&priority=urgent,high" },
              { id: "approval", name: "Awaiting my approval", params: "approval=mine" },
              { id: "my-reply", name: "Waiting for my reply", params: "flag=awaiting_my_reply" },
              { id: "escalated", name: "Escalated to me", params: "flag=escalated_to_me" },
              { id: "done", name: "Completed", params: "status=completed" },
            ]}
          />
          </div>
        }
      />
        );
        return result.sheet ? (
          <>
            <div className="card-surface p-2.5">{toolbar}</div>
            <SheetFill>
              <SheetGrid module="tasks" {...result.sheet} pageKey={sheetPageKey(sp, "layout")} viewParam="layout" today={indiaToday()} viewer={session.userId} below={result.total > SHEET_PAGE_SIZE ? 56 : 0} />
              <Pager page={page} totalPages={Math.ceil(result.total / SHEET_PAGE_SIZE)} total={result.total} pageSize={SHEET_PAGE_SIZE} />
            </SheetFill>
          </>
        ) : isKanban ? (
          <>
            <div className="card-surface p-2.5">{toolbar}</div>
            <TaskKanban initialRows={result.rows} currentUserId={session.userId} canManageAll={canViewAll} showPan={showPan} />
          </>
        ) : (
          <div>
            <TaskList initialRows={result.rows} currentUserId={session.userId} canManageAll={canViewAll} initialOpenTaskId={sp.task} total={result.total} toolbar={toolbar} showPan={showPan} columns={colOrder} extraLabels={extraLabels} extraValues={result.extraValues} statusInList={statusInList} />
            <Pager page={page} totalPages={Math.ceil(result.total / PAGE_SIZE)} total={result.total} pageSize={PAGE_SIZE} rows={{ list: "tasks", fallback: 50 }} />
          </div>
        );
      })()}
      </SheetPage>
    </div>
  );
}
