/**
 * Zoho preview / load worker (2026-12-23): runs the jobs the Import screen queues
 * (lib/imports/zoho/ff33/jobs.ts), one at a time, so a long preview or load never holds an HTTP
 * request open. Part of the "zoho" worker group.
 */
import { runNextLoadJob } from "@/lib/imports/zoho/ff33/jobs";
import { captureError } from "@/lib/observability/capture";

export function startZohoLoadWorker(): () => void {
  const interval = Number(process.env.ZOHO_LOAD_INTERVAL_MS ?? 4_000);
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      // Drain: take the next job straight away while there is one.
      for (let r = await runNextLoadJob(); r; r = await runNextLoadJob()) console.log(`[zoho-load] ${r.module} ${r.state} (${r.id.slice(0, 8)})`);
    } catch (err) {
      captureError("[zoho-load] tick failed", err);
    } finally {
      running = false;
    }
  };
  const t = setInterval(tick, interval);
  t.unref?.();
  console.log(`[zoho-load] worker started (every ${Math.round(interval / 1000)}s)`);
  return () => clearInterval(t);
}
