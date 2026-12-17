/**
 * Emails yesterday's task report each morning (8 am India time) to the firms that have it
 * (lib/tasks/daily-report/morning.ts). A 15-minute tick, so a send that fails is tried again
 * until noon; a day is never sent twice.
 */

import { firmsWithDailyReport, sendMorningReport } from "@/lib/tasks/daily-report/morning";
import { indiaHour } from "@/lib/tasks/daily-report/core";
import { captureError } from "@/lib/observability/capture";

export function startDailyTaskReportWorker(): () => void {
  let running = false;

  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const hour = indiaHour();
      if (hour < 8 || hour >= 12) return;
      for (const tenantId of await firmsWithDailyReport()) {
        try {
          const outcome = await sendMorningReport(tenantId);
          if (outcome === "sent" || outcome === "failed") console.log(`[daily-task-report] ${outcome} ${tenantId}`);
        } catch (err) {
          captureError("[daily-task-report] firm failed", err, { tenantId });
        }
      }
    } catch (err) {
      captureError("[daily-task-report] tick failed", err);
    } finally {
      running = false;
    }
  };

  const interval = setInterval(tick, 15 * 60 * 1000);
  interval.unref?.();
  void tick();
  console.log("[daily-task-report] armed — 8 am IST");
  return () => clearInterval(interval);
}
