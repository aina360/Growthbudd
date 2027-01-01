import { handleApiError } from "@/lib/api/error-handler";
import { resolveTaskOwner } from "@/lib/tasks/owner-server";
import { NextRequest, NextResponse } from "next/server";
import { v4 as uuid } from "uuid";
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { can, requireAny } from "@/lib/auth/rbac";
import { assertActiveLicense } from "@/lib/auth/license";
import { recordAudit, clientMetaFromHeaders } from "@/lib/audit";
import { createNotification } from "@/lib/notifications/create";
import { mobileTaskScope } from "@/lib/mobile/access";
import { assertAssigneeInBranch, assertMobileAssignee, assertMobileSubjects } from "@/lib/mobile/record-access";
import { withIdempotentMutation } from "@/lib/api/idempotent-mutation";
import { tasks, users, investors, leads } from "@/db/schema";
import { bookBusinessFromLines, bookBusinessFromTask, bookRowsOnStatus } from "@/lib/tasks/book-business";
import { ENTRY_ON_STATUS_FLAG, entryStatusProblem } from "@/lib/business/entry-on-status";
import { rowsRead, taskMoveForRows, taskMoveTo, withStatuses } from "@/lib/tasks/row-status-sync";
import { syncTaskBusinessEntry } from "@/lib/business/create-entry";
import { taskEntryStaysDraft } from "@/lib/business/task-draft";
import { spawnNextOccurrence } from "@/lib/tasks/recurrence";
import { MAX_REQUEST_LINES, RequestLineInput } from "@/lib/tasks/request-line-input";
import { bookableLines } from "@/lib/tasks/request-table-rules";
import { loadViewableProposal } from "@/lib/proposals/access";
import { LEAD_REQUESTS_FLAG, requestLeadId } from "@/lib/tasks/lead-requests";
import { nameRequestLines } from "@/lib/tasks/request-lines-server";
import { subTaskAssignedToSql, taskClientVisibleSql, taskLeadVisibleSql, taskScopeSql } from "@/lib/tasks/scope";
import { TASK_TODAY_START } from "@/lib/tasks/due-sql";
import { stepToMeSql } from "@/lib/tasks/own-step-server";
import { OWN_STEP_FLAG } from "@/lib/tasks/own-step";
import { loadTenantLicense } from "@/lib/auth/license";
import { MANUAL_SUB_TASKS_FLAG, withoutRequestSteps } from "@/lib/tasks/manual-sub-tasks";
import { worksOnSql } from "@/lib/tasks/collaborators-sql";
import { MAX_COLLABORATORS, cleanCollaborators } from "@/lib/tasks/collaborators";
import { assertCollaborators } from "@/lib/tasks/collaborators-server";
import { notifyCollaboratorsAdded } from "@/lib/tasks/collaborator-notify";
import { taskSearchSql } from "@/lib/tasks/search";
import { taskFlagConds } from "@/lib/tasks/flag-filter";
import { taskTagConds } from "@/lib/tasks/tags-filter";
import { taskClientPanShown, taskRowPan } from "@/lib/tasks/client-pan";
import { timeRangeCond } from "@/lib/filters/date-range";
import { teamStripEnabled } from "@/lib/tasks/team-strip";
import { teamCountChips } from "@/lib/mobile/team-counts";
import { dayTileSql, parseDayTile } from "@/lib/mobile/day-list";
import { assertPerson } from "@/lib/company-master/link";

export const dynamic = "force-dynamic";

const DEPARTMENTS = [
  "sales",
  "operations",
  "back_office",
  "compliance",
  "marketing",
  "advisory",
  "support",
  "leadership",
  "other",
] as const;

