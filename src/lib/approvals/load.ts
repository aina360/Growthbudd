/**
 * Everything waiting on the VIEWER'S decision. Two readers:
 *
 *   GET /api/mobile/approvals   loadCoreApprovals(…, "mobile") — tasks, leave
 *                               and claims, in the shape the live app expects
 *   /dashboard/approvals        loadMyApprovals — those plus the other kinds,
 *                               as one list, oldest first
 *
 * This only lists; deciding stays on each record's own route (kinds.ts). Each
 * query repeats its route's who-may-decide rule — change them together:
 *
 *   task         PATCH /api/tasks/[id]: the creator, or task.edit.all, inside the
 *                viewer's client scope (web). The app lists by task.view.all.
 *   leave        PATCH /api/leave-applications/[id]: owner / branch head any, else
 *                direct reports; never one's own unless the owner
 *   correction   PATCH /api/attendance/regularizations/[id]: owner / branch head
 *                any (their own too), else direct reports
 *   claim        PATCH /api/payroll/claims/[id]: payroll.manage any, else direct
 *                reports; never one's own (canDecideClaim)
 *   incentive    PATCH /api/payroll/incentives/statements/[id]: payroll.manage,
 *                never one's own
 *   tax_proof    PATCH /api/payroll/declarations/[id]: payroll.manage, never one's own
 *   template     POST /api/templates/[id]/approve | reject: template.approve; the
 *                author only if the owner. A WhatsApp template waits on Meta, not on
 *                a person, so only a pending compliance-officer step counts.
 *   campaign     PATCH /api/campaigns/[id]: campaign.send; a broadcast that cannot
 *                launch until it is approved
 *   transaction  POST /api/opportunities/[id]/transaction-review: whoever may work
 *                opportunities, on a client they can see
 */

import { sql, type SQL } from "drizzle-orm";
import type { Tx } from "@/db/client";
import type { SessionUser } from "@/lib/auth/session";
import { can, type Capability } from "@/lib/auth/rbac";
import { mobileSeesAll, mobileTaskScope } from "@/lib/mobile/access";
import { taskInScopeSql } from "@/lib/tasks/scope";
import { investorScopeSql } from "@/lib/investors/access";
import { canWorkOpportunities } from "@/lib/opportunities/access";
import { productLabel } from "@/lib/opportunities/products";
import { LEAVE_TYPE_LABELS, LEAVE_DURATION_LABELS } from "@/lib/leave/policy";
import { ATTENDANCE_STATUS_LABELS } from "@/lib/attendance/policy";
import { canManagePayroll } from "@/lib/payroll/access";
import { claimCategoryLabel } from "@/lib/payroll/labels";
import { PROOF_ITEMS, readDeclaration, readProofs } from "@/lib/payroll/tax";
import { fyStartOf, indiaToday } from "@/lib/dashboards/system/period";
import { formatDate, formatMoney, formatMoneyFull, humanise } from "@/lib/format";
import type { ApprovalItem } from "./kinds";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- raw SQL rows
type Row = Record<string, any>;

/** The most of one kind the page lists at once; the app shows 100. */
export const APPROVALS_LIMIT = 300;

const iso = (v: unknown) => new Date(v as string).toISOString();
const facts = (...f: (string | false | null | undefined)[]) => f.filter((x): x is string => !!x);

