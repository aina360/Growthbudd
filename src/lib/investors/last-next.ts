/**
 * "Last contact · Next" under the client's name (client page, Design B).
 *
 * Last contact is the latest real touch: a logged call, visit or message, a
 * completed meeting, an email or WhatsApp a person sent (or the client sent
 * in), else the stored last_contact_at. Automated sends (workflows,
 * campaigns) are not contact. Next is the earliest open meeting or open task
 * with a date; late tasks are counted on their own.
 */
import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { taskIsAbout } from "@/lib/dashboard/my/window";
import { familyMeetingOfSql } from "@/lib/review-meetings/family";

export type LastNext = {
  last: { kind: string; at: string } | null;
  next: { kind: "meeting" | "task"; title: string; at: string; href: string } | null;
  lateTasks: number;
};

const OPEN_MEETING = sql`('scheduled','confirmed','in_progress','rescheduled')`;

export async function loadLastNext(tx: Tx, tenantId: string, investorId: string): Promise<LastNext> {
  const t = sql`${tenantId}::uuid`;
  const i = sql`${investorId}::uuid`;
  const aboutClient = sql`(m.investor_id = ${i} OR m.attendees @> jsonb_build_array(jsonb_build_object('kind', 'client', 'refId', ${investorId}::text))
    OR ${familyMeetingOfSql(investorId)})`;

  const lastQ = tx.execute(sql`
    SELECT kind, at FROM (
      SELECT a.kind::text AS kind, a.occurred_at AS at, 0 AS pref
        FROM activities a
       WHERE a.tenant_id = ${t} AND a.subject_type = 'investor' AND a.subject_id = ${i}
         AND a.kind IN ('call','visit','whatsapp','email','sms') AND a.occurred_at <= now()
      UNION ALL
      SELECT 'meeting', m.meeting_date, 0
        FROM review_meetings m
       WHERE m.tenant_id = ${t} AND ${aboutClient} AND m.status = 'completed' AND m.meeting_date <= now()
      UNION ALL
      SELECT CASE WHEN c.direction = 'inbound' THEN 'in_' ELSE '' END || c.channel, COALESCE(c.sent_at, c.created_at), 0
        FROM communications c
       WHERE c.tenant_id = ${t} AND c.investor_id = ${i} AND c.channel IN ('email','whatsapp','sms')
         AND c.workflow_run_id IS NULL AND c.campaign_id IS NULL
         AND (c.direction = 'inbound' OR c.status IN ('sent','delivered','read','replied'))
      UNION ALL
      SELECT 'contact', v.last_contact_at, 1
        FROM investors v
       WHERE v.id = ${i} AND v.tenant_id = ${t} AND v.last_contact_at IS NOT NULL AND v.last_contact_at <= now()
    ) x
    WHERE at IS NOT NULL
    ORDER BY at DESC, pref ASC
    LIMIT 1`);

  const nextQ = tx.execute(sql`
    SELECT kind, title, at, id FROM (
      SELECT 'meeting' AS kind, COALESCE(NULLIF(btrim(m.subject), ''), initcap(replace(m.meeting_type, '_', ' ')), 'Meeting') AS title, m.meeting_date AS at, m.id
        FROM review_meetings m
       WHERE m.tenant_id = ${t} AND ${aboutClient} AND m.status IN ${OPEN_MEETING} AND m.meeting_date IS NOT NULL
      UNION ALL
      SELECT 'task', COALESCE(NULLIF(btrim(t.title), ''), 'Task'), t.due_at, t.id
        FROM tasks t
       WHERE t.tenant_id = ${t} AND t.deleted_at IS NULL AND ${taskIsAbout("t", i)}
         AND t.status NOT IN ('completed','cancelled') AND t.due_at IS NOT NULL AND t.due_at >= now()
    ) x
    ORDER BY at ASC
    LIMIT 1`);

  const lateQ = tx.execute(sql`
    SELECT count(*)::int AS n FROM tasks t
     WHERE t.tenant_id = ${t} AND t.deleted_at IS NULL AND ${taskIsAbout("t", i)}
       AND t.status NOT IN ('completed','cancelled') AND t.due_at IS NOT NULL AND t.due_at < now()`);

  const [l, n, late] = await Promise.all([lastQ, nextQ, lateQ]);
  const lr = l.rows[0] as { kind: string; at: Date | string } | undefined;
  const nr = n.rows[0] as { kind: "meeting" | "task"; title: string; at: Date | string; id: string } | undefined;
  const iso = (d: Date | string) => new Date(d).toISOString();
  return {
    last: lr ? { kind: lr.kind, at: iso(lr.at) } : null,
    next: nr
      ? {
          kind: nr.kind,
          title: nr.title,
          at: iso(nr.at),
          href: nr.kind === "meeting" ? `/dashboard/review-meetings/${nr.id}` : `/dashboard/tasks/${nr.id}`,
        }
      : null,
    lateTasks: Number((late.rows[0] as { n?: number } | undefined)?.n ?? 0),
  };
}

/** How the last touch reads: "Call", "WhatsApp from client", "Meeting". */
export function lastKindLabel(kind: string): string {
  const base: Record<string, string> = {
    call: "Call", visit: "Visit", meeting: "Meeting", email: "Email", whatsapp: "WhatsApp", sms: "SMS", contact: "Contact",
  };
  if (kind.startsWith("in_")) return `${base[kind.slice(3)] ?? "Message"} from client`;
  return base[kind] ?? "Contact";
}
