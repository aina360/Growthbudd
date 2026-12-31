/** Builds and posts a firm's daily business message (core.ts has the words and the rules). */
import { sql } from "drizzle-orm";
import { withSystem, withTenant } from "@/db/client";
import { loadTenantLicense } from "@/lib/auth/license";
import { getDayMfBusiness } from "@/lib/metrics/entries";
import { indiaDay } from "@/lib/tasks/daily-report/core";
import { safeWorkflowHttp } from "@/lib/workflow/safe-http";
import { DAILY_BUSINESS_FLAG, dayBusiness, isDue, webhookBody, type DayBusiness } from "./core";
import { loadDailyMessage, saveDailyMessage } from "./store";

export async function dailyMessageOn(tenantId: string): Promise<boolean> {
  const license = await loadTenantLicense(tenantId);
  return license.featureFlags?.[DAILY_BUSINESS_FLAG] === true && !license.isRestricted;
}

export function buildDay(tenantId: string, day: string): Promise<DayBusiness> {
  return withTenant(tenantId, async (tx) => dayBusiness(day, await getDayMfBusiness(tx, tenantId, day)));
}

/** Post it. The reason comes back in words, never with the address in it. */
export async function postDay(url: string, b: DayBusiness): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const r = await safeWorkflowHttp(url, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(webhookBody(url, b)), timeoutMs: 20_000,
    });
    if (r.status >= 200 && r.status < 300) return { ok: true };
    return { ok: false, error: `The address answered with error ${r.status}` };
  } catch (err) {
    const m = (err as Error).message ?? "";
    return { ok: false, error: /private|not allowed|reserved/i.test(m) ? "That address cannot be used" : "The address did not answer" };
  }
}

export type SendOutcome = "sent" | "not_due" | "off" | "failed";

/**
 * Today's message, if it is due. The day is taken before the send, so two
 * workers never both send it, and given back if the send fails.
 */
export async function sendDueMessage(tenantId: string, now: Date = new Date()): Promise<SendOutcome> {
  if (!(await dailyMessageOn(tenantId))) return "off";
  const day = indiaDay(now);
  const taken = await withTenant(tenantId, async (tx) => {
    const c = await loadDailyMessage(tx, tenantId, true);
    if (!c || !isDue(c, now)) return null;
    await saveDailyMessage(tx, tenantId, { ...c, doneFor: day });
    return c;
  });
  if (!taken) return "not_due";

  let result: Awaited<ReturnType<typeof postDay>>;
  try {
    result = await postDay(taken.url, await buildDay(tenantId, day));
  } catch (err) {
    console.error(`[daily-business] could not build the message of ${tenantId}:`, (err as Error).message);
    result = { ok: false, error: "The message could not be made" };
  }
  await withTenant(tenantId, async (tx) => {
    const c = await loadDailyMessage(tx, tenantId, true);
    if (!c) return;
    if (result.ok) return saveDailyMessage(tx, tenantId, { ...c, failed: null });
    const tries = (taken.failed?.day === day ? taken.failed.tries : 0) + 1;
    await saveDailyMessage(tx, tenantId, { ...c, doneFor: taken.doneFor ?? null, failed: { day, tries, error: result.error } });
  });
  return result.ok ? "sent" : "failed";
}

/** Firms that have set an address. The switch itself is checked at each send. */
export async function firmsWithDailyMessage(): Promise<string[]> {
  const r = await withSystem((tx) => tx.execute(sql`
    SELECT tenant_id::text AS id FROM tenant_integrations WHERE provider = 'daily_business_message' AND user_id IS NULL AND is_active
  `));
  return (r.rows as Array<{ id: string }>).map((x) => x.id);
}
