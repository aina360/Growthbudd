import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
/**
 * Trash bin — soft-deleted items, grouped into a collapsible section per module
 * (Clients, Tasks, …), recoverable until permanently removed. Clients keep their
 * retention window (auto-purged by the daily worker); tasks are kept until
 * manually purged. Each module section is shown only to roles allowed to see it.
 */

import { redirect } from "next/navigation";
import { and, desc, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import { Trash2, Info, Users, ListChecks, UserCog, FileQuestion, ShieldCheck, ShieldAlert, UserPlus } from "lucide-react";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { seesAmounts } from "@/lib/auth/money-access";
import { can, ROLE_LABELS } from "@/lib/auth/rbac";
import { canDeleteRecords } from "@/lib/auth/record-delete";
import { deletedRecords, investors, tasks, users } from "@/db/schema";
import { BIN_DAYS, binOn, seesBin } from "@/lib/insurance/bin";
import { deletedLeads } from "@/lib/leads/restore";
import { DEFAULT_SOFT_DELETE_RETENTION_DAYS } from "@/lib/platform/retention";
import { formatINR, formatDate } from "@/lib/utils";
import { TrashTable, type TrashColumn } from "@/components/trash/TrashTable";

export const dynamic = "force-dynamic";

/** The bin can hold tens of thousands; the TABLE stays bounded so the browser
 *  survives, and the total is shown beside it. */
const TRASH_LIST_LIMIT = 1000;

const DAY_MS = 24 * 60 * 60 * 1000;

export default async function TrashPage() {
  const session = await requireSession();
  const canInvestors = can(session.roles, "investor.delete", session.permissions);
  const canTasksAll = can(session.roles, "task.edit.all", session.permissions);
  const canTasksOwn = can(session.roles, "task.edit.assigned", session.permissions);
  const canTasks = canTasksAll || canTasksOwn;
  const canEmployees = can(session.roles, "settings.users", session.permissions);
  const bin = await binOn(session), canBin = bin && seesBin(session);
  const canLeads = bin && canDeleteRecords(session) && (can(session.roles, "lead.edit.all", session.permissions) || can(session.roles, "lead.edit.assigned", session.permissions));
  if (!canInvestors && !canTasks && !canEmployees && !canBin && !canLeads) redirect("/dashboard");

  const retention = DEFAULT_SOFT_DELETE_RETENTION_DAYS;

  const { invRows, taskRows, empRows, binRows, leadRows, deleterNameById, invTotal } = await withTenant(session.tenantId, async (tx) => {
    const invRows = canInvestors
      ? await tx
          .select({
            id: investors.id,
            name: investors.name,
            pan: investors.pan,
            email: investors.email,
            phone: investors.phone,
            aum: investors.aum,
            deletedAt: investors.deletedAt,
            deletedBy: investors.deletedBy,
          })
          .from(investors)
          .where(and(eq(investors.tenantId, session.tenantId), isNotNull(investors.deletedAt)))
          .orderBy(desc(investors.deletedAt))
          .limit(TRASH_LIST_LIMIT)
      : [];

    // task.edit.assigned users see only their own trashed tasks; task.edit.all sees all.
    const taskScope = canTasksAll
      ? undefined
      : or(eq(tasks.assigneeId, session.userId), eq(tasks.createdById, session.userId));
    const taskRows = canTasks
      ? await tx
          .select({
            id: tasks.id,
            title: tasks.title,
            type: tasks.type,
            status: tasks.status,
            priority: tasks.priority,
            deletedAt: tasks.deletedAt,
            deletedBy: tasks.deletedBy,
          })
          .from(tasks)
          .where(and(eq(tasks.tenantId, session.tenantId), isNotNull(tasks.deletedAt), taskScope))
          .orderBy(desc(tasks.deletedAt))
          .limit(TRASH_LIST_LIMIT)
      : [];

    const empRows = canEmployees
      ? await tx
          .select({
            id: users.id,
            name: users.name,
            email: users.email,
            department: users.department,
            roles: users.roles,
            deletedAt: users.deletedAt,
            deletedBy: users.deletedBy,
          })
          .from(users)
          .where(and(eq(users.tenantId, session.tenantId), isNotNull(users.deletedAt)))
          .orderBy(desc(users.deletedAt))
          .limit(TRASH_LIST_LIMIT)
      : [];

    const binRows = canBin
      ? await tx
          .select({ id: deletedRecords.id, kind: deletedRecords.kind, label: deletedRecords.label, detail: deletedRecords.detail, deletedAt: deletedRecords.createdAt, deletedBy: deletedRecords.deletedBy })
          .from(deletedRecords)
          .where(and(eq(deletedRecords.tenantId, session.tenantId), sql`${deletedRecords.createdAt} > now() - make_interval(days => ${BIN_DAYS}::int)`))
          .orderBy(desc(deletedRecords.createdAt))
          .limit(TRASH_LIST_LIMIT)
      : [];
    const leadRows = canLeads ? await deletedLeads(tx, session, TRASH_LIST_LIMIT) : [];

    // How many clients are in the bin in total. The list above is capped for the
    // browser's sake; this is what "Delete all" acts on.
    const invTotal = canInvestors
      ? Number(
          (
            await tx.execute(
              sql`SELECT count(*)::int AS n FROM investors
                  WHERE tenant_id = ${session.tenantId}::uuid AND deleted_at IS NOT NULL`
            )
          ).rows?.[0]?.n ?? 0
        )
      : 0;

    // Resolve the "deleted by" user ids to display names in one lookup.
    const deleterIds = [
      ...new Set(
        [...invRows, ...taskRows, ...empRows, ...binRows]
          .map((r: any) => r.deletedBy as string | null)
          .filter((v): v is string => !!v)
      ),
    ];
    const deleters = deleterIds.length
      ? await tx.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, deleterIds))
      : [];
    const deleterNameById = new Map(deleters.map((u) => [u.id, u.name]));

    return { invRows, taskRows, empRows, binRows, leadRows, deleterNameById, invTotal };
  });

  const deleterName = (id: string | null | undefined) => (id && deleterNameById.get(id)) || "—";

  const isEmpty = invRows.length === 0 && taskRows.length === 0 && empRows.length === 0 && binRows.length === 0 && leadRows.length === 0;

  // Precompute serializable rows + column specs for the reusable TrashTable
  // (Server Component can't pass render functions across the RSC boundary).
  const invTrashRows = invRows.map((r) => {
    const deletedAt = r.deletedAt ? new Date(r.deletedAt as any) : null;
    const daysLeft = deletedAt
      ? Math.max(0, retention - Math.floor((Date.now() - deletedAt.getTime()) / DAY_MS))
      : retention;
    return {
      id: r.id,
      label: r.name,
      name: r.name,
      contact: r.email || r.phone || "—",
      pan: r.pan || "—",
      aum: seesAmounts(session) && r.aum ? formatINR(Math.round(Number(r.aum))) : "—",
      deletedByName: deleterName(r.deletedBy),
      deletedText: deletedAt ? formatDate(deletedAt) : "—",
      expiryText: `in ${daysLeft} day${daysLeft === 1 ? "" : "s"}`,
      expiryTone: daysLeft <= 3 ? "rose" : "amber",
    };
  });
  const invCols: TrashColumn[] = [
    { header: "Client", field: "name", kind: "primary", subField: "contact" },
    { header: "PAN", field: "pan", mono: true },
    { header: "AUM", field: "aum", align: "right" },
    { header: "Deleted by", field: "deletedByName" },
    { header: "Deleted at", field: "deletedText" },
    { header: "Auto-deletes", field: "expiryText", kind: "chip", toneField: "expiryTone" },
  ];

  const taskTrashRows = taskRows.map((r) => ({
    id: r.id,
    label: r.title,
    title: r.title,
    type: String(r.type).replace(/_/g, " "),
    status: String(r.status).replace(/_/g, " "),
    deletedByName: deleterName(r.deletedBy),
    deletedText: r.deletedAt ? formatDate(new Date(r.deletedAt as any)) : "—",
  }));
  const taskCols: TrashColumn[] = [
    { header: "Task", field: "title", kind: "primary", truncate: true },
    { header: "Type", field: "type" },
    { header: "Status", field: "status" },
    { header: "Deleted by", field: "deletedByName" },
    { header: "Deleted at", field: "deletedText" },
  ];

  const empTrashRows = empRows.map((r) => ({
    id: r.id,
    label: r.name,
    name: r.name,
    email: r.email || "",
    department: r.department ? String(r.department).replace(/_/g, " ") : "",
    roles: (r.roles ?? []).map((role: string) => ROLE_LABELS[role] ?? role).join(", "),
    deletedByName: deleterName(r.deletedBy),
    deletedText: r.deletedAt ? formatDate(new Date(r.deletedAt as any)) : "",
  }));
  const empCols: TrashColumn[] = [
    { header: "Employee", field: "name", kind: "primary", subField: "email" },
    { header: "Department", field: "department" },
    { header: "Roles", field: "roles" },
    { header: "Deleted by", field: "deletedByName" },
    { header: "Deleted at", field: "deletedText" },
  ];

  const binCols = (header: string): TrashColumn[] => [
    { header, field: "label", kind: "primary", subField: "detail" },
    { header: "Deleted by", field: "deletedByName" },
    { header: "Deleted at", field: "deletedText" },
    { header: "Auto-deletes", field: "expiryText" },
  ];
  const binOf = (kind: "policy" | "claim" | "rfq") => binRows.filter((r) => r.kind === kind).map((r) => {
    const left = Math.max(0, BIN_DAYS - Math.floor((Date.now() - r.deletedAt.getTime()) / DAY_MS));
    return { id: r.id, label: r.label, detail: r.detail, deletedByName: deleterName(r.deletedBy), deletedText: formatDate(r.deletedAt), expiryText: `in ${left} day${left === 1 ? "" : "s"}` };
  });
  const binSections = [
    { title: "Policies", item: "policy", rows: binOf("policy"), icon: <ShieldCheck className="size-4 text-muted-foreground" /> },
    { title: "Claims", item: "claim", rows: binOf("claim"), icon: <ShieldAlert className="size-4 text-muted-foreground" /> },
    { title: "RFQs", item: "RFQ", rows: binOf("rfq"), icon: <FileQuestion className="size-4 text-muted-foreground" /> },
  ].filter((s) => s.rows.length > 0);
  const leadTrashRows = leadRows.map((r) => ({ id: r.id, label: r.name, phone: r.phone ?? "", deletedByName: r.deletedBy ?? "—", deletedText: r.deletedAt ? formatDate(new Date(r.deletedAt)) : "—" }));

  return (
    <div className="space-y-5">
      <PageHeaderCard title={<><Trash2 className="size-5 text-muted-foreground" /> Trash</>} subtitle={<>Clients are removed for good {retention} days after deletion.</>} />

      {isEmpty ? (
        <div className="card-surface flex flex-col items-center justify-center gap-2 py-16 text-center">
          <Trash2 className="size-10 text-muted-foreground/30" />
          <div className="text-sm font-medium">Trash is empty</div>
          <div className="text-xs text-muted-foreground">Deleted clients, tasks, and employees will appear here.</div>
        </div>
      ) : (
        <div className="space-y-3">
          {/* ── Clients ─────────────────────────────────────────────────── */}
          {canInvestors && invTrashRows.length > 0 && (
            <TrashTable
              title="Clients"
              count={invTotal}
              icon={<Users className="size-4 text-muted-foreground" />}
              rows={invTrashRows}
              columns={invCols}
              restoreTemplate="/api/investors/{id}/restore"
              purgeTemplate="/api/investors/{id}?purge=1"
              itemLabel="client"
              // One set-based request per batch instead of one request per
              // client; "empty the bin" works off the server-side scope, so it
              // is not limited to the rows rendered above.
              bulkPurgeUrl="/api/investors/bulk"
              totalCount={invTotal}
            />
          )}

          {/* ── Tasks ───────────────────────────────────────────────────── */}
          {canTasks && taskTrashRows.length > 0 && (
            <TrashTable
              title="Tasks"
              count={taskTrashRows.length}
              icon={<ListChecks className="size-4 text-muted-foreground" />}
              rows={taskTrashRows}
              columns={taskCols}
              restoreTemplate="/api/tasks/{id}/restore"
              purgeTemplate="/api/tasks/{id}?permanent=1"
              itemLabel="task"
            />
          )}

          {/* ── Leads, policies, claims, RFQs (insuranceBin) ────────────── */}
          {leadTrashRows.length > 0 && (
            <TrashTable
              title="Leads" count={leadTrashRows.length} icon={<UserPlus className="size-4 text-muted-foreground" />} rows={leadTrashRows} itemLabel="lead"
              columns={[{ header: "Lead", field: "label", kind: "primary", subField: "phone" }, { header: "Deleted by", field: "deletedByName" }, { header: "Deleted at", field: "deletedText" }]}
              restoreTemplate="/api/leads/{id}/restore"
            />
          )}
          {binSections.map((s) => (
            <TrashTable
              key={s.title} title={s.title} count={s.rows.length} icon={s.icon} rows={s.rows} columns={binCols(s.title.replace(/ies$/, "y").replace(/s$/, ""))}
              restoreTemplate="/api/insurance/bin/{id}/restore" purgeTemplate="/api/insurance/bin/{id}" itemLabel={s.item}
            />
          ))}

          {/* ── Employees ───────────────────────────────────────────────── */}
          {canEmployees && empTrashRows.length > 0 && (
            <TrashTable
              title="Employees"
              count={empTrashRows.length}
              icon={<UserCog className="size-4 text-muted-foreground" />}
              rows={empTrashRows}
              columns={empCols}
              restoreTemplate="/api/employees/{id}/restore"
              purgeTemplate="/api/employees/{id}?purge=1"
              itemLabel="employee"
              purgeButtonLabel="Remove"
              purgeTitle="Remove permanently?"
              purgeMessage="This offboards the employee for good — their clients are redistributed and they lose all access. Their record is kept for audit/history but leaves Trash. This can't be undone here."
              purgeCta="Remove permanently"
            />
          )}
        </div>
      )}

      <p className="flex items-start gap-2 text-xs text-muted-foreground">
        <Info className="size-3.5 mt-0.5 shrink-0" />
        Permanent deletion is irreversible. Until then, nothing is lost — restoring brings the item back
        exactly as it was.
      </p>
    </div>
  );
}
