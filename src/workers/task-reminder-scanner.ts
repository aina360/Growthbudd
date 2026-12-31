/**
 * Task reminder + overdue + approval-escalation scanner.
 *
 * Every few minutes it sweeps all active tenants and, per task:
 *
 *   OVERDUE   → from 10:00 am India the day after the due date (lib/tasks/due.ts):
 *               in-app alert to the assignee (guaranteed) + a one-time
 *               `task.overdue` event on events_outbox (for the escalation
 *               recipe) + a best-effort email. `overdue_notified_at` dedups.
 *
 *   REMINDER  → in-app alert (+ email) to the assignee at `remind_at`;
 *               `reminder_fired_at` dedups (cleared when the reminder is edited).
 *
 *   STALE APPROVAL → when a task has sat in `approval_status='pending'` for
 *               >24h, nudge the approver (creator) once; `approval_escalated_at`
 *               dedups.
 *
 *   LADDER     → once the firm switches it on (Settings → Escalation), an
 *               overdue task climbs to the assignee's manager, the branch
 *               head, then the owner at the firm's hours
 *               (lib/tasks/escalation-run.ts). While it is on, the instant
 *               "team follow-up overdue" ping to the branch head is not sent.
 *
 *   QA         → once the firm switches it on (Settings → QA sampling), a
 *               share of each person's work completed last week becomes a
 *               check for their manager (lib/qa/sampling.ts).
 *
 *   LATER      → the reminder of a parked opportunity ("after Diwali") left
 *               overdue for days goes to the client's branch head once
 *               (lib/opportunities/later.ts, meta.escalatedAt dedups).
 *
 * Loop-safety: task CREATION emits no events; `task.overdue` is terminal +
 * notify-only, so it can't feed an automation loop.
 */

import { sql } from "drizzle-orm";
import { withSystem, withTenant } from "@/db/client";
import { eventsOutbox } from "@/db/schema";
import { createNotification } from "@/lib/notifications/create";
import { sendStaffEmails, type StaffEmailJob } from "@/lib/tasks/staff-email";
import { createMeetingReminders, deliverMobileAlerts } from "@/lib/notifications/mobile";
import { escalateOverdueRevisits } from "@/lib/opportunities/later";
import { loadLadder } from "@/lib/tasks/escalation-ladder";
import { runEscalationLadder } from "@/lib/tasks/escalation-run";
import { runQaSampling } from "@/lib/qa/sampling";
import { runInsuranceMails } from "@/lib/insurance/mails/scan";
import { runRfqScan } from "@/lib/insurance/rfq/scan";
import { runClaimScan } from "@/lib/insurance/claim-process/scan";
import { runIssuanceScan } from "@/lib/insurance/issuance/scan";
import { runLeadFollowUpScan } from "@/lib/insurance/leads/scan";
import { TASK_OVERDUE_ALERT_BEFORE } from "@/lib/tasks/due-sql";
import { workingDayStarted } from "@/lib/tasks/due";
import { dueWithReminder, momentLabel, reminderBody } from "@/lib/tasks/due-label";

async function listActiveTenants(): Promise<string[]> {
  return withSystem(async (tx) => {
    const r = await tx.execute(sql`SELECT id FROM tenants WHERE status IN ('active', 'trial')`);
    return (r.rows as Array<{ id: string }>).map((row) => row.id);
  });
}

type ScanOut = { count: number; emails: StaffEmailJob[] };

