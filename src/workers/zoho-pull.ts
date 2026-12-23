/**
 * Zoho pull worker — reads each firm's Zoho CRM records into Aina's copy (zoho_records) while that
 * firm's pull is running (lib/imports/zoho/ff33/engine.ts). Read-only on Zoho. Part of the "zoho"
 * worker group. A tick works ~45 s; ticks never overlap.
 */
import { runZohoPullOnce } from "@/lib/imports/zoho/ff33/engine";
import { captureError } from "@/lib/observability/capture";

export function startZohoPullWorker(): () => void {
  const interval = Number(process.env.ZOHO_PULL_INTERVAL_MS ?? 5_000);
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      for (const r of await runZohoPullOnce()) {
        if (r.calls || r.error) console.log(`[zoho-pull] ${r.tenantId.slice(0, 8)} calls=${r.calls}${r.finished.length ? ` finished=${r.finished.join(",")}` : ""}${r.error ? ` — ${r.error}` : ""}`);
      }
    } catch (err) {
      captureError("[zoho-pull] tick failed", err);
    } finally {
      running = false;
    }
  };
  const t = setInterval(tick, interval);
  t.unref?.();
  console.log(`[zoho-pull] worker started (every ${Math.round(interval / 1000)}s)`);
  return () => clearInterval(t);
}
