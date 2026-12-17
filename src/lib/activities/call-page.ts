/**
 * What the call pages (/dashboard/calls/new, /[id], /[id]/edit) load. Access
 * follows the client or lead: a call about someone the viewer cannot see is
 * simply not found, the same rule as the activities API.
 */

import { sql } from "drizzle-orm";
import type { SessionUser } from "@/lib/auth/session";
import { loadViewableInvestor } from "@/lib/investors/access";
import { loadViewableLead } from "@/lib/leads/access";
import { activityScopeSql } from "@/lib/activities/scope";
import type { CallSubject } from "@/components/activities/CallForm";

/** Now, on the picker's quarter-hour steps, in India time. */
export function nowPickerValue(): string {
  const d = new Date();
  d.setUTCMinutes(Math.floor(d.getUTCMinutes() / 15) * 15, 0, 0);
  return pickerValue(d);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Tx = any;

export async function loadCallSubject(
  tx: Tx,
  session: SessionUser,
  q: { investorId?: string | null; leadId?: string | null },
): Promise<CallSubject | null> {
  if (q.investorId) {
    const inv = await loadViewableInvestor(tx, session, q.investorId);
    return inv ? { type: "investor", id: inv.id, name: inv.name, phone: inv.phone ?? null, email: inv.email ?? null } : null;
  }
  if (q.leadId) {
    const lead = await loadViewableLead(tx, session, q.leadId).catch(() => null);
    return lead ? { type: "lead", id: lead.id, name: lead.name ?? "Lead", phone: lead.phone ?? null, email: lead.email ?? null } : null;
  }
  return null;
}

/** Active team members, for the call owner and follow-up pickers. */
export async function loadCallTeam(tx: Tx, tenantId: string, keep?: string | null): Promise<{ id: string; name: string }[]> {
  const r = await tx.execute(sql`
    SELECT id, name FROM users
     WHERE tenant_id = ${tenantId}::uuid AND deleted_at IS NULL
       AND (COALESCE(status, 'active') = 'active' OR id = ${keep ?? null}::uuid)
     ORDER BY name`);
  return (r.rows ?? []).map((x: { id: string; name: string | null }) => ({ id: x.id, name: x.name || "Team member" }));
}

export type CallRecord = {
  id: string;
  kind: string;
  direction: string | null;
  status: string | null;
  subject: string | null;
  notes: string | null;
  purpose: string | null;
  result: string | null;
  occurred_at: string;
  duration_sec: number | null;
  next_followup_at: string | null;
  subject_type: string;
  subject_id: string;
  subject_name: string | null;
  subject_phone: string | null;
  owner_user_id: string | null;
  owner_name: string | null;
  created_at: string;
  updated_at: string;
};

/** One call or visit the viewer may see; null when it is not one, or out of scope. */
export async function loadCall(tx: Tx, session: SessionUser, id: string): Promise<CallRecord | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const r = await tx.execute(sql`
    SELECT a.id, a.kind, a.direction, a.status, a.subject, a.notes, a.purpose, a.result,
           a.occurred_at, a.duration_sec, a.next_followup_at, a.subject_type, a.subject_id,
           a.subject_name, a.subject_phone, a.owner_user_id, u.name AS owner_name, a.created_at, a.updated_at
      FROM activities a
      LEFT JOIN users u ON u.id = a.owner_user_id
     WHERE a.tenant_id = ${session.tenantId}::uuid AND a.id = ${id}::uuid
       AND a.kind IN ('call', 'visit')
       AND ${await activityScopeSql(tx, session, "a")}
     LIMIT 1`);
  return (r.rows?.[0] as CallRecord | undefined) ?? null;
}

/** The picker's value (YYYY-MM-DDTHH:MM) for a stored time, in India time. */
export function pickerValue(at: string | Date | null): string {
  if (!at) return "";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(at));
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  return `${g("year")}-${g("month")}-${g("day")}T${g("hour")}:${g("minute")}`;
}
