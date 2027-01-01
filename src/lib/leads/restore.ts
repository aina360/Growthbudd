/**
 * Leads in Trash. A deleted lead keeps its row with lost_reason '__deleted__';
 * the stage it stood at is in the audit trail (lead.delete, or lead.bulk_delete
 * for the whole selection). A lead removed by a merge is not listed: its
 * enquiry lives on in the lead that was kept.
 */

import { and, eq, sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { eventsOutbox, leads } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth/session";
import { DELETED_LEAD, leadScopeSql, loadEditableLead } from "./access";

export { DELETED_LEAD };

export type DeletedLead = { id: string; name: string; phone: string | null; deletedAt: string | null; deletedBy: string | null };

const DELETED = sql`l.lost_reason = ${DELETED_LEAD} AND NOT EXISTS (SELECT 1 FROM audit_log m WHERE m.tenant_id = l.tenant_id AND m.entity_type = 'lead' AND m.entity_id = l.id AND m.action = 'lead.merge')`;

export async function deletedLeads(tx: Tx, s: SessionUser, limit: number): Promise<DeletedLead[]> {
  const rows = (await tx.execute(sql`
    SELECT l.id, l.name, l.phone, l.lost_at::text AS deleted_at,
           (SELECT u.name FROM audit_log a JOIN users u ON u.id = a.actor_user_id WHERE a.tenant_id = l.tenant_id AND a.entity_type = 'lead' AND a.entity_id = l.id AND a.action = 'lead.delete' ORDER BY a.at DESC LIMIT 1) AS deleted_by
      FROM leads l WHERE l.tenant_id = ${s.tenantId}::uuid AND ${DELETED} AND ${leadScopeSql(s, "l")}
     ORDER BY l.lost_at DESC NULLS LAST LIMIT ${limit}::int`)).rows as Array<Record<string, string | null>>;
  return rows.map((r) => ({ id: r.id!, name: r.name!, phone: r.phone, deletedAt: r.deleted_at, deletedBy: r.deleted_by }));
}

/** Back in the lists at the stage it was deleted from; a new lead when nobody wrote that down. */
export async function restoreLead(tx: Tx, s: SessionUser, id: string): Promise<void> {
  const lead = await loadEditableLead(tx, s, id, { deleted: true });
  const [open] = (await tx.execute(sql`SELECT 1 FROM leads l WHERE l.id = ${id}::uuid AND l.tenant_id = ${s.tenantId}::uuid AND ${DELETED}`)).rows;
  if (!open) throw Object.assign(new Error("This lead is not in Trash."), { status: 404 });
  const [was] = (await tx.execute(sql`
    SELECT COALESCE(before->>'stage', before->'stages'->>${id}::text) AS stage FROM audit_log
     WHERE tenant_id = ${s.tenantId}::uuid AND entity_type = 'lead'
       AND ((action = 'lead.delete' AND entity_id = ${id}::uuid) OR (action = 'lead.bulk_delete' AND after->'ids' ? ${id}::text))
     ORDER BY at DESC LIMIT 1`)).rows as Array<{ stage: string | null }>;
  const stage = (was?.stage ?? "new") as typeof lead.stage;
  await tx.update(leads).set({ stage, stageChangedAt: new Date(), lostReason: null, lostAt: null, updatedAt: new Date() }).where(and(eq(leads.id, id), eq(leads.tenantId, s.tenantId)));
  await tx.insert(eventsOutbox).values({ tenantId: s.tenantId, kind: "lead.restored", entityType: "lead", entityId: id, meta: { userId: s.userId } } as never);
  await recordAudit(tx, { tenantId: s.tenantId, actorUserId: s.userId, action: "lead.restore", entityType: "lead", entityId: id, after: { name: lead.name, stage } });
}
