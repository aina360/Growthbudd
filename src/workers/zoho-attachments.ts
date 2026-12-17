/**
 * Zoho attachments worker — copies each firm's Zoho CRM attachments into Aina
 * while that firm's copy is running (lib/imports/zoho/attachments/engine.ts).
 * Part of the "zoho" worker group. A tick works ~45 s; ticks never overlap.
 */
import { runZohoAttachmentsOnce } from "@/lib/imports/zoho/attachments/engine";
import { captureError } from "@/lib/observability/capture";

export function startZohoAttachmentsWorker(): () => void {
  const interval = Number(process.env.ZOHO_ATTACHMENTS_INTERVAL_MS ?? 15_000);
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      for (const r of await runZohoAttachmentsOnce()) {
        if (r.calls || r.error) console.log(`[zoho-attachments] ${r.tenantId.slice(0, 8)} calls=${r.calls}${r.finished ? " finished" : ""}${r.error ? ` — ${r.error}` : ""}`);
      }
    } catch (err) {
      captureError("[zoho-attachments] tick failed", err);
    } finally {
      running = false;
    }
  };
  const t = setInterval(tick, interval);
  t.unref?.();
  console.log(`[zoho-attachments] worker started (every ${Math.round(interval / 1000)}s)`);
  return () => clearInterval(t);
}
