/**
 * The write-back's per-firm settings, kept in zoho_sync_state.writeback (0337).
 *
 *   enabled   the switch (Settings → Integrations → Zoho, "Send Aina's entries to Zoho")
 *   since     the switch-on moment: a record MADE in Aina after it is created in
 *             Zoho; an older one is only ever updated, and only when its Zoho
 *             record is known (it came from Zoho) — so nothing entered in both
 *             places during the double-entry days is created twice
 *   modules   which areas are sent (all on by default)
 *   cursors   per module, "<updatedAt ISO>|<row id>" of the last row looked at
 *
 * The firm also needs the "zohoWriteBack" feature flag (Aina Admin), so no
 * other firm's Zoho connection ever runs this.
 */
import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { loadTenantLicense } from "@/lib/auth/license";

export const WRITEBACK_FLAG = "zohoWriteBack";

export const WB_MODULES = ["contacts", "leads", "meetings", "tasks", "calls", "business", "sip_rejections", "risk_profiles", "brokerage"] as const;
export type WbModule = (typeof WB_MODULES)[number];

export const WB_MODULE_LABEL: Record<WbModule, { aina: string; zoho: string }> = {
  contacts: { aina: "Clients", zoho: "Contacts" },
  leads: { aina: "Leads", zoho: "Leads" },
  meetings: { aina: "Meetings", zoho: "Meetings" },
  tasks: { aina: "Tasks you create", zoho: "Task Tracker" },
  calls: { aina: "Calls logged", zoho: "Calls" },
  business: { aina: "Business entries", zoho: "MF Transaction" },
  sip_rejections: { aina: "SIP rejections", zoho: "SIP Reject" },
  risk_profiles: { aina: "Risk profiles", zoho: "Risk Profiles" },
  brokerage: { aina: "Equity brokerage days", zoho: "Equity" },
};

export type WritebackConfig = {
  enabled: boolean;
  since: string | null;
  modules: Partial<Record<WbModule, boolean>>;
  cursors: Record<string, string>;
  enabledBy?: string | null;
  lastRunAt?: string | null;
  lastRun?: { sent: number; failed: number; waiting: number; unchanged: number; error?: string } | null;
  usersCheckedAt?: string | null;
};

export function parseConfig(raw: unknown): WritebackConfig {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  return {
    enabled: o.enabled === true,
    since: typeof o.since === "string" ? o.since : null,
    modules: (o.modules && typeof o.modules === "object" ? o.modules : {}) as WritebackConfig["modules"],
    cursors: (o.cursors && typeof o.cursors === "object" ? o.cursors : {}) as Record<string, string>,
    enabledBy: o.enabledBy ?? null,
    lastRunAt: o.lastRunAt ?? null,
    lastRun: o.lastRun ?? null,
  };
}

export const moduleOn = (cfg: WritebackConfig, m: WbModule) => cfg.modules[m] !== false;

export async function writebackFlagOn(tenantId: string): Promise<boolean> {
  const license = await loadTenantLicense(tenantId);
  return license.featureFlags?.[WRITEBACK_FLAG] === true;
}

/** Make sure the firm has its zoho_sync_state row (the outbox cursor starts at the current end). */
async function ensureState(tx: Tx, tenantId: string): Promise<void> {
  await tx.execute(sql`
    INSERT INTO zoho_sync_state (tenant_id, last_outbox_id)
    SELECT ${tenantId}::uuid, COALESCE((SELECT MAX(id) FROM events_outbox WHERE tenant_id = ${tenantId}::uuid), 0)
    ON CONFLICT (tenant_id) DO NOTHING
  `);
}

export async function loadConfig(tx: Tx, tenantId: string): Promise<WritebackConfig> {
  const r = await tx.execute(sql`SELECT writeback FROM zoho_sync_state WHERE tenant_id = ${tenantId}::uuid`);
  return parseConfig((r.rows[0] as { writeback?: unknown } | undefined)?.writeback);
}

