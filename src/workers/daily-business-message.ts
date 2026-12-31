/** Posts the day's MF business to the firm's Microsoft Teams at its chosen time (lib/business/daily-message). */

import { firmsWithDailyMessage, sendDueMessage } from "@/lib/business/daily-message/send";
import { captureError } from "@/lib/observability/capture";

export function startDailyBusinessMessageWorker(): () => void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      for (const tenantId of await firmsWithDailyMessage()) {
        try {
          const outcome = await sendDueMessage(tenantId);
          if (outcome === "sent" || outcome === "failed") console.log(`[daily-business] ${outcome} ${tenantId}`);
        } catch (err) {
          captureError("[daily-business] firm failed", err, { tenantId });
        }
      }
    } catch (err) {
      captureError("[daily-business] tick failed", err);
    } finally {
      running = false;
    }
  };
  const interval = setInterval(tick, 2 * 60 * 1000);
  interval.unref?.();
  void tick();
  console.log("[daily-business] armed — each firm's own time, IST");
  return () => clearInterval(interval);
}