/** Fire one-time overdue alerts for a tenant. */
async function scanTenantOverdue(tenantId: string): Promise<ScanOut> {
  const emails: StaffEmailJob[] = [];
  const count = await withTenant(tenantId, async (tx) => {
    // The ladder, when on, does the manager side at the firm's hours.
    const ladderOn = (await loadLadder(tx, tenantId)).enabled;
    const rows = (
      await tx.execute(sql`
        SELECT t.id, t.title, t.due_at, t.remind_at, t.priority, t.assignee_id, t.collaborator_ids,
               u.name AS assignee_name, u.email AS assignee_email, u.phone AS assignee_phone,
               u.reporting_manager_id AS assignee_rm_id
        FROM tasks t
        LEFT JOIN users u ON u.id = t.assignee_id
        WHERE t.tenant_id = ${tenantId}::uuid
          AND t.deleted_at IS NULL
          AND t.status IN ('open', 'in_progress', 'blocked')
          AND t.due_at IS NOT NULL AND t.due_at < ${TASK_OVERDUE_ALERT_BEFORE}
          AND t.overdue_notified_at IS NULL
        ORDER BY t.due_at ASC
        LIMIT 500
      `)
    ).rows as Array<{
      id: string; title: string; due_at: string; remind_at: string | null; priority: string;
      assignee_id: string | null; assignee_name: string | null; assignee_email: string | null;
      assignee_phone: string | null; assignee_rm_id: string | null; collaborator_ids: string[] | null;
    }>;

    for (const r of rows) {
      if (r.assignee_id) {
        await createNotification(tx, {
          tenantId,
          userId: r.assignee_id,
          kind: "task.overdue",
          severity: "warning",
          title: `Overdue: ${r.title}`,
          body: `This task was due ${dueWithReminder(r.due_at, r.remind_at)} and is still open. Action it or reschedule.`,
          linkUrl: "/dashboard/tasks?due=overdue",
          meta: { task_id: r.id },
        });
      }
      for (const userId of r.collaborator_ids ?? []) {
        await createNotification(tx, {
          tenantId,
          userId,
          kind: "task.overdue",
          severity: "warning",
          title: `Overdue: ${r.title}`,
          body: `This task you are working on was due ${dueWithReminder(r.due_at, r.remind_at)} and is still open.`,
          linkUrl: `/dashboard/tasks/${r.id}`,
          meta: { task_id: r.id },
        });
      }
      emails.push({
        email: r.assignee_email,
        subject: `Overdue task: ${r.title}`,
        text: `Your task "${r.title}" was due ${dueWithReminder(r.due_at, r.remind_at)} and is still open.\n\nAction it or reschedule: /dashboard/tasks?due=overdue`,
        key: `task-overdue:${r.id}`,
      });
      if (r.assignee_id && !ladderOn) {
        const heads = await tx.execute(sql`SELECT id FROM users WHERE tenant_id = ${tenantId}::uuid AND status = 'active'
          AND roles @> ARRAY['branch_head']::text[] AND id <> ${r.assignee_id}::uuid
          AND branch_id = (SELECT branch_id FROM users WHERE id = ${r.assignee_id}::uuid AND tenant_id = ${tenantId}::uuid)`);
        for (const head of heads.rows) await createNotification(tx, { tenantId, userId: String(head.id), kind: "task.overdue.branch",
          severity: "warning", title: `Team follow-up overdue: ${r.title}`, body: `${r.assignee_name || "Team member"} has an overdue task.`,
          linkUrl: `/dashboard/tasks/${r.id}`, meta: { task_id: r.id } });
      }
      await tx
        .insert(eventsOutbox)
        .values({
          tenantId,
          kind: "task.overdue",
          entityType: "task",
          entityId: r.id,
          after: {
            title: r.title, due_at: r.due_at, priority: r.priority,
            assignee_id: r.assignee_id, assignee_name: r.assignee_name,
            assignee_phone: r.assignee_phone, assignee_rm_id: r.assignee_rm_id,
          } as any,
          meta: { source: "task-reminder-scanner" } as any,
        } as any);
      await tx.execute(sql`UPDATE tasks SET overdue_notified_at = now() WHERE id = ${r.id}::uuid AND tenant_id = ${tenantId}::uuid`);
    }
    return rows.length;
  });
  return { count, emails };
}