/** Merge keys into the stored settings (never replaces the whole blob, so a running tick's cursors survive). */
export async function mergeConfig(tx: Tx, tenantId: string, patch: Record<string, unknown>): Promise<WritebackConfig> {
  await ensureState(tx, tenantId);
  const r = await tx.execute(sql`
    UPDATE zoho_sync_state SET writeback = writeback || ${JSON.stringify(patch)}::jsonb, updated_at = now()
     WHERE tenant_id = ${tenantId}::uuid
     RETURNING writeback
  `);
  return parseConfig((r.rows[0] as { writeback?: unknown } | undefined)?.writeback);
}

/**
 * Switch on: the start moment is now (or the date given), and every module's
 * cursor starts there — nothing older is swept across.
 */
export async function switchOn(tx: Tx, tenantId: string, userId: string, sinceIso?: string | null): Promise<WritebackConfig> {
  const current = await loadConfig(tx, tenantId);
  const since = sinceIso ?? current.since ?? new Date().toISOString();
  const keepCursors = current.since === since && Object.keys(current.cursors).length > 0;
  const cursors = keepCursors ? current.cursors : Object.fromEntries(WB_MODULES.map((m) => [m, `${since}|`]));
  // Remember each imported entry's Zoho number, so editing its notes does not lose the Zoho record.
  await tx.execute(sql`
    INSERT INTO zoho_sync_links (tenant_id, entity_type, entity_id, zoho_module, status, meta)
    SELECT e.tenant_id, 'wb_business', e.id::text, 'MF_Transaction', 'synced', jsonb_build_object('mft', split_part(e.notes, ' ', 2))
      FROM business_entries e WHERE e.tenant_id = ${tenantId}::uuid AND e.notes LIKE 'Zoho MFT%'
    ON CONFLICT (tenant_id, entity_type, entity_id) DO NOTHING
  `);
  return mergeConfig(tx, tenantId, { enabled: true, since, cursors, enabledBy: userId });
}

/** One tick at a time per firm: a 10-minute lease (a tick frees it when done) in the settings row. */
export async function claimLease(tx: Tx, tenantId: string): Promise<WritebackConfig | null> {
  const r = await tx.execute(sql`
    UPDATE zoho_sync_state
       SET writeback = jsonb_set(writeback, '{leaseUntil}', to_jsonb((now() + interval '10 minutes')::text))
     WHERE tenant_id = ${tenantId}::uuid
       AND COALESCE(writeback->>'enabled', 'false') = 'true'
       AND COALESCE(NULLIF(writeback->>'leaseUntil', '')::timestamptz, 'epoch'::timestamptz) < now()
     RETURNING writeback
  `);
  const row = r.rows[0] as { writeback: unknown } | undefined;
  return row ? parseConfig(row.writeback) : null;
}

export async function finishRun(
  tx: Tx,
  tenantId: string,
  cursors: Record<string, string>,
  summary: NonNullable<WritebackConfig["lastRun"]>
): Promise<void> {
  // Cursors merge key by key: a cursor reset made while the tick ran is not overwritten.
  await tx.execute(sql`
    UPDATE zoho_sync_state
       SET writeback = writeback
             || jsonb_build_object('leaseUntil', '', 'lastRunAt', now()::text, 'lastRun', ${JSON.stringify(summary)}::jsonb)
             || jsonb_build_object('cursors', COALESCE(writeback->'cursors', '{}'::jsonb) || ${JSON.stringify(cursors)}::jsonb),
           updated_at = now()
     WHERE tenant_id = ${tenantId}::uuid
  `);
}

/** Save one cursor at once, mid-tick. */
export async function saveCursor(tx: Tx, tenantId: string, key: string, value: string): Promise<void> {
  await tx.execute(sql`
    UPDATE zoho_sync_state
       SET writeback = jsonb_set(writeback, '{cursors}', COALESCE(writeback->'cursors', '{}'::jsonb) || jsonb_build_object(${key}::text, ${value}::text))
     WHERE tenant_id = ${tenantId}::uuid
  `);
}