/** Tasks, leave and claims. "mobile" keeps the app's rows, order and columns exactly. */
export async function loadCoreApprovals(tx: Tx, session: SessionUser, surface: "web" | "mobile") {
  const uid = session.userId;
  const roles = session.roles;
  const cap = (c: Capability) => can(roles, c, session.permissions);
  const web = surface === "web";
  const limit = web ? APPROVALS_LIMIT : 100;
  const leaveAll = roles.some((r) => r === "owner" || r === "branch_head");
  const isOwner = roles.includes("owner");
  const claimAll = cap("payroll.manage");

  // The app shows the kinds that did load; the page says when one did not.
  const rows = async (q: SQL): Promise<Row[]> => {
    if (web) return (await tx.execute(q)).rows as Row[];
    try { return (await tx.execute(q)).rows as Row[]; } catch { return []; }
  };

  const mine = sql`t.created_by_id = ${uid}::uuid`;
  let taskRule: SQL;
  if (web) {
    taskRule = cap("task.edit.all") ? await taskInScopeSql(tx, session, "t") : cap("task.edit.assigned") ? mine : sql`FALSE`;
  } else if (!cap("task.view.all")) {
    taskRule = mine;
  } else {
    // Only sign-offs this person can also open in the app (the same scope as its Tasks list).
    taskRule = mobileSeesAll(session, "task.view.all")
      ? await taskInScopeSql(tx, session, "t")
      : sql`(${mine} OR (${mobileTaskScope(session, "t")} AND ${await taskInScopeSql(tx, session, "t")}))`;
  }

  const tasks = await rows(sql`
    SELECT t.id, t.title, ${web ? sql`COALESCE(t.submitted_at, t.updated_at)` : sql`t.updated_at`} AS at, u.name AS who
           ${web ? sql`, t.due_at` : sql``}
    FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id
    WHERE t.tenant_id = ${session.tenantId}::uuid
      AND t.approval_status = 'pending' AND t.deleted_at IS NULL
      ${web ? sql`AND t.status NOT IN ('completed', 'cancelled')` : sql``}
      AND ${taskRule}
    ORDER BY 3 ASC LIMIT ${limit}`);

  const leave = await rows(sql`
    SELECT l.id, l.leave_type, l.duration, l.from_date::text AS from_date, l.to_date::text AS to_date,
           l.no_of_days::float AS days, l.reason, l.created_at AS at, u.name AS who
    FROM leave_applications l JOIN users u ON u.id = l.employee_user_id
    WHERE l.tenant_id = ${session.tenantId}::uuid AND l.status = 'requested'
      AND ${isOwner ? sql`TRUE` : sql`l.employee_user_id <> ${uid}::uuid`}
      AND ${leaveAll ? sql`TRUE` : sql`u.reporting_manager_id = ${uid}::uuid`}
    ORDER BY ${web ? sql`l.created_at` : sql`l.from_date`} ASC LIMIT ${limit}`);

  const claims = await rows(sql`
    SELECT c.id, c.category, c.claim_date::text AS claim_date, c.amount::float AS amount,
           c.description, c.created_at AS at, u.name AS who
           ${web ? sql`, c.bill_number` : sql``}
    FROM reimbursement_claims c JOIN users u ON u.id = c.user_id
    WHERE c.tenant_id = ${session.tenantId}::uuid AND c.status = 'submitted'
      AND c.user_id <> ${uid}::uuid
      AND ${claimAll ? sql`TRUE` : sql`u.reporting_manager_id = ${uid}::uuid`}
    ORDER BY c.created_at ASC LIMIT ${limit}`);

  return { tasks, leave, claims };
}

/** Attendance corrections waiting on this viewer: owner / branch head any, else direct reports. */
const pendingCorrections = (session: SessionUser): SQL => sql`
    SELECT a.id, a.attendance_date::text AS day, a.requested_status, a.requested_clock_in_at AS clock_in,
           a.requested_clock_out_at AS clock_out, a.reason, a.created_at AS at, u.name AS who
    FROM attendance_regularizations a JOIN users u ON u.id = a.employee_user_id AND u.tenant_id = a.tenant_id
    WHERE a.tenant_id = ${session.tenantId}::uuid AND a.status = 'requested'
      AND ${session.roles.some((r) => r === "owner" || r === "branch_head") ? sql`TRUE` : sql`u.reporting_manager_id = ${session.userId}::uuid`}
    ORDER BY a.created_at ASC LIMIT ${APPROVALS_LIMIT}`;

/** The same corrections for the app's inbox, in the shape its corrections list already reads. */
export async function loadMobileCorrections(tx: Tx, session: SessionUser) {
  return ((await tx.execute(pendingCorrections(session))).rows as Row[]).map((r) => ({
    id: r.id, status: "requested", attendance_date: r.day, requested_status: r.requested_status,
    requested_clock_in_at: r.clock_in, requested_clock_out_at: r.clock_out, reason: r.reason, created_at: r.at, employee_name: r.who,
  }));
}

