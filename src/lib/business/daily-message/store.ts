/** Where each of a firm's daily messages goes, encrypted: a webhook address lets anyone holding it post. */
import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { decrypt, encrypt } from "@/lib/crypto";
import { DAILY_MESSAGES, type DailyKind, type DailyMessageConfig } from "./core";

/** `lock` holds the row until the transaction ends, so two workers cannot both take a day. */
export async function loadDailyMessage(tx: Tx, tenantId: string, kind: DailyKind, lock = false): Promise<DailyMessageConfig | null> {
  const r = await tx.execute(sql`
    SELECT encrypted_config AS c FROM tenant_integrations
     WHERE tenant_id = ${tenantId}::uuid AND provider = ${DAILY_MESSAGES[kind].provider} AND user_id IS NULL
     ${lock ? sql`FOR UPDATE` : sql``}
  `);
  const c = (r.rows[0] as { c: string } | undefined)?.c;
  if (!c) return null;
  try {
    return JSON.parse(decrypt(c)) as DailyMessageConfig;
  } catch (err) {
    console.error(`[daily-message] cannot read the settings of ${tenantId}:`, (err as Error).message);
    return null;
  }
}

export async function saveDailyMessage(tx: Tx, tenantId: string, kind: DailyKind, cfg: DailyMessageConfig): Promise<void> {
  const c = encrypt(JSON.stringify(cfg));
  await tx.execute(sql`
    INSERT INTO tenant_integrations (tenant_id, provider, encrypted_config, is_active)
    VALUES (${tenantId}::uuid, ${DAILY_MESSAGES[kind].provider}, ${c}, true)
    ON CONFLICT (tenant_id, provider) WHERE user_id IS NULL
    DO UPDATE SET encrypted_config = EXCLUDED.encrypted_config, is_active = true, updated_at = now()
  `);
}

export async function removeDailyMessage(tx: Tx, tenantId: string, kind: DailyKind): Promise<void> {
  await tx.execute(sql`
    DELETE FROM tenant_integrations WHERE tenant_id = ${tenantId}::uuid AND provider = ${DAILY_MESSAGES[kind].provider} AND user_id IS NULL
  `);
}