/** Fire due per-task reminders for a tenant. */
async function scanTenantReminders(tenantId: string): Promise<ScanOut> {
  const emails: StaffEmailJob[] = [];
  const count = await withTenant(tenantId, async (tx) => {
    const rows = (
      await tx.execute(sql`
        SELECT t.id, t.title, t.due_at, t.remind_at, t.assignee_id, t.collaborator_ids, u.email AS assignee_email
        FROM tasks t
        LEFT JOIN users u ON u.id = t.assignee_id
        WHERE t.tenant_id = ${tenantId}::uuid
          AND t.deleted_at IS NULL
          AND t.status IN ('open', 'in_progress', 'blocked')
          AND t.remind_at IS NOT NULL AND t.remind_at <= now()
          AND t.reminder_fired_at IS NULL
        ORDER BY t.remind_at ASC
        LIMIT 500
      `)
    ).rows as Array<{ id: string; title: string; due_at: string | null; remind_at: string; assignee_id: string | null; assignee_email: string | null; collaborator_ids: string[] | null }>;

    for (const r of rows) {
      if (r.assignee_id) {
        await createNotification(tx, {
          tenantId,
          userId: r.assignee_id,
          kind: "task.reminder",
          severity: "info",
          title: `Reminder: ${r.title}`,
          body: reminderBody(r.due_at, r.remind_at),
          linkUrl: "/dashboard/tasks?view=assigned_to_me",
          meta: { task_id: r.id },
        });
      }
      for (const userId of r.collaborator_ids ?? []) {
        await createNotification(tx, {
          tenantId,
          userId,
          kind: "task.reminder",
          severity: "info",
          title: `Reminder: ${r.title}`,
          body: reminderBody(r.due_at, r.remind_at),
          linkUrl: `/dashboard/tasks/${r.id}`,
          meta: { task_id: r.id },
        });
      }
      emails.push({
        email: r.assignee_email,
        subject: `Task reminder: ${r.title}`,
        text: `Reminder for your task "${r.title}". ${reminderBody(r.due_at, r.remind_at)}\n\n/dashboard/tasks?view=assigned_to_me`,
        key: `task-reminder:${r.id}`,
      });
      await tx.execute(sql`UPDATE tasks SET reminder_fired_at = now() WHERE id = ${r.id}::uuid AND tenant_id = ${tenantId}::uuid`);
    }
    return rows.length;
  });
  return { count, emails };
}

/** Nudge approvers when a task has waited >24h for sign-off. */
async function scanTenantApprovalEscalations(tenantId: string): Promise<number> {
  return withTenant(tenantId, async (tx) => {
    const rows = (
      await tx.execute(sql`
        SELECT t.id, t.title, t.created_by_id, t.submitted_at
        FROM tasks t
        WHERE t.tenant_id = ${tenantId}::uuid
          AND t.deleted_at IS NULL
          AND t.approval_status = 'pending'
          AND t.submitted_at IS NOT NULL AND t.submitted_at < now() - interval '24 hours'
          AND t.approval_escalated_at IS NULL
        ORDER BY t.submitted_at ASC
        LIMIT 500
      `)
    ).rows as Array<{ id: string; title: string; created_by_id: string | null; submitted_at: string }>;

    for (const r of rows) {
      if (r.created_by_id) {
        await createNotification(tx, {
          tenantId,
          userId: r.created_by_id,
          kind: "task.approval_stale",
          severity: "warning",
          title: `Approval waiting 24h+: ${r.title}`,
          body: `A task has been awaiting your sign-off since ${momentLabel(r.submitted_at)}.`,
          linkUrl: "/dashboard/tasks?approval=mine",
          meta: { task_id: r.id },
        });
      }
      await tx.execute(sql`UPDATE tasks SET approval_escalated_at = now() WHERE id = ${r.id}::uuid AND tenant_id = ${tenantId}::uuid`);
    }
    return rows.length;
  });
}