/** The kinds the app does not list. A kind the viewer may not decide is never queried. */
async function loadExtraApprovals(tx: Tx, session: SessionUser): Promise<ApprovalItem[]> {
  const uid = session.userId;
  const tid = session.tenantId;
  const cap = (c: Capability) => can(session.roles, c, session.permissions);
  const isOwner = session.roles.includes("owner");
  const rows = async (q: SQL): Promise<Row[]> => (await tx.execute(q)).rows as Row[];
  const out: ApprovalItem[] = [];

  for (const r of await rows(pendingCorrections(session))) {
    out.push({
      kind: "correction", id: r.id, who: r.who, at: iso(r.at),
      title: `${formatDate(r.day)}: ${ATTENDANCE_STATUS_LABELS[r.requested_status] ?? humanise(r.requested_status)}`,
      facts: facts(r.clock_in && `In ${formatDate(r.clock_in, "time")}`, r.clock_out && `Out ${formatDate(r.clock_out, "time")}`, r.reason),
    });
  }

  if (canManagePayroll(session)) {
    // Nothing earned is nothing to approve (the Incentives page offers no button for it either).
    for (const r of await rows(sql`
      SELECT s.id, p.name AS plan, s.period_start::text AS from_date, s.period_end::text AS to_date, s.amount::float AS amount,
             s.achievement_pct::float AS pct, s.updated_at AS at, u.name AS who
      FROM incentive_statements s
      JOIN incentive_plans p ON p.id = s.plan_id AND p.tenant_id = s.tenant_id
      JOIN users u ON u.id = s.user_id AND u.tenant_id = s.tenant_id
      WHERE s.tenant_id = ${tid}::uuid AND s.status = 'calculated' AND s.amount > 0 AND s.user_id <> ${uid}::uuid
      ORDER BY s.updated_at ASC LIMIT ${APPROVALS_LIMIT}`)) {
      out.push({
        kind: "incentive", id: r.id, who: r.who, at: iso(r.at), title: r.plan,
        facts: facts(formatMoneyFull(r.amount), `${formatDate(r.from_date)} to ${formatDate(r.to_date)}`, r.pct != null && `${r.pct}% of target`),
      });
    }

    // This year's, under the old regime: the ones Payroll → Tax declarations can verify.
    for (const r of await rows(sql`
      SELECT d.id, d.declared, d.proofs, COALESCE(d.submitted_at, d.updated_at) AS at, u.name AS who
      FROM tax_declarations d JOIN users u ON u.id = d.user_id AND u.tenant_id = d.tenant_id
      WHERE d.tenant_id = ${tid}::uuid AND d.fy_start = ${fyStartOf(indiaToday())}::date
        AND d.regime = 'old' AND d.user_id <> ${uid}::uuid
        AND u.deleted_at IS NULL AND u.status IN ('active', 'offboarding')
        AND EXISTS (SELECT 1 FROM jsonb_each(d.proofs) p WHERE p.value ->> 'status' = 'submitted')
      ORDER BY 4 ASC LIMIT ${APPROVALS_LIMIT}`)) {
      const proofs = readProofs(r.proofs);
      const declared = readDeclaration(r.declared);
      for (const p of PROOF_ITEMS) {
        const proof = proofs[p.key];
        if (proof?.status !== "submitted") continue;
        const amount = proof.amount ?? declared[p.key] ?? 0;
        out.push({
          kind: "tax_proof", id: r.id, who: r.who, at: iso(r.at), title: p.label, proof: { key: p.key, amount },
          facts: facts(`Proof for ${formatMoneyFull(amount)}`, `Declared ${formatMoneyFull(declared[p.key] ?? 0)}`,
            p.key === "rentPaid" && declared.landlordPan ? `Landlord PAN ${declared.landlordPan}` : null, proof.note),
        });
      }
    }
  }

  if (cap("template.approve")) {
    for (const r of await rows(sql`
      SELECT t.id, t.name, t.channel, t.category, v.version_number AS version, a.at, u.name AS who
      FROM template_versions v
      JOIN templates t ON t.id = v.template_id AND t.tenant_id = v.tenant_id
      JOIN (SELECT template_version_id, max(created_at) AS at FROM template_approvals
             WHERE tenant_id = ${tid}::uuid AND step = 'compliance_officer' AND decision = 'pending'
             GROUP BY 1) a ON a.template_version_id = v.id
      LEFT JOIN users u ON u.id = v.created_by_user_id AND u.tenant_id = v.tenant_id
      WHERE v.tenant_id = ${tid}::uuid AND v.approval_status = 'submitted'
        AND ${isOwner ? sql`TRUE` : sql`v.created_by_user_id IS DISTINCT FROM ${uid}::uuid`}
      ORDER BY a.at ASC LIMIT ${APPROVALS_LIMIT}`)) {
      out.push({
        kind: "template", id: r.id, who: r.who, at: iso(r.at), title: r.name, href: `/dashboard/templates/${r.id}`,
        facts: facts(r.channel === "sms" ? "SMS" : humanise(r.channel), humanise(r.category), `Version ${r.version}`),
      });
    }
  }

  if (cap("campaign.send")) {
    for (const r of await rows(sql`
      SELECT c.id, c.name, c.channel, c.scheduled_at, s.name AS audience, c.created_at AS at, u.name AS who
      FROM campaigns c
      LEFT JOIN segments s ON s.id = c.segment_id AND s.tenant_id = c.tenant_id
      LEFT JOIN users u ON u.id = c.created_by_user_id AND u.tenant_id = c.tenant_id
      WHERE c.tenant_id = ${tid}::uuid AND c.approval_status = 'pending' AND c.status IN ('draft', 'scheduled')
        AND c.template_id IS NOT NULL AND c.segment_id IS NOT NULL
      ORDER BY c.created_at ASC LIMIT ${APPROVALS_LIMIT}`)) {
      out.push({
        kind: "campaign", id: r.id, who: r.who, at: iso(r.at), title: r.name, href: `/dashboard/campaigns/${r.id}`,
        facts: facts(r.channel === "sms" ? "SMS" : humanise(r.channel), r.audience, r.scheduled_at && `Goes out ${formatDate(r.scheduled_at, "dateTime")}`),
      });
    }
  }

  if (canWorkOpportunities(session) && (cap("investor.view.all") || cap("investor.view.assigned"))) {
    const scope = await investorScopeSql(tx, session, "i");
    for (const r of await rows(sql`
      SELECT o.id, o.product, o.expected_value::float AS value, o.investment_mode AS mode, i.name AS client,
             COALESCE(b.stage_entered_at, o.updated_at) AS at, u.name AS who
      FROM client_opportunities o
      JOIN investors i ON i.id = o.investor_id AND i.tenant_id = o.tenant_id
      JOIN blueprint_instances b ON b.tenant_id = o.tenant_id AND b.subject_type = 'opportunity' AND b.subject_id = o.id
      LEFT JOIN users u ON u.id = o.owner_id AND u.tenant_id = o.tenant_id
      WHERE o.tenant_id = ${tid}::uuid AND o.status = 'open' AND b.current_stage_key = 'txn_review'
        AND i.deleted_at IS NULL AND ${scope}
      ORDER BY 6 ASC LIMIT ${APPROVALS_LIMIT}`)) {
      out.push({
        kind: "transaction", id: r.id, who: r.who, at: iso(r.at), title: `${r.client}: ${productLabel(r.product)}`,
        href: `/dashboard/opportunities/${r.id}`,
        facts: facts(r.value != null && formatMoney(r.value), r.mode === "sip" ? "SIP" : r.mode === "lumpsum" ? "Lumpsum" : null),
      });
    }
  }

  return out;
}

