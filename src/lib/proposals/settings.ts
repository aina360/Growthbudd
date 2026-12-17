/**
 * Load / save the firm's proposal rules (lib/proposals/settings-core.ts) in
 * dashboard_settings.settings.proposalSettings — beside the escalation ladder
 * and QA sampling, so no migration. SERVER-ONLY.
 */

import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import {
  DEFAULT_PROPOSAL_SETTINGS,
  PROPOSAL_SETTINGS_KEY,
  ProposalSettingsSchema,
  type ProposalSettings,
} from "./settings-core";

export * from "./settings-core";

export async function loadProposalSettings(tx: Tx, tenantId: string): Promise<ProposalSettings> {
  const row = (await tx.execute(sql`
    SELECT settings -> ${PROPOSAL_SETTINGS_KEY} AS s FROM dashboard_settings WHERE tenant_id = ${tenantId}::uuid
  `)).rows[0] as { s: unknown } | undefined;
  const parsed = ProposalSettingsSchema.safeParse(row?.s ?? {});
  return parsed.success ? parsed.data : DEFAULT_PROPOSAL_SETTINGS;
}

export async function saveProposalSettings(tx: Tx, tenantId: string, userId: string, next: ProposalSettings): Promise<ProposalSettings> {
  const value = ProposalSettingsSchema.parse(next);
  const json = JSON.stringify(value);
  await tx.execute(sql`
    INSERT INTO dashboard_settings (tenant_id, settings, updated_by, updated_at)
    VALUES (${tenantId}::uuid, jsonb_build_object(${PROPOSAL_SETTINGS_KEY}::text, ${json}::jsonb), ${userId}::uuid, now())
    ON CONFLICT (tenant_id) DO UPDATE
      SET settings = COALESCE(dashboard_settings.settings, '{}'::jsonb) || jsonb_build_object(${PROPOSAL_SETTINGS_KEY}::text, ${json}::jsonb),
          updated_by = EXCLUDED.updated_by, updated_at = now()
  `);
  return value;
}