export async function runTaskReminderScan(): Promise<{ overdue: number; reminders: number; escalations: number }> {
  const tenants = await listActiveTenants();
  let overdue = 0;
  let reminders = 0;
  let escalations = 0;
  for (const t of tenants) {
    const emailJobs: StaffEmailJob[] = [];
    try {
      const r = await scanTenantOverdue(t);
      overdue += r.count;
      emailJobs.push(...r.emails);
    } catch (err) {
      console.error(`[task-scan] overdue scan failed for tenant ${t}:`, (err as Error).message);
    }
    try {
      const r = await scanTenantReminders(t);
      reminders += r.count;
      emailJobs.push(...r.emails);
    } catch (err) {
      console.error(`[task-scan] reminder scan failed for tenant ${t}:`, (err as Error).message);
    }
    try {
      escalations += await scanTenantApprovalEscalations(t);
    } catch (err) {
      console.error(`[task-scan] approval-escalation scan failed for tenant ${t}:`, (err as Error).message);
    }
    try {
      // Escalations, like overdue alerts, wait for the working day (lib/tasks/due.ts).
      if (workingDayStarted()) escalations += await withTenant(t, (tx) => runEscalationLadder(tx, t));
    } catch (err) {
      console.error(`[task-scan] escalation ladder failed for tenant ${t}:`, (err as Error).message);
    }
    try {
      // Last week's QA sample (lib/qa/sampling.ts); once per person per week.
      await withTenant(t, (tx) => runQaSampling(tx, t));
    } catch (err) {
      console.error(`[task-scan] QA sampling failed for tenant ${t}:`, (err as Error).message);
    }
    try {
      escalations += await withTenant(t, (tx) => escalateOverdueRevisits(tx, t));
    } catch (err) {
      console.error(`[task-scan] revisit escalation failed for tenant ${t}:`, (err as Error).message);
    }
    try {
      // Insurer quotes (lib/insurance/rfq/scan.ts): only a firm with that switch on.
      const rfq = await withTenant(t, (tx) => runRfqScan(tx, t));
      if (rfq.raised || rfq.reminded || rfq.lapsed) console.log(`[task-scan] rfq tenant=${t} raised=${rfq.raised} reminded=${rfq.reminded} lapsed=${rfq.lapsed}`);
    } catch (err) {
      console.error(`[task-scan] insurer quotes failed for tenant ${t}:`, (err as Error).message);
    }
    try {
      // Insurance mails and alerts (lib/insurance/mails/scan.ts): only a firm with that switch on.
      const m = await runInsuranceMails(t);
      if (m.sent || m.failed || m.held || m.bells) console.log(`[task-scan] insurance mails tenant=${t} sent=${m.sent} failed=${m.failed} held=${m.held} alerts=${m.bells}`);
    } catch (err) {
      console.error(`[task-scan] insurance mails failed for tenant ${t}:`, (err as Error).message);
    }
    try {
      // Insurance claims (lib/insurance/claim-process/scan.ts): reply times running out, only a firm with that switch on.
      const claims = await withTenant(t, (tx) => runClaimScan(tx, t));
      if (claims.told) console.log(`[task-scan] claims tenant=${t} told=${claims.told}`);
    } catch (err) {
      console.error(`[task-scan] claim times failed for tenant ${t}:`, (err as Error).message);
    }
    try {
      // Approved quotes on their way to a policy (lib/insurance/issuance/scan.ts), only a firm with that switch on.
      const issuance = await runIssuanceScan(t);
      if (issuance.sent || issuance.told) console.log(`[task-scan] issuance tenant=${t} sent=${issuance.sent} told=${issuance.told}`);
    } catch (err) {
      console.error(`[task-scan] policy issuance failed for tenant ${t}:`, (err as Error).message);
    }
    try {
      // Insurance leads (lib/insurance/leads/scan.ts): follow-ups due today, only a firm with that switch on.
      const lead = await withTenant(t, (tx) => runLeadFollowUpScan(tx, t));
      if (lead.told) console.log(`[task-scan] lead follow-ups tenant=${t} told=${lead.told}`);
    } catch (err) {
      console.error(`[task-scan] lead follow-ups failed for tenant ${t}:`, (err as Error).message);
    }
    try {
      await createMeetingReminders(t);
      await deliverMobileAlerts(t);
    } catch (err) {
      console.error(`[task-scan] mobile alerts failed for tenant ${t}:`, (err as Error).message);
    }
    // Best-effort staff email — sent outside the scan transactions.
    if (emailJobs.length) {
      try {
        await sendStaffEmails(t, emailJobs);
      } catch (err) {
        console.error(`[task-scan] staff email send failed for tenant ${t}:`, (err as Error).message);
      }
    }
  }
  return { overdue, reminders, escalations };
}

export function startTaskReminderScannerWorker() {
  const interval = Number(process.env.TASK_SCAN_INTERVAL_MS ?? 5 * 60 * 1000); // 5 min
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const r = await runTaskReminderScan();
      if (r.overdue || r.reminders || r.escalations) {
        console.log(`[task-scan] overdue=${r.overdue} reminders=${r.reminders} escalations=${r.escalations}`);
      }
    } catch (err) {
      console.error("[task-scan] tick failed:", (err as Error).message);
    } finally {
      running = false;
    }
  };
  const handle = setInterval(tick, interval);
  handle.unref?.();
  if (process.env.TASK_SCAN_ON_BOOT === "1") void tick();
  console.log(`[task-scan] started (interval=${interval}ms)`);
  return () => clearInterval(handle);
}