/** The Approvals page's list, oldest first. */
export async function loadMyApprovals(tx: Tx, session: SessionUser): Promise<ApprovalItem[]> {
  const core = await loadCoreApprovals(tx, session, "web");
  const items: ApprovalItem[] = [
    ...core.tasks.map((r): ApprovalItem => ({
      kind: "task", id: r.id, who: r.who, at: iso(r.at), title: r.title, href: `/dashboard/tasks/${r.id}`,
      facts: facts(r.due_at && `Due ${formatDate(r.due_at)}`),
    })),
    ...core.leave.map((r): ApprovalItem => ({
      kind: "leave", id: r.id, who: r.who, at: iso(r.at), title: LEAVE_TYPE_LABELS[r.leave_type] ?? humanise(r.leave_type),
      facts: facts(
        r.to_date && r.to_date !== r.from_date ? `${formatDate(r.from_date)} to ${formatDate(r.to_date)}` : formatDate(r.from_date),
        r.duration === "half_day" ? LEAVE_DURATION_LABELS.half_day : r.days != null && `${r.days} ${r.days <= 1 ? "day" : "days"}`,
        r.reason,
      ),
    })),
    ...core.claims.map((r): ApprovalItem => ({
      kind: "claim", id: r.id, who: r.who, at: iso(r.at), title: claimCategoryLabel(r.category),
      facts: facts(formatMoneyFull(r.amount), `Bill dated ${formatDate(r.claim_date)}`, r.bill_number && `Bill ${r.bill_number}`, r.description),
    })),
    ...(await loadExtraApprovals(tx, session)),
  ];
  return items.sort((a, b) => a.at.localeCompare(b.at));
}