const Body = z.object({
  title: z.string().min(2).max(300),
  description: z.string().optional(),
  type: z.string().default("follow_up"),
  subjectType: z
    .enum(["investor", "lead", "folio", "transaction", "family", "service_request", "compliance", "internal"])
    .default("internal"),
  subjectId: z.string().uuid().optional(),
  /** Module 18 — explicit related-entity ids (any combination). */
  relatedInvestorId: z.string().uuid().optional(),
  relatedLeadId: z.string().uuid().optional(),
  relatedServiceRequestId: z.string().uuid().optional(),
  relatedMeetingId: z.string().uuid().optional(),
  /** A person at an outside company (Company Master, lib/company-master). */
  companyContactId: z.string().uuid().optional(),
  department: z.enum(DEPARTMENTS).optional(),
  remarks: z.string().max(20000).optional(),
  priority: z.enum(["low", "normal", "high", "urgent"]).default("normal"),
  /** Initial status — lets the Kanban quick-add drop a card straight into a
   *  column. Defaults to 'open' for the normal create flow. */
  status: z.enum(["open", "in_progress", "blocked", "completed", "cancelled"]).default("open"),
  assigneeId: z.string().uuid().optional(),
  /** Who the task is from (flag taskOwnerPicker; lib/tasks/owner). Blank = the person entering it. */
  ownerId: z.string().uuid().optional(),
  /** Teammates who work on it with the assignee. */
  collaboratorIds: z.array(z.string().uuid()).max(MAX_COLLABORATORS).optional(),
  dueAt: z.string().optional(),
  /** The day the task was entered, YYYY-MM-DD — blank means today. */
  entryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  /** The moment it was entered (ISO instant) — wins over entryDate; blank means now. */
  entryAt: z.string().datetime({ offset: true }).optional(),
  /** Recurrence — null/omitted = one-off. */
  recurrence: z.enum(["daily", "weekly", "monthly", "quarterly", "yearly"]).optional(),
  recurrenceUntil: z.string().optional(), // YYYY-MM-DD
  /** Approval loop — when true, the assignee submits for sign-off instead of
   *  completing directly (creator / owner approves or reopens). */
  requiresApproval: z.boolean().optional(),
  /** Per-task reminder — absolute ISO time to ping the assignee. */
  remindAt: z.string().optional(),
  /** Planned effort in minutes (time tracking). */
  estimateMinutes: z.number().int().min(0).max(100000).optional(),
  /** Free-form tags. */
  tags: z.array(z.string().min(1).max(40)).max(30).optional(),
  /** Action points (checklist) — optional at creation; stored in meta.checklist.
   *  A sub-task may be delegated to a teammate with its own due date
   *  (TaskChecklistItem.assigneeId / actionDate). */
  checklist: z
    .array(z.object({
      id: z.string().max(64),
      text: z.string().min(1).max(500),
      done: z.boolean(),
      assigneeId: z.string().uuid().nullable().optional(),
      actionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    }))
    .max(100)
    .optional(),
  /** Back-office classification (Finowise MIS) — stored in meta for the
   *  Back-Office Work report. */
  boParticular: z
    .enum(["purchase_rectified", "sip_rectified", "nj_redemption", "nj_wecare_switch", "pms"])
    .optional(),
  boChannel: z.enum(["online", "offline"]).optional(),
  boValue: z.number().min(0).max(1e12).optional(),
  /** A financial / non-financial request's details (lib/tasks/request-types.ts)
   *  — stored in meta.request. Amount and mode travel as boValue / boChannel. */
  request: z
    .object({
      /** One row per scheme (a client often invests in several at once). */
      rows: z
        .array(
          z.object({
            schemeName: z.string().min(1).max(250),
            schemeCode: z.string().max(40).optional(),
            amcName: z.string().max(150).optional(),
            assetCategory: z.string().max(150).optional(),
            fromSchemeName: z.string().max(250).optional(),
            fromSchemeCode: z.string().max(40).optional(),
            amount: z.number().min(0).max(1e13).optional(),
            units: z.number().min(0).optional(),
            allUnits: z.boolean().optional(),
            folio: z.string().max(60).optional(),
            sipDay: z.string().regex(/^([1-9]|[12]\d|2[0-8])$/).optional(),
            frequency: z.enum(["daily", "weekly", "monthly", "quarterly", "half_yearly", "yearly"]).optional(),
          }),
        )
        .max(50)
        .optional(),
      /** KYC / KYC update: which KYC the client will do. */
      kycMode: z.enum(["online", "physical"]).optional(),
      /** The request table (lib/tasks/request-lines):
       *  one row per request, each for the task's client or a member of
       *  their family. */
      lines: z.array(RequestLineInput).max(MAX_REQUEST_LINES).optional(),
      folio: z.string().max(60).optional(),
      // Single-scheme shape of 2026-10-01 (still accepted from an open form).
      scheme: z.string().max(200).optional(),
      toScheme: z.string().max(200).optional(),
      sipDate: z.string().max(20).optional(),
      frequency: z.string().max(20).optional(),
      units: z.string().max(30).optional(),
      allUnits: z.boolean().optional(),
    })
    .optional(),
  /** The task template the form applied — stored in meta.templateId so the
   *  template's SOPs ("How we do this") reach the task. Kept only when the
   *  template is this firm's. */
  templateId: z.string().uuid().optional(),
  /** The proposal this task carries out ("Assign task" on a proposal) — kept as
   *  meta.proposalId when it is one the caller can open. */
  proposalId: z.string().uuid().optional(),
});

