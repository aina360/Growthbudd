/**
 * Calendar aggregation — the single source of truth for "what's on the
 * calendar" across tasks, lead follow-ups, client reviews, SIP debits,
 * campaigns and compliance expiries.
 *
 * Both the in-app calendar page and the ICS subscription feed call this so the
 * two can never drift (they previously duplicated six near-identical queries
 * with different windows + filters). SERVER-ONLY (runs inside a withTenant tx).
 *
 * Scoping: non-managers only see their OWN book — own tasks (assignee/creator),
 * own leads (owner), own clients (rm). RLS isolates by tenant; this layer adds
 * the per-user slice the rest of the app enforces. Managers (the relevant
 * *.view.all capability) see the whole firm.
 */

import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { attendeeIs } from "@/lib/review-meetings/attendees";
import type { SessionUser } from "@/lib/auth/session";
import { loadTenantLicense } from "@/lib/auth/license";
import { dataWallApplies, investorScopeSql } from "@/lib/investors/access";
import { leadScopeSql } from "@/lib/leads/access";
import { leadOpenSql } from "@/lib/metrics/leads";
import { reviewCountedSql } from "@/lib/investors/review-clients";
import { meetingSubjectVisibleSql } from "@/lib/review-meetings/scope";
import { taskScopeSql } from "@/lib/tasks/scope";
import { worksOnSql } from "@/lib/tasks/collaborators-sql";
import { can } from "@/lib/auth/rbac";
import { mobileMeetingScope, mobileTaskScope } from "@/lib/mobile/access";

export type CalendarKind = "task" | "follow_up" | "meeting" | "review" | "sip" | "campaign" | "compliance" | "training";

export type CalendarItem = {
  /** Stable id (source row id, namespaced) — drives a deterministic ICS UID. */
  id: string;
  kind: CalendarKind;
  /** YYYY-MM-DD (for the month grid + all-day ICS events). */
  date: string;
  /** ISO datetime when the event has a real clock time; null = all-day. */
  at: string | null;
  title: string;
  meta?: string;
  href: string;
  description?: string;
  subjectType?: "investor" | "lead";
  subjectId?: string;
  avatarUrl?: string | null;
  personName?: string;
};

export type CalendarScope = {
  userId: string;
  /** can(roles, "task.view.all") */
  tasksAll: boolean;
  /** can(roles, "lead.view.all") */
  leadsAll: boolean;
  /** can(roles, "investor.view.all") — also gates compliance (NISM/KYC). */
  investorsAll: boolean;
  /**
   * The viewer. When given, the "all" branches above are narrowed by the
   * shared access rules — a customised "own clients only" user, a branch head,
   * a client outside the book never reaches the calendar through a
   * firm-wide capability. Without it the flags alone decide (legacy callers).
   */
  session?: SessionUser;
};

/** Normalise a pg date/timestamp value to YYYY-MM-DD. */
const ymd = (v: any): string =>
  typeof v === "string" ? v.slice(0, 10) : v ? new Date(v).toISOString().slice(0, 10) : "";

/** Normalise to an ISO datetime string, or null. */
const iso = (v: any): string | null => (v ? new Date(v).toISOString() : null);

