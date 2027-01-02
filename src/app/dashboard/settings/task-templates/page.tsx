import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
/**
 * Task Templates designer — the firm owner defines predefined tasks with
 * sub-task checklists (SOPs like "New client onboarding" → collect docs →
 * KYC → UCC → mandate). The team applies them from the New Task form.
 */

import Link from "next/link";
import { ChevronLeft, ListChecks } from "lucide-react";
import { sql } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { requireAny } from "@/lib/auth/rbac";
import { autoBusinessEntryOn } from "@/lib/business/auto-entry";
import { ENTRY_ON_STATUS_FLAG } from "@/lib/business/entry-on-status";
import { loadTenantLicense } from "@/lib/auth/license";
import {
  TaskTemplatesManager,
  type TaskTemplateRow,
} from "@/components/settings/TaskTemplatesManager";
import { AutoTasksSwitch } from "@/components/settings/AutoTasksSwitch";
import { autoNextReviewOn } from "@/lib/review-meetings/auto-next";
import { autoTasksOn } from "@/lib/tasks/auto";

export const dynamic = "force-dynamic";

export default async function TaskTemplatesPage() {
  const session = await requireSession();
  // Task templates are firm-wide task SOPs — manageable by task managers
  // (edit-all) or firm admins (user-management cap), not gated behind user mgmt.
  requireAny(session.roles, ["task.view.all", "task.edit.all", "settings.users"], session.permissions);

  // A firm that books only from a row's status has nothing automatic to switch.
  const onStatus = (await loadTenantLicense(session.tenantId)).featureFlags?.[ENTRY_ON_STATUS_FLAG] === true;
  const auto = await withTenant(session.tenantId, async (tx) => ({
    on: await autoTasksOn(tx, session.tenantId),
    nextReview: await autoNextReviewOn(tx, session.tenantId),
    ...(onStatus ? {} : { businessEntry: await autoBusinessEntryOn(tx, session.tenantId) }),
  }));
  const templates = await withTenant(
    session.tenantId,
    async (tx) => {
      const r = await tx.execute(sql`
        SELECT id, name, description, task_type, department, priority,
               due_offset_days, subtasks, is_active
        FROM task_templates
        WHERE tenant_id = ${session.tenantId}::uuid
        ORDER BY is_active DESC, name ASC
      `);
      return (r.rows as Record<string, unknown>[]).map(
        (row): TaskTemplateRow => ({
          id: row.id as string,
          name: row.name as string,
          description: (row.description as string | null) ?? null,
          taskType: (row.task_type as string | null) ?? null,
          department: (row.department as string | null) ?? null,
          priority: (row.priority as string | null) ?? null,
          dueOffsetDays: (row.due_offset_days as number | null) ?? null,
          subtasks: Array.isArray(row.subtasks)
            ? (row.subtasks as { id: string; text: string }[])
            : [],
          isActive: row.is_active === true || row.is_active === "true",
        })
      );
    },
    {
      userId: session.userId,
      branchId: session.branchId ?? undefined,
      roles: session.roles,
    }
  );

  return (
    <div className="space-y-4 max-w-4xl">
      <Link
        href="/dashboard/settings"
        className="text-sm text-muted-foreground hover:underline flex items-center gap-1"
      >
        <ChevronLeft className="size-4" /> Back to settings
      </Link>

      <PageHeaderCard title={<><ListChecks className="size-5" /> Task templates</>} />

      <AutoTasksSwitch initial={auto} canEdit={session.roles.includes("owner")} />

      <TaskTemplatesManager templates={templates} />
    </div>
  );
}