export async function GET(req: NextRequest) {
  try {
    const session = await requireSession();
    requireAny(session.roles, ["task.view.all", "task.view.assigned"], session.permissions);
    const canViewAll = can(session.roles, "task.view.all", session.permissions);

    const url = new URL(req.url);
    const g = (k: string) => url.searchParams.get(k) ?? "";
    const csv = (v: string) => v.split(",").filter(Boolean);
    const q = g("q").trim();
    const statusFilter = csv(g("status"));
    const priorityFilter = csv(g("priority"));
    const typeFilter = csv(g("type"));
    const deptFilter = csv(g("department"));
    const assigneeFilter = csv(g("assignee"));
    /** Who gave the task (the list page's "Assigned By"). */
    const assignedByFilter = csv(g("assigned_by")).filter((v) => /^[0-9a-f-]{36}$/i.test(v));
    /** The list page's Flags (lib/tasks/flag-filter). */
    const flagFilter = csv(g("flag"));
    const tagsFilter = csv(g("tags"));
    const due = g("due"); // today | overdue | upcoming
    const approval = g("approval"); // "" | pending | mine  (awaiting sign-off)
    const view = g("view") === "assigned_to_me" ? "to_me" : g("view"); // "" | to_me | by_me | kanban
    const isKanban = view === "kanban";
    // "sla" is what an older app version asks for: the overdue-first order replaced it.
    const askedSort = g("sort") === "sla" ? "smart" : g("sort");
    const sortKey = (["created", "created_asc", "due", "due_desc", "priority", "smart", "title_asc", "title_desc"] as const).includes(askedSort as any) ? askedSort : "created";
    const createdFrom = g("created_from") || g("created");
    const createdTo = g("created_to") || g("created_end");
    const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);
    const page = Math.max(1, Number(g("page") || "1") || 1);
    const PAGE_SIZE = 50;
    // ?team=1 — not the list but each person's count of it (the web's "Tasks by team member").
    const wantTeam = g("team") === "1";
    if (wantTeam && !(await teamStripEnabled(session))) return NextResponse.json({ team: [] });

    // The firm's "client's PAN on the Tasks board" switch, and the viewer's PAN licence (lib/tasks/client-pan.ts).
    const showPan = await taskClientPanShown(session);

    const result = await withTenant(
      session.tenantId,
      async (tx) => {
        const conds: any[] = [eq(tasks.tenantId, session.tenantId), isNull(tasks.deletedAt)];
        if (session.mobile) conds.push(mobileTaskScope(session));
        if (!canViewAll) conds.push(or(worksOnSql(session.userId), eq(tasks.createdById, session.userId), subTaskAssignedToSql(sql`${tasks.meta}`, session.userId))!);
        // view.all reaches other people's tasks only when their client / lead
        // is in the viewer's scope (lib/tasks/scope.ts).
        else conds.push(await taskScopeSql(tx, session, "tasks"));
        if (view === "to_me") {
          const ownStep = (await loadTenantLicense(session.tenantId)).featureFlags?.[OWN_STEP_FLAG] === true;
          conds.push(or(worksOnSql(session.userId), stepToMeSql(ownStep, sql`${tasks.meta}`, sql`${tasks.status}`, session.userId))!);
        }
        else if (view === "by_me") conds.push(eq(tasks.createdById, session.userId));
        // Kanban shows every status; the list defaults to open when no status
        // filter — UNLESS an approval filter is active (pending-approval tasks
        // are usually in_progress and would be hidden by the default-open rule).
        if (!isKanban) {
          if (statusFilter.length) conds.push(inArray(tasks.status, statusFilter as any));
          else if (!approval) conds.push(eq(tasks.status, "open"));
        } else if (statusFilter.length) conds.push(inArray(tasks.status, statusFilter as any));
        // Awaiting sign-off. `pending` = any task awaiting approval; `mine` =
        // ones this user is the approver for (its creator, or any if view-all).
        if (approval === "pending") conds.push(eq(tasks.approvalStatus, "pending"));
        else if (approval === "mine") {
          conds.push(eq(tasks.approvalStatus, "pending"));
          if (!canViewAll) conds.push(eq(tasks.createdById, session.userId));
        }
        if (q) conds.push(await taskSearchSql(tx, session, q, sql`${users.name}`));
        if (priorityFilter.length) conds.push(inArray(tasks.priority, priorityFilter as any));
        if (typeFilter.length) conds.push(inArray(tasks.type, typeFilter as any));
        if (deptFilter.length) conds.push(inArray(tasks.department, deptFilter as any));
        if (assigneeFilter.length && !wantTeam) conds.push(inArray(tasks.assigneeId, assigneeFilter as any));
        if (assignedByFilter.length) conds.push(inArray(tasks.createdById, assignedByFilter));
        conds.push(...taskFlagConds(flagFilter, session.userId));
        conds.push(...taskTagConds(tagsFilter));
        // Entry and due ranges take a day or a day and time, India time (the page's filters).
        for (const [key, col] of [["entry", "tasks.entry_at"], ["due", "tasks.due_at"]] as const) {
          const range = timeRangeCond(Object.fromEntries(url.searchParams), key, col);
          if (range) conds.push(range);
        }
        // The India day — the database session runs in UTC, so due_at::date =
        // current_date was off between 00:00 and 05:30 IST.
        if (due === "today") conds.push(sql`(due_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date`);
        else if (due === "overdue") conds.push(sql`due_at < ${TASK_TODAY_START}`);
        // Upcoming — due after today (India day), the web page's Upcoming tab.
        else if (due === "upcoming") conds.push(sql`(due_at AT TIME ZONE 'Asia/Kolkata')::date > (now() AT TIME ZONE 'Asia/Kolkata')::date`);
        if (isDate(createdFrom)) conds.push(sql`${tasks.createdAt} >= ${createdFrom}::date`);
        if (isDate(createdTo)) conds.push(sql`${tasks.createdAt} < (${createdTo}::date + interval '1 day')`);
        const day = parseDayTile(g("my_day"), "tasks");
        if (day) conds.push(await dayTileSql(tx, session, day.tile, day.date, "tasks"));
        const where = and(...conds);
        if (wantTeam) {
          const perPerson = await tx.select({ id: tasks.assigneeId, n: sql<number>`count(*)::int` }).from(tasks)
            .leftJoin(users, eq(users.id, tasks.assigneeId)).where(where).groupBy(tasks.assigneeId);
          return { team: await teamCountChips(tx, session.tenantId, perPerson), tasks: [], total: 0 };
        }

        const orderByExpr =
          sortKey === "priority"
            ? sql`case ${tasks.priority} when 'urgent' then 0 when 'high' then 1 when 'normal' then 2 else 3 end asc, ${tasks.dueAt} asc nulls last, ${tasks.createdAt} desc`
            // The web page's default: overdue first, then by due date (none last),
            // newest first; a completed list reads most recently closed first.
            : sortKey === "smart"
              ? statusFilter.length === 1 && statusFilter[0] === "completed"
                ? sql`${tasks.completedAt} desc nulls last, ${tasks.createdAt} desc`
                : sql`case when ${tasks.dueAt} < ${TASK_TODAY_START} then 0 else 1 end asc, ${tasks.dueAt} asc nulls last, ${tasks.createdAt} desc`
            : sortKey === "created" ? sql`${tasks.createdAt} desc`
            : sortKey === "created_asc" ? sql`${tasks.createdAt} asc`
            : sortKey === "due_desc" ? sql`${tasks.dueAt} desc nulls last, ${tasks.createdAt} desc`
            : sortKey === "title_asc" ? sql`lower(${tasks.title}) asc`
            : sortKey === "title_desc" ? sql`lower(${tasks.title}) desc`
            : sql`${tasks.dueAt} asc nulls last, ${tasks.createdAt} desc`;

        // A task of mine about a client / lead outside my scope keeps its own
        // title but does not name the client.
        const clientVisible = await taskClientVisibleSql(tx, session, "tasks");
        const leadVisible = await taskLeadVisibleSql(tx, session, "tasks");
        const totalRow = await tx.select({ c: sql<number>`count(*)::int` }).from(tasks).leftJoin(users, eq(users.id, tasks.assigneeId)).where(where as any);
        const rows = await tx
          .select({
            task: tasks, assignee: users.name,
            investorName: sql<string | null>`CASE WHEN ${clientVisible} THEN ${investors.name} END`,
            investorAvatarUrl: sql<string | null>`CASE WHEN ${clientVisible} THEN ${investors.avatarUrl} END`,
            investorPan: showPan ? sql<string | null>`CASE WHEN ${clientVisible} THEN ${investors.pan} END` : sql<string | null>`NULL`,
            leadName: sql<string | null>`CASE WHEN ${leadVisible} THEN ${leads.name} END`,
            leadAvatarUrl: sql<string | null>`CASE WHEN ${leadVisible} THEN ${leads.avatarUrl} END`,
          })
          .from(tasks)
          .leftJoin(users, eq(users.id, tasks.assigneeId))
          .leftJoin(investors, eq(investors.id, tasks.relatedInvestorId))
          .leftJoin(leads, eq(leads.id, tasks.relatedLeadId))
          .where(where as any)
          .orderBy(orderByExpr, tasks.id)
          .limit(isKanban ? 300 : PAGE_SIZE)
          .offset(isKanban ? 0 : (page - 1) * PAGE_SIZE);

        return {
          tasks: rows.map((r) => ({ ...r.task, assignee: r.assignee, investorName: r.investorName, investorAvatarUrl: r.investorAvatarUrl, ...(showPan ? { investorPan: taskRowPan(r.investorPan, showPan) } : {}), leadName: r.leadName, leadAvatarUrl: r.leadAvatarUrl })),
          total: Number(totalRow[0]?.c ?? 0),
        };
      },
      { userId: session.userId, branchId: session.branchId, roles: session.roles }
    );

    if (wantTeam) return NextResponse.json({ team: result.team ?? [] });
    return NextResponse.json({ tasks: result.tasks, total: result.total, page, limit: PAGE_SIZE });
  } catch (err: any) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    requireAny(session.roles, ["task.edit.all", "task.edit.assigned"], session.permissions);
    await assertActiveLicense(session.tenantId, session.roles);
    const parse = Body.safeParse(await req.json().catch(() => ({})));
    if (!parse.success) return NextResponse.json({ error: "invalid body" }, { status: 400 });
    const body = parse.data;
    const meta = clientMetaFromHeaders(req.headers);
    // A released phone app fills a request's sub-tasks in itself; this firm adds its own.
    if (session.mobile && body.checklist?.length && body.request?.lines?.length
      && (await loadTenantLicense(session.tenantId)).featureFlags?.[MANUAL_SUB_TASKS_FLAG] === true) {
      body.checklist = withoutRequestSteps(body.checklist, body.request.lines);
    }

    // Users without task.edit.all may give a task to themselves or to an active
    // teammate in their branch — on the web as in the mobile app (checked below).
    const canEditAll = can(session.roles, "task.edit.all", session.permissions);
    const assigneeId = body.assigneeId ?? session.userId;

    const id = uuid();
    // Derive subjectType/subjectId from the first related entity if the caller
    // didn't set one explicitly — keeps legacy queries working.
    let derivedType = body.subjectType;
    let derivedId = body.subjectId ?? null;
    if (!body.subjectId) {
      if (body.relatedInvestorId) {
        derivedType = "investor";
        derivedId = body.relatedInvestorId;
      } else if (body.relatedLeadId) {
        derivedType = "lead";
        derivedId = body.relatedLeadId;
      } else if (body.relatedServiceRequestId) {
        derivedType = "service_request";
        derivedId = body.relatedServiceRequestId;
      } else if (body.relatedMeetingId) {
        derivedType = "internal";
        derivedId = body.relatedMeetingId;
      }
    }

    const result = await withIdempotentMutation(session, req, body, async (tx) => {
      await assertMobileAssignee(tx, session, assigneeId);
      if (!canEditAll && !session.mobile && assigneeId !== session.userId) await assertAssigneeInBranch(tx, session, assigneeId);
      await assertMobileSubjects(tx, session, body);
      if (body.companyContactId) await assertPerson(tx, session, body.companyContactId);
      // Assignee must be a user in THIS tenant (the FK allows any tenant's user).
      const [u] = await tx
        .select({ id: users.id, department: users.department })
        .from(users)
        .where(and(eq(users.id, assigneeId), eq(users.tenantId, session.tenantId)))
        .limit(1);
      if (!u) throw Object.assign(new Error("assignee not found in this firm"), { status: 400 });
      // The task owner ("assigned by"): the person entering it, or a teammate it
      // is entered on behalf of. Who keyed it stays in meta.enteredById + audit.
      const ownerId = await resolveTaskOwner(tx, session, body.ownerId);
      const collaboratorIds = cleanCollaborators(body.collaboratorIds, assigneeId);
      await assertCollaborators(tx, session, collaboratorIds, canEditAll);

      // Sub-tasks delegated to teammates: each delegate must be in this firm;
      // their name is kept on the item for display (as the task drawer does).
      const delegateIds = [...new Set((body.checklist ?? []).map((c) => c.assigneeId).filter((x): x is string => !!x))];
      const delegates = new Map<string, string>();
      if (delegateIds.length) {
        for (const d of delegateIds) await assertMobileAssignee(tx, session, d);
        const rows = await tx
          .select({ id: users.id, name: users.name })
          .from(users)
          .where(and(eq(users.tenantId, session.tenantId), inArray(users.id, delegateIds)));
        for (const r of rows) delegates.set(r.id, r.name);
        if (delegates.size !== delegateIds.length) {
          throw Object.assign(new Error("a sub-task assignee is not in this firm"), { status: 400 });
        }
      }
      // The template must be this firm's; an unknown id is simply not recorded.
      const templateId = body.templateId
        && (await tx.execute(sql`SELECT 1 FROM task_templates WHERE id = ${body.templateId}::uuid AND tenant_id = ${session.tenantId}::uuid`)).rows.length
        ? body.templateId
        : null;
      const proposal = body.proposalId ? await loadViewableProposal(tx, session, body.proposalId) : null;

      // A financial request with a business mapping books its Business entry
      // (draft, the client's RM) from the same scheme rows — Operations never
      // keys it twice. lib/tasks/book-business.
      // The request table: every row is for the task's client or a member of
      // that client's family, one the caller can open; names come from the
      // record, never the browser. Its business is booked per member.
      const lines = body.request?.lines?.length ? body.request.lines : null;
      // A lead's rows, where the firm allows them, book nothing: an entry is a client's.
      const forLead = lines && requestLeadId(body) && (await loadTenantLicense(session.tenantId)).featureFlags?.[LEAD_REQUESTS_FLAG] === true ? requestLeadId(body) : null;
      if (lines) await nameRequestLines(tx, session, body.relatedInvestorId, lines, [], forLead);
      // Flag taskEntryOnStatus: only a row set to "Business Entry" is booked.
      const onStatus = !!body.request && (await loadTenantLicense(session.tenantId)).featureFlags?.[ENTRY_ON_STATUS_FLAG] === true;
      for (const [i, l] of (lines ?? []).entries()) {
        const problem = entryStatusProblem(l, i, onStatus);
        if (problem) throw Object.assign(new Error(problem), { status: 400 });
      }
      let lineBooking: { entryIds: string[]; reason?: "not_allowed" } | null = null;
      if (lines && !forLead && onStatus) {
        const r = await bookRowsOnStatus(
          tx,
          { tenantId: session.tenantId, userId: session.userId, roles: session.roles, clientMeta: meta },
          { taskId: id, title: body.title, entryIds: [], before: [], after: lines },
        );
        body.request!.lines = r.lines as typeof lines;
        if (r.entryIds.length) lineBooking = { entryIds: r.entryIds };
      } else if (lines && !forLead) {
        lineBooking = await bookBusinessFromLines(
            tx,
            { tenantId: session.tenantId, userId: session.userId, roles: session.roles, clientMeta: meta },
            { taskId: id, title: body.title, lines: bookableLines(lines) },
          );
      }

      const booking = !lines && !onStatus && body.request?.rows?.length
        ? await bookBusinessFromTask(
            tx,
            { tenantId: session.tenantId, userId: session.userId, roles: session.roles, clientMeta: meta },
            {
              taskId: id,
              type: body.type,
              title: body.title,
              investorId: body.relatedInvestorId,
              rows: body.request.rows,
              mode: body.boChannel ?? null,
            },
          )
        : null;

      // A status marked on its rows is the task's too (flag taskRowStatusSync).
      const asNew = { type: body.type, status: body.status };
      const firmFlags = (await loadTenantLicense(session.tenantId)).featureFlags;
      const to = lines && body.status === "open" ? taskMoveForRows(asNew, [], lines, firmFlags) : null;
      const move = to && taskMoveTo(to);
      if (move) {
        body.request!.lines = withStatuses(body.request!.lines!, rowsRead(asNew, body.request!.lines!, firmFlags, true)) as NonNullable<typeof body.request>["lines"];
        body.status = move.status;
      }

      await tx.insert(tasks).values({
        id,
        tenantId: session.tenantId,
        subjectType: derivedType,
        subjectId: derivedId,
        relatedInvestorId: body.relatedInvestorId ?? null,
        relatedLeadId: body.relatedLeadId ?? null,
        relatedServiceRequestId: body.relatedServiceRequestId ?? null,
        relatedMeetingId: body.relatedMeetingId ?? null,
        companyContactId: body.companyContactId ?? null,
        // The form no longer asks: a task belongs to its assignee's department.
        department: body.department ?? u.department ?? null,
        type: body.type,
        title: body.title,
        description: body.description,
        remarks: body.remarks,
        priority: body.priority,
        status: body.status,
        assigneeId,
        collaboratorIds,
        createdById: ownerId,
        entryDate: body.entryDate ?? null, // null → the database sets today (India)
        entryAt: body.entryAt ? new Date(body.entryAt) : null, // null → the database sets now (or 10:00 on entryDate)
        dueAt: body.dueAt ? new Date(body.dueAt) : null,
        recurrence: body.recurrence ?? null,
        recurrenceUntil: body.recurrenceUntil ?? null,
        // Chain root = this task itself when recurring.
        recurrenceParentId: body.recurrence ? id : null,
        requiresApproval: body.requiresApproval ?? false,
        remindAt: body.remindAt ? new Date(body.remindAt) : null,
        estimateMinutes: body.estimateMinutes ?? null,
        ...(body.tags?.length ? { tags: body.tags } : {}),
        meta: (() => {
          const m: Record<string, unknown> = {};
          if (body.checklist?.length) {
            m.checklist = body.checklist.map((c) => ({
              id: c.id, text: c.text, done: false,
              ...(c.assigneeId ? { assigneeId: c.assigneeId, assigneeName: delegates.get(c.assigneeId) ?? null } : {}),
              ...(c.actionDate ? { actionDate: c.actionDate } : {}),
            }));
          }
          if (body.boParticular) m.boParticular = body.boParticular;
          if (body.boChannel) m.boChannel = body.boChannel;
          if (body.boValue != null) m.boValue = body.boValue;
          if (body.request) {
            const r = Object.fromEntries(
              Object.entries(body.request).filter(([, v]) => v !== undefined && v !== "" && v !== false)
            );
            if (Object.keys(r).length) m.request = r;
          }
          if (move?.workStatus) m.workStatus = move.workStatus;
          if (onStatus) m.entryOnStatus = true;
          if (booking?.booked) m.businessEntryId = booking.entryId;
          if (lineBooking?.entryIds.length) {
            m.businessEntryId = lineBooking.entryIds[0];
            m.businessEntryIds = lineBooking.entryIds;
          }
          if (templateId) m.templateId = templateId;
          if (proposal) m.proposalId = proposal.id;
          if (ownerId !== session.userId) m.enteredById = session.userId;
          return Object.keys(m).length ? m : undefined;
        })(),
      } as any);

      // NOTE: tasks intentionally emit NO events_outbox row (task.created/updated).
      // Tasks are an OUTPUT of automations (the create_task workflow action), not a
      // trigger — wiring task.* into the outbox would risk automation loops
      // (a rule that creates a task firing a rule that reacts to tasks). The
      // workflow-rules `tasks` module catalog exists for future use, but is
      // deliberately dormant. Revisit only with explicit loop guards.
      await recordAudit(tx, {
        tenantId: session.tenantId,
        actorUserId: session.userId,
        action: "task.create",
        entityType: "task",
        entityId: id,
        after: { title: body.title, type: body.type, assigneeId, priority: body.priority, ...(ownerId !== session.userId ? { ownerId } : {}) } as any,
        ...meta,
      });

      // Created already completed / cancelled: what completing or cancelling it
      // in Tasks does (tasks/[id] PATCH) — a booked entry is confirmed (its SIPs
      // join the SIP book) or cancelled, and a recurring task carries its
      // series on.
      if (body.status === "completed" || body.status === "cancelled") {
        const [row] = await tx.select().from(tasks).where(and(eq(tasks.id, id), eq(tasks.tenantId, session.tenantId))).limit(1);
        if (row) {
          const ctx = { tenantId: session.tenantId, userId: session.userId, clientMeta: meta };
          await syncTaskBusinessEntry(tx, ctx, row, body.status);
          if (body.status === "completed") await spawnNextOccurrence(tx, row, session.userId, meta);
        }
      }

      // Notify the assignee when someone *else* assigns them a task (no self-ping).
      if (assigneeId !== session.userId) {
        // Named as the task's owner: a task entered on someone's behalf is from
        // them (unless it is their own task, then the person who entered it).
        const actor = (
          await tx.select({ name: users.name }).from(users).where(eq(users.id, assigneeId === ownerId ? session.userId : ownerId)).limit(1)
        )[0];
        await createNotification(tx, {
          tenantId: session.tenantId,
          userId: assigneeId,
          kind: "task.assigned",
          title: `New task: ${body.title}`,
          body: actor?.name ? `${actor.name} assigned this task to you` : "A task was assigned to you",
          linkUrl: `/dashboard/tasks/${id}`,
          severity: body.priority === "urgent" || body.priority === "high" ? "warning" : "info",
          meta: { task_id: id, assigned_by: ownerId, ...(ownerId !== session.userId ? { entered_by: session.userId } : {}), priority: body.priority },
        });
      }
      // Collaborators are told the task is shared with them.
      const sharedWith = collaboratorIds.filter((c) => c !== session.userId);
      if (sharedWith.length) {
        await notifyCollaboratorsAdded(tx, { tenantId: session.tenantId, taskId: id, title: body.title, actorId: session.userId, userIds: sharedWith });
      }
      // Each teammate a sub-task was delegated to hears about it (not the
      // creator, and not the task's own assignee, who was notified above).
      for (const [delegateId] of delegates) {
        if (delegateId === session.userId || delegateId === assigneeId || collaboratorIds.includes(delegateId)) continue;
        await createNotification(tx, {
          tenantId: session.tenantId,
          userId: delegateId,
          kind: "task.subtask_assigned",
          title: `Sub-task assigned: ${body.title}`,
          body: "A sub-task on this task was assigned to you",
          linkUrl: `/dashboard/tasks?focus=${id}`,
          severity: "info",
          meta: { task_id: id, assigned_by: session.userId },
        });
      }
      // The form says when the draft gets confirmed, which the firm decides.
      const staysDraft = (booking?.booked || lineBooking?.entryIds.length) ? await taskEntryStaysDraft(tx, session.tenantId) : false;
      return {
        id,
        ...(staysDraft ? { businessStaysDraft: true } : {}),
        ...(booking ? { businessEntryId: booking.booked ? booking.entryId : null, businessNotBooked: booking.booked ? undefined : booking.reason } : {}),
        ...(lineBooking ? { businessEntryIds: lineBooking.entryIds, businessEntryId: lineBooking.entryIds[0] ?? null, ...(lineBooking.reason ? { businessNotBooked: lineBooking.reason } : {}) } : {}),
      };
    });
    return NextResponse.json(result, { status: 201 });
  } catch (err: any) {
    return handleApiError(err);
  }
}