export async function getCalendarItems(
  tx: Tx,
  opts: { fromIso: string; toIso: string; scope: CalendarScope }
): Promise<CalendarItem[]> {
  const { fromIso, toIso, scope } = opts;

  // Per-source ownership predicates (empty for managers).
  const taskScope = scope.tasksAll
    ? sql``
    : sql` AND (${worksOnSql(scope.userId, "")} OR created_by_id = ${scope.userId}::uuid)`;
  const leadScope = scope.leadsAll ? sql`` : sql` AND owner_id = ${scope.userId}::uuid`;
  const invScope = scope.investorsAll ? sql`` : sql` AND rm_id = ${scope.userId}::uuid`;
  // A meeting is on my calendar when I own it or attend it.
  const meetingScope = scope.investorsAll
    ? sql``
    : sql` AND (rm.rm_id = ${scope.userId}::uuid OR ${attendeeIs("user", scope.userId, sql.raw("rm.attendees"))})`;
  let sipScope = scope.investorsAll ? sql`` : sql` AND i.rm_id = ${scope.userId}::uuid`;
  const nismScope = scope.investorsAll ? sql`` : sql` AND id = ${scope.userId}::uuid`;
  let kycScope = scope.investorsAll ? sql`` : sql` AND rm_id = ${scope.userId}::uuid`;

  // Narrow the firm-wide branches by the shared access rules — only under the
  // data wall; without it the flags alone decide, as before.
  let taskScopeF = taskScope;
  let leadScopeF = leadScope;
  let invScopeF = invScope;
  let meetingScopeF = meetingScope;
  const s = scope.session;
  if (s && (await dataWallApplies(tx, s))) {
    if (scope.tasksAll) taskScopeF = sql` AND ${await taskScopeSql(tx, s, "tasks")}`;
    if (scope.leadsAll) leadScopeF = sql` AND ${leadScopeSql(s, "leads")}`;
    if (scope.investorsAll) {
      invScopeF = sql` AND ${await investorScopeSql(tx, s, "investors")}`;
      kycScope = invScopeF;
      sipScope = sql` AND ${await investorScopeSql(tx, s, "i")}`;
      meetingScopeF = sql` AND (rm.rm_id = ${scope.userId}::uuid OR ${attendeeIs("user", scope.userId, sql.raw("rm.attendees"))}
        OR ${await meetingSubjectVisibleSql(tx, s, "rm")})`;
    }
  }
  // In the app a calendar entry is one its list would show: anything else opens as "not found".
  if (s?.mobile) {
    taskScopeF = sql` AND ${mobileTaskScope(s, "tasks")}`;
    meetingScopeF = sql` AND ${mobileMeetingScope(s, "rm")}`;
    if (can(s.roles, "lead.view.all", s.permissions) || can(s.roles, "lead.view.assigned", s.permissions)) leadScopeF = sql` AND ${leadScopeSql(s, "leads")}`;
  }

  const [tasks, leads, meetings, reviews, sips, campaigns, compliance] = await Promise.all([
    tx.execute(sql`
      SELECT tasks.id, tasks.title, tasks.description, tasks.due_at, tasks.due_at::date AS d, tasks.priority,
        -- Who the task is about: a client (either link) or a lead.
        (SELECT i.name FROM investors i WHERE i.id = COALESCE(tasks.related_investor_id,
           CASE WHEN tasks.subject_type = 'investor' THEN tasks.subject_id END)) AS investor_name,
        (SELECT l.name FROM leads l WHERE l.id = COALESCE(tasks.related_lead_id,
           CASE WHEN tasks.subject_type = 'lead' THEN tasks.subject_id END)) AS lead_name
      FROM tasks
      WHERE due_at IS NOT NULL
        AND deleted_at IS NULL
        AND due_at::date >= ${fromIso} AND due_at::date <= ${toIso}
        AND status NOT IN ('completed', 'cancelled')${taskScopeF}
      ORDER BY due_at ASC LIMIT 500
    `),
    tx.execute(sql`
      SELECT id, name, avatar_url, next_follow_up_at::date AS d, stage
      FROM leads
      WHERE next_follow_up_at IS NOT NULL
        AND next_follow_up_at::date >= ${fromIso} AND next_follow_up_at::date <= ${toIso}
        AND ${leadOpenSql("leads")} AND leads.lost_reason IS DISTINCT FROM '__deleted__'${leadScopeF}
      LIMIT 500
    `),
    // Actually-scheduled meetings (from the Meetings module / review_meetings
    // table) — previously missing from the calendar entirely. The "review"
    // block below is a DIFFERENT thing: investors.next_review_at is an
    // auto-computed "due for review" date, not a real scheduled appointment.
    tx.execute(sql`
      SELECT rm.id, rm.meeting_type, rm.subject, rm.meeting_date,
             rm.meeting_date::date AS d, rm.status, rm.meeting_mode,
             rm.investor_id, rm.lead_id,
             COALESCE(i.name, l.name, rm.with_name) AS person_name,
             COALESCE(i.avatar_url, l.avatar_url) AS avatar_url
      FROM review_meetings rm
      LEFT JOIN investors i ON i.id = rm.investor_id
      LEFT JOIN leads l ON l.id = rm.lead_id
      WHERE rm.meeting_date::date >= ${fromIso} AND rm.meeting_date::date <= ${toIso}
        AND rm.status <> 'cancelled'${meetingScopeF}
      ORDER BY rm.meeting_date ASC LIMIT 500
    `),
    tx.execute(sql`
      SELECT id, name, avatar_url, next_review_at::date AS d, segment_tag
      FROM investors
      WHERE next_review_at IS NOT NULL
        AND deleted_at IS NULL
        AND next_review_at::date >= ${fromIso} AND next_review_at::date <= ${toIso}${invScopeF}
        AND ${reviewCountedSql("investors")}
      LIMIT 500
    `),
    tx.execute(sql`
      SELECT s.id, s.scheme_name, s.amount, s.next_installment_at::date AS d,
             i.id AS investor_id, i.name AS investor_name, i.avatar_url AS investor_avatar_url
      FROM sips s LEFT JOIN investors i ON i.id = s.investor_id
      WHERE s.status = 'active' AND s.next_installment_at IS NOT NULL
        AND i.deleted_at IS NULL
        AND s.next_installment_at::date >= ${fromIso} AND s.next_installment_at::date <= ${toIso}${sipScope}
      LIMIT 500
    `),
    tx.execute(sql`
      SELECT id, name, scheduled_at, scheduled_at::date AS d, channel, status
      FROM campaigns
      WHERE scheduled_at IS NOT NULL
        AND scheduled_at::date >= ${fromIso} AND scheduled_at::date <= ${toIso}
      LIMIT 200
    `),
    tx.execute(sql`
      SELECT 'arn' AS ckind, t.id::text AS id, t.arn AS who, t.arn_expiry_at AS d
      FROM tenants t WHERE t.arn_expiry_at IS NOT NULL
        AND t.arn_expiry_at >= ${fromIso}::date AND t.arn_expiry_at <= ${toIso}::date
      UNION ALL
      SELECT 'nism', id::text, name, nism_expiry_at::date
      FROM users WHERE nism_expiry_at IS NOT NULL
        AND nism_expiry_at::date >= ${fromIso} AND nism_expiry_at::date <= ${toIso}${nismScope}
      UNION ALL
      SELECT 'kyc', id::text, name, ckyc_expiry_at
      FROM investors WHERE ckyc_expiry_at IS NOT NULL
        AND deleted_at IS NULL
        AND ckyc_expiry_at >= ${fromIso}::date AND ckyc_expiry_at <= ${toIso}::date${kycScope}
      LIMIT 200
    `),
  ]);

  // Team trainings: the ones the viewer is on or set up, never the whole firm's (lib/trainings).
  const trainings = await tx.execute(sql`
    SELECT t.id, t.title, t.starts_at, (t.starts_at AT TIME ZONE 'Asia/Kolkata')::date AS d, t.status, t.venue, t.trainer
      FROM team_trainings t
     WHERE t.deleted_at IS NULL AND t.status <> 'cancelled'
       AND (t.starts_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN ${fromIso}::date AND ${toIso}::date
       AND (t.created_by = ${scope.userId}::uuid OR EXISTS (
             SELECT 1 FROM team_training_attendees ta WHERE ta.training_id = t.id AND ta.user_id = ${scope.userId}::uuid))
     ORDER BY t.starts_at LIMIT 200
  `);

  const out: CalendarItem[] = [];

  // calendarTaskNames: a task shows the client / lead it is about and opens
  // the task itself (Investment Options, 2026-12-07).
  const taskNames = scope.session
    ? (await loadTenantLicense(scope.session.tenantId)).featureFlags?.calendarTaskNames === true
    : false;
  for (const r of tasks.rows as any[]) {
    const who: string | undefined = taskNames ? (r.investor_name ?? r.lead_name ?? undefined) : undefined;
    out.push({
      id: `task-${r.id}`, kind: "task", date: ymd(r.d), at: iso(r.due_at),
      title: who ? `${r.title} · ${who}` : r.title, meta: r.priority,
      href: taskNames ? `/dashboard/tasks/${r.id}` : "/dashboard/tasks",
      description: r.description ?? undefined,
      ...(who ? { personName: who } : {}),
    });
  }
  for (const r of leads.rows as any[]) {
    out.push({
      id: `follow_up-${r.id}`, kind: "follow_up", date: ymd(r.d), at: null,
      title: `Follow up: ${r.name}`, meta: r.stage, href: `/dashboard/leads/${r.id}`,
      description: `Stage: ${r.stage}`,
      subjectType: "lead", subjectId: r.id, avatarUrl: r.avatar_url ?? null, personName: r.name,
    });
  }
  for (const r of meetings.rows as any[]) {
    const subjectType: "investor" | "lead" | undefined = r.investor_id
      ? "investor"
      : r.lead_id
        ? "lead"
        : undefined;
    const subjectId = r.investor_id ?? r.lead_id ?? undefined;
    const typeLabel = String(r.meeting_type ?? "").replace(/_/g, " ");
    out.push({
      id: `meeting-${r.id}`,
      kind: "meeting",
      date: ymd(r.d),
      at: iso(r.meeting_date),
      title: r.subject || `${typeLabel} · ${r.person_name ?? "—"}`.trim(),
      meta: `${r.status}${r.meeting_mode ? ` · ${r.meeting_mode}` : ""}`,
      href: subjectType === "investor" ? `/dashboard/investors/${subjectId}` : `/dashboard/review-meetings/${r.id}`,
      description: `${typeLabel} with ${r.person_name ?? "—"} · ${r.status}`,
      subjectType,
      subjectId,
      avatarUrl: r.avatar_url ?? null,
      personName: r.person_name ?? undefined,
    });
  }
  for (const r of reviews.rows as any[]) {
    out.push({
      id: `review-${r.id}`, kind: "review", date: ymd(r.d), at: null,
      title: `Review: ${r.name}`, meta: r.segment_tag ?? "", href: `/dashboard/investors/${r.id}`,
      description: `Segment: ${r.segment_tag ?? "—"}`,
      subjectType: "investor", subjectId: r.id, avatarUrl: r.avatar_url ?? null, personName: r.name,
    });
  }
  for (const r of sips.rows as any[]) {
    out.push({
      id: `sip-${r.id}`, kind: "sip", date: ymd(r.d), at: null,
      title: `SIP · ${r.investor_name ?? "—"}`, meta: `₹${r.amount} · ${r.scheme_name ?? ""}`,
      href: "/dashboard/sips", description: `Amount: ₹${r.amount}\nScheme: ${r.scheme_name ?? "—"}`,
      subjectType: "investor", subjectId: r.investor_id ?? undefined,
      avatarUrl: r.investor_avatar_url ?? null, personName: r.investor_name ?? undefined,
    });
  }
  for (const r of trainings.rows as Array<{ id: string; title: string; starts_at: string; d: string; status: string; venue: string | null; trainer: string | null }>) {
    out.push({
      id: `training-${r.id}`, kind: "training", date: ymd(r.d), at: iso(r.starts_at),
      title: `Training: ${r.title}`, meta: r.status, href: `/dashboard/trainings/${r.id}`,
      description: [r.trainer && `Trainer: ${r.trainer}`, r.venue].filter(Boolean).join("\n") || undefined,
    });
  }
  for (const r of campaigns.rows as any[]) {
    out.push({
      id: `campaign-${r.id}`, kind: "campaign", date: ymd(r.d), at: iso(r.scheduled_at),
      title: r.name, meta: `${r.channel} · ${r.status}`, href: `/dashboard/campaigns/${r.id}`,
      description: `Channel: ${r.channel} · Status: ${r.status}`,
    });
  }
  for (const r of compliance.rows as any[]) {
    out.push({
      id: `compliance-${r.ckind}-${r.id}`, kind: "compliance", date: ymd(r.d), at: null,
      title: `${String(r.ckind).toUpperCase()} expiry: ${r.who}`, href: "/dashboard/compliance",
      description: `Compliance renewal alert for ${r.who}`,
    });
  }

  return out;
}
