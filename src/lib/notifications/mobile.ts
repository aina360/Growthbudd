import { sql } from "drizzle-orm";
import { withTenant, type Tx } from "@/db/client";
import { formatDate } from "@/lib/format";
import { DEFAULT_REMINDER, REMINDER_LATE_MINUTES, START_LATE_MINUTES, reminderText } from "@/lib/review-meetings/reminders";
import { createNotification } from "./create";
import { sendPush } from "@/lib/push/expo";
import { boundUuidArray } from "@/lib/sql/bound-array";

/**
 * A meeting's reminders (lib/review-meetings/reminders), each once per meeting time,
 * including reschedules. No client messages. When two moments have passed since the last
 * scan only the nearer one is sent, and one that passed long ago is not sent late.
 */
export async function createMeetingReminders(tenantId: string) {
  return withTenant(tenantId, async tx => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${tenantId}:mobile-meeting-reminders`}, 0))`);
    const meetings = (await tx.execute(sql`SELECT m.id, u.id AS user_id, r.minutes, m.meeting_date::text AS scheduled_at, m.meeting_date AS starts_at
      FROM review_meetings m
      CROSS JOIN LATERAL (SELECT min(x)::int AS minutes FROM unnest(COALESCE(m.reminder_minutes, ARRAY[${DEFAULT_REMINDER}::int])) x
                           WHERE m.meeting_date - x * interval '1 minute' <= now()) r
      CROSS JOIN LATERAL (
        SELECT m.rm_id::text AS user_id
        UNION
        SELECT a->>'refId' FROM jsonb_array_elements(CASE WHEN m.remind_attendees AND jsonb_typeof(m.attendees) = 'array' THEN m.attendees ELSE '[]'::jsonb END) a
         WHERE a->>'kind' = 'user') p
      JOIN users u ON u.id::text = p.user_id AND u.tenant_id = m.tenant_id
      WHERE m.tenant_id = ${tenantId}::uuid AND u.status = 'active'
        AND m.status IN ('scheduled','confirmed') AND r.minutes IS NOT NULL
        AND m.meeting_date > now() - ${START_LATE_MINUTES}::int * interval '1 minute' AND m.meeting_date <= now() + interval '8 days'
        AND (r.minutes = 0 OR m.meeting_date > now())
        AND now() - (m.meeting_date - r.minutes * interval '1 minute') <= ${REMINDER_LATE_MINUTES}::int * interval '1 minute'
        AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.tenant_id = m.tenant_id
          AND n.kind = 'meeting.reminder' AND n.user_id = u.id
          AND n.meta->>'meetingId' = m.id::text AND n.meta->>'scheduledAt' = m.meeting_date::text
          AND COALESCE(n.meta->>'minutes', ${String(DEFAULT_REMINDER)}) = r.minutes::text)
      ORDER BY m.meeting_date LIMIT 100`)).rows;
    for (const m of meetings) await createNotification(tx, {
      tenantId, userId: String(m.user_id), kind: "meeting.reminder",
      ...reminderText(Number(m.minutes), `${formatDate(m.starts_at as string, "weekday")}, ${formatDate(m.starts_at as string, "time")}`),
      linkUrl: `/dashboard/review-meetings/${m.id}`,
      meta: { meetingId: String(m.id), scheduledAt: String(m.scheduled_at), minutes: Number(m.minutes) },
    });
    return meetings.length;
  });
}

type Pending = { id: string; user_id: string; kind: string; title: string; body: string | null; link_url: string | null };

/** More than this many at once for one person become one line, not a string of buzzes. */
const MAX_SINGLE = 3;
/** Their time was chosen by a person, so they sound at any hour. */
const TIMED = new Set(["task.reminder", "meeting.reminder"]);

/** 10 pm to 7 am, India: what the night's jobs raise is shown, without a sound. Pure. */
export function isNight(at: Date): boolean {
  const hour = new Date(at.getTime() + 330 * 60_000).getUTCHours();
  return hour >= 22 || hour < 7;
}

/**
 * Every bell notification goes to the phone too, whatever its kind and wherever
 * it was raised (the firm's ask of 2027-01-01; before, a list of twelve kinds).
 * Staff only. Claim before sending: a worker retry must not double-send.
 * Delivery is best-effort/at-most-once. A crash after claim may miss the push;
 * the durable in-app notification remains available. Nothing older than an hour:
 * no catch-up flood after an outage or on a phone that has just signed in.
 */
export async function deliverMobileAlerts(tenantId: string, now = new Date()): Promise<number> {
  const pending = await withTenant(tenantId, async tx => {
    const rows = (await tx.execute(sql`SELECT n.id, n.user_id, n.kind, n.title, n.body, n.link_url
      FROM (SELECT DISTINCT user_id FROM devices WHERE tenant_id = ${tenantId}::uuid AND disabled_at IS NULL) d
      JOIN users u ON u.id = d.user_id AND u.tenant_id = ${tenantId}::uuid AND u.status = 'active'
      JOIN notifications n ON n.user_id = u.id AND n.tenant_id = ${tenantId}::uuid
      WHERE n.read_at IS NULL AND n.archived_at IS NULL AND n.created_at > now() - interval '1 hour'
        AND COALESCE(n.meta->'mobilePush'->>'status', 'pending') = 'pending'
      ORDER BY n.created_at LIMIT 500 FOR UPDATE OF n SKIP LOCKED`)).rows as Pending[];
    if (rows.length) await stamp(tx, tenantId, rows, { status: "claimed" });
    return rows;
  });
  const byUser = new Map<string, Pending[]>();
  for (const row of pending) byUser.set(row.user_id, [...(byUser.get(row.user_id) ?? []), row]);
  for (const [userId, rows] of byUser) {
    for (const group of rows.length > MAX_SINGLE ? [rows] : rows.map((r) => [r])) {
      const last = group[group.length - 1];
      const many = group.length > 1;
      try {
        const result = await sendPush(tenantId, [userId], {
          title: many ? `${group.length} new notifications` : last.title,
          body: many ? `Latest: ${last.title}` : last.body ?? undefined,
          data: many ? { url: "/dashboard/notifications" } : { notificationId: last.id, ...(last.link_url ? { url: last.link_url } : {}) },
          quiet: isNight(now) && !group.some((r) => TIMED.has(r.kind)),
        });
        await withTenant(tenantId, (tx) => stamp(tx, tenantId, group, { status: result.sent ? "accepted" : "failed", ...result }));
      } catch (e) {
        // Leave claimed on an uncertain result; retrying can duplicate delivery.
        console.error("[mobile-alerts] delivery failed", last.id, (e as Error).message);
      }
    }
  }
  return pending.length;
}

async function stamp(tx: Tx, tenantId: string, rows: Pending[], state: Record<string, unknown>) {
  await tx.execute(sql`UPDATE notifications SET updated_at = now(),
    meta = (CASE WHEN jsonb_typeof(meta) = 'object' THEN meta ELSE '{}'::jsonb END) || ${JSON.stringify({ mobilePush: { ...state, at: new Date().toISOString() } })}::jsonb
    WHERE tenant_id = ${tenantId}::uuid AND id = ANY(${boundUuidArray(rows.map((r) => r.id))})`);
}
