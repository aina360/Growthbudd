/** Builds and posts a firm's daily messages (core.ts has the words and the rules). */
import { sql } from "drizzle-orm";
import { withSystem, withTenant } from "@/db/client";
import { loadTenantLicense } from "@/lib/auth/license";
import { getDayMfBusiness } from "@/lib/metrics/entries";
import { indiaDay } from "@/lib/tasks/daily-report/core";
import { safeWorkflowHttp } from "@/lib/workflow/safe-http";
import { birthdayBody, birthdayText, DAILY_KINDS, DAILY_MESSAGES, dayBusiness, isDue, messageText, webhookBody, type DailyKind, type DayBusiness } from "./core";
import { loadDailyMessage, saveDailyMessage } from "./store";

export async function dailyMessageOn(tenantId: string, kind: DailyKind): Promise<boolean> {
  const license = await loadTenantLicense(tenantId);
  return license.featureFlags?.[DAILY_MESSAGES[kind].flag] === true && !license.isRestricted;
}

export function buildDay(tenantId: string, day: string): Promise<DayBusiness> {
  return withTenant(tenantId, async (tx) => dayBusiness(day, await getDayMfBusiness(tx, tenantId, day)));
}

/** Clients whose birthday it is: the header cake's rule (active, not merged, not in the Trash). */
export function buildBirthdays(tenantId: string, day: string): Promise<string[]> {
  return withTenant(tenantId, async (tx) => {
    const r = await tx.execute(sql`
      SELECT i.name FROM investors i
       WHERE i.tenant_id = ${tenantId}::uuid AND i.status = 'active' AND i.merged_into_id IS NULL AND i.deleted_at IS NULL
         AND i.dob IS NOT NULL AND to_char(i.dob, 'MM-DD') = ${day.slice(5)}
       ORDER BY upper(i.name), i.id
    `);
    return (r.rows as Array<{ name: string }>).map((x) => x.name.trim());
  });
}

/** The day's message: to read, and as the address takes it. */
export async function buildMessage(tenantId: string, kind: DailyKind, day: string): Promise<{ text: string; body: (url: string) => Record<string, unknown> }> {
  if (kind === "birthday") {
    const names = await buildBirthdays(tenantId, day);
    return { text: birthdayText(names), body: (url) => birthdayBody(url, day, names) };
  }
  const b = await buildDay(tenantId, day);
  return { text: messageText(b), body: (url) => webhookBody(url, b) };
}

/** Post it. The reason comes back in words, never with the address in it. */
export async function postMessage(url: string, body: Record<string, unknown>): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const r = await safeWorkflowHttp(url, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), timeoutMs: 20_000,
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
export async function sendDueMessage(tenantId: string, kind: DailyKind, now: Date = new Date()): Promise<SendOutcome> {
  if (!(await dailyMessageOn(tenantId, kind))) return "off";
  const day = indiaDay(now);
  const taken = await withTenant(tenantId, async (tx) => {
    const c = await loadDailyMessage(tx, tenantId, kind, true);
    if (!c || !isDue(c, now)) return null;
    await saveDailyMessage(tx, tenantId, kind, { ...c, doneFor: day });
    return c;
  });
  if (!taken) return "not_due";

  let result: Awaited<ReturnType<typeof postMessage>>;
  try {
    result = await postMessage(taken.url, (await buildMessage(tenantId, kind, day)).body(taken.url));
  } catch (err) {
    console.error(`[daily-message] could not build the ${kind} message of ${tenantId}:`, (err as Error).message);
    result = { ok: false, error: "The message could not be made" };
  }
  await withTenant(tenantId, async (tx) => {
    const c = await loadDailyMessage(tx, tenantId, kind, true);
    if (!c) return;
    if (result.ok) return saveDailyMessage(tx, tenantId, kind, { ...c, failed: null });
    const tries = (taken.failed?.day === day ? taken.failed.tries : 0) + 1;
    await saveDailyMessage(tx, tenantId, kind, { ...c, doneFor: taken.doneFor ?? null, failed: { day, tries, error: result.error } });
  });
  return result.ok ? "sent" : "failed";
}

/** The messages firms have set an address for. The switch itself is checked at each send. */
export async function dailyMessagesSetUp(): Promise<Array<{ tenantId: string; kind: DailyKind }>> {
  const r = await withSystem((tx) => tx.execute(sql`
    SELECT tenant_id::text AS id, provider FROM tenant_integrations
     WHERE provider IN ('daily_business_message', 'daily_birthday_message') AND user_id IS NULL AND is_active
  `));
  return (r.rows as Array<{ id: string; provider: string }>).flatMap((x) => {
    const kind = DAILY_KINDS.find((k) => DAILY_MESSAGES[k].provider === x.provider);
    return kind ? [{ tenantId: x.id, kind }] : [];
  });
}
