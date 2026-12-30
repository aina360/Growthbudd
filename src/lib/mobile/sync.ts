/**
 * Live sync for the mobile app (GET /api/mobile/sync, 2026-12-30: "a change made
 * in the CRM must show in the app at once, like Zoho's"). The app asks every few
 * seconds while it is open, and fetches again only what this says has changed.
 *
 *   marks     per kind of record, how many change-log rows the firm wrote in the
 *             last WINDOW_MINUTES and when the newest one was. The app compares
 *             them with the last answer: more rows, or a newer one, is a change.
 *             (Counted, not only dated: a long import commits rows whose time is
 *             when it STARTED, so the newest time alone would miss them.)
 *   settings  a stamp over everything the app's settings feed is made of — the
 *             firm's name and colours, plan, switches and module access, lists,
 *             custom fields, page sections — and this person's own roles,
 *             permissions and modules. A new stamp means /api/me and /api/mobile/config again.
 *
 * It must stay cheap: the firm's half is one query, answered from memory for
 * CACHE_MS however many phones the firm has open. It carries no record, id or
 * name, only which KIND of thing moved, so it needs no permission of its own.
 */

import { createHash } from "crypto";
import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";

export const WINDOW_MINUTES = 3;
export const CACHE_MS = 4_000;

export type SyncMarks = Record<string, { n: number; at: string }>;
export type FirmSync = { marks: SyncMarks; settings: string };

/** One firm's half: the change log's last minutes, and its settings' stamp. */
export async function loadFirmSync(tx: Tx, tenantId: string): Promise<FirmSync> {
  const rows = (await tx.execute(sql`
    SELECT entity_type, count(*)::int AS n, max(at) AS at
      FROM audit_log
     WHERE tenant_id = ${tenantId}::uuid
       AND at > now() - make_interval(mins => ${WINDOW_MINUTES}::int)
       AND entity_type IS NOT NULL
     GROUP BY entity_type`)).rows as Array<{ entity_type: string; n: number; at: string | Date }>;
  const marks: SyncMarks = {};
  for (const r of rows) marks[r.entity_type] = { n: Number(r.n), at: new Date(r.at).toISOString() };

  // The values themselves, not only their times: a switch turned on by a script
  // or a migration does not touch updated_at. count() beside max(): deleting a
  // list value leaves the newest time where it was.
  const [stamp] = (await tx.execute(sql`
    SELECT md5(concat_ws('|',
      (SELECT concat_ws('/', display_name, primary_color, secondary_color, text_color, hover_color, font_family, logo_url, logo_icon_url, logo_mark_url, updated_at)
         FROM tenants WHERE id = ${tenantId}::uuid),
      (SELECT concat_ws('/', s.status, s.package_key, s.license_end_at, s.trial_ends_at, s.modules_override, s.allowed_fields, s.allowed_nav,
                s.feature_flags_override, p.enabled_modules, p.enabled_features, p.feature_flags)
         FROM subscriptions s LEFT JOIN packages p ON p.id = s.package_id WHERE s.tenant_id = ${tenantId}::uuid LIMIT 1),
      (SELECT concat(count(*), '/', max(updated_at)) FROM master_values WHERE tenant_id = ${tenantId}::uuid),
      (SELECT concat(count(*), '/', max(updated_at)) FROM family_relationship_types WHERE tenant_id = ${tenantId}::uuid),
      (SELECT concat(count(*), '/', max(updated_at)) FROM custom_field_defs WHERE tenant_id = ${tenantId}::uuid),
      (SELECT concat(count(*), '/', max(updated_at)) FROM tenant_ui_layouts WHERE tenant_id = ${tenantId}::uuid),
      (SELECT concat_ws('/', enabled, menus, only_roles) FROM firm_menu_settings WHERE tenant_id = ${tenantId}::uuid LIMIT 1),
      (SELECT md5(value::text) FROM platform_settings WHERE key = 'modules')
    )) AS stamp`)).rows as Array<{ stamp: string | null }>;
  return { marks, settings: stamp?.stamp ?? "" };
}

/** This person's half: what the CRM lets them do. Never their name, photo or last sign-in. */
export async function loadPersonStamp(tx: Tx, tenantId: string, userId: string): Promise<string> {
  const [u] = (await tx.execute(sql`
    SELECT concat_ws('|', roles::text, permissions::text, enabled_modules::text, branch_id::text, status::text) AS stamp
      FROM users WHERE tenant_id = ${tenantId}::uuid AND id = ${userId}::uuid`)).rows as Array<{ stamp: string | null }>;
  return u?.stamp ?? "";
}

export function settingsStamp(firm: string, person: string): string {
  return createHash("sha1").update(`${firm}\n${person}`).digest("hex").slice(0, 16);
}

const cache = new Map<string, { at: number; value: Promise<FirmSync> }>();

/** The firm's half, asked of the database at most once every CACHE_MS per firm. */
export function firmSyncCached(tenantId: string, load: () => Promise<FirmSync>, now = Date.now()): Promise<FirmSync> {
  const hit = cache.get(tenantId);
  if (hit && now - hit.at < CACHE_MS) return hit.value;
  const value = load();
  cache.set(tenantId, { at: now, value });
  // A failed read is not an answer: the next phone asks again.
  value.catch(() => { if (cache.get(tenantId)?.value === value) cache.delete(tenantId); });
  if (cache.size > 500) for (const [k, v] of cache) if (now - v.at >= CACHE_MS) cache.delete(k);
  return value;
}

/** Tests only. */
export const _clearSyncCache = () => cache.clear();
