/**
 * Phone alerts — hands new bell notifications to the phones of the people they
 * are for, every 20 seconds (it was every five minutes, inside the task scan).
 * Only firms with a signed-in phone are looked at. Team chat does not wait for
 * this: a message goes as it is sent (lib/chat/phone.ts).
 */

import { sql } from "drizzle-orm";
import { withSystem } from "@/db/client";
import { deliverMobileAlerts } from "@/lib/notifications/mobile";

export async function runPhoneAlerts(): Promise<number> {
  const tenants = await withSystem(async (tx) =>
    (await tx.execute(sql`
      SELECT t.id FROM tenants t
      WHERE t.status IN ('active', 'trial') AND EXISTS (SELECT 1 FROM devices d WHERE d.tenant_id = t.id AND d.disabled_at IS NULL)`)).rows as Array<{ id: string }>);
  let told = 0;
  for (const t of tenants) {
    try {
      told += await deliverMobileAlerts(t.id);
    } catch (err) {
      console.error(`[phone-alerts] failed for tenant ${t.id}:`, (err as Error).message);
    }
  }
  return told;
}

export function startPhoneAlertsWorker() {
  const interval = Number(process.env.PHONE_ALERTS_INTERVAL_MS ?? 20_000);
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await runPhoneAlerts();
    } catch (err) {
      console.error("[phone-alerts] tick failed:", (err as Error).message);
    } finally {
      running = false;
    }
  };
  const handle = setInterval(tick, interval);
  handle.unref?.();
  console.log(`[phone-alerts] started (interval=${interval}ms)`);
  return () => clearInterval(handle);
}
