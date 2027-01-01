/** Posts a firm's daily messages (MF business, birthdays) to its Microsoft Teams at the times it chose (lib/business/daily-message). */

import { dailyMessagesSetUp, sendDueMessage } from "@/lib/business/daily-message/send";
import { captureError } from "@/lib/observability/capture";

export function startDailyBusinessMessageWorker(): () => void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      for (const { tenantId, kind } of await dailyMessagesSetUp()) {
        try {
          const outcome = await sendDueMessage(tenantId, kind);
          if (outcome === "sent" || outcome === "failed") console.log(`[daily-message] ${kind} ${outcome} ${tenantId}`);
        } catch (err) {
          captureError("[daily-message] firm failed", err, { tenantId, kind });
        }
      }
    } catch (err) {
      captureError("[daily-message] tick failed", err);
    } finally {
      running = false;
    }
  };
  const interval = setInterval(tick, 2 * 60 * 1000);
  interval.unref?.();
  void tick();
  console.log("[daily-message] armed — each firm's own time, IST");
  return () => clearInterval(interval);
}
