/**
 * Report scheduler — ticks every five minutes (so a report goes at the start of
 * its hour, and a restart cannot skip it), finds saved reports whose email schedule is
 * due this hour (daily / weekly-on-day / monthly-on-date / yearly-on-date),
 * renders + emails each to its recipients, and stamps last_sent_at so it fires
 * at most once per occurrence.
 *
 * The hour, weekday and date are INDIA time. They were the server clock's,
 * and production runs UTC — a report set for 9:00 arrived at 14:30. Cross-tenant scan via withSystem (same pattern as the other
 * schedulers); the per-report render is tenant-scoped inside deliverReport.
 */
import { sql } from "drizzle-orm";
import { withSystem } from "@/db/client";
import { savedReports } from "@/db/schema";
import { deliverReport } from "@/lib/reports/deliver";

/** Hour, weekday (0=Sun), day of month and month (1–12) in India right now. */
export function indiaClock(now: Date = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", hourCycle: "h23", day: "2-digit", month: "2-digit", weekday: "short" })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  const dow = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.weekday);
  return { hour: Number(parts.hour), dow, dom: Number(parts.day), month: Number(parts.month) };
}

export async function runReportScheduler(): Promise<{ due: number; delivered: number }> {
  const { hour, dow, dom, month } = indiaClock();

  const due = await withSystem(async (tx) =>
    tx
      .select()
      .from(savedReports)
      .where(sql`
        schedule IS NOT NULL
        AND (schedule->>'enabled')::boolean = true
        AND (schedule->>'hour')::int = ${hour}
        AND deleted_at IS NULL
        AND (jsonb_array_length(COALESCE(schedule->'emails', '[]'::jsonb)) > 0
             OR jsonb_array_length(COALESCE(schedule->'userIds', '[]'::jsonb)) > 0
             OR schedule->>'everyone' = 'true')
        AND (last_sent_at IS NULL
             OR last_sent_at < (date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'))
        AND (
          schedule->>'freq' = 'daily'
          OR (schedule->>'freq' = 'weekly'  AND (schedule->>'day')::int = ${dow})
          OR (schedule->>'freq' = 'monthly' AND (schedule->>'day')::int = ${dom})
          OR (schedule->>'freq' = 'yearly'  AND (schedule->>'day')::int = ${dom} AND (schedule->>'month')::int = ${month})
        )
      `)
  );

  let delivered = 0;
  for (const report of due) {
    // Claimed before sending: a tick that overlaps a long send sends nothing twice, and a broken
    // recipient does not make us retry all hour.
    const claimed = await withSystem(async (tx) => tx.execute(sql`
      UPDATE saved_reports SET last_sent_at = now()
       WHERE id = ${report.id}::uuid
         AND (last_sent_at IS NULL
              OR last_sent_at < (date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'))
      RETURNING id
    `));
    if (!claimed.rows.length) continue;
    try {
      const r = await deliverReport(report as any);
      delivered += r.sent;
      if (r.errors.length) console.error("[report-scheduler]", report.id, "partial:", r.errors);
    } catch (e: any) {
      console.error("[report-scheduler] deliver failed", report.id, e?.message ?? e);
    }
  }
  return { due: due.length, delivered };
}

export function startReportSchedulerWorker(): () => void {
  const tick = async () => {
    try {
      const r = await runReportScheduler();
      if (r.due) console.log(`[report-scheduler] ${r.delivered} delivered / ${r.due} due`);
    } catch (e: any) {
      console.error("[report-scheduler] tick failed", e?.message ?? e);
    }
  };
  const interval = setInterval(tick, 5 * 60 * 1000);
  interval.unref?.();
  void tick();
  console.log("[report-scheduler] armed — every 5 minutes");
  return () => clearInterval(interval);
}
